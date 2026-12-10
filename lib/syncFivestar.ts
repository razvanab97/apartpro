import { supabase, corecteazaTelefon } from '@/lib/supabase'
import { cuComisionImplicit } from '@/lib/comisionPlatforma'
import { campuriModificateManual, mutataManual } from '@/lib/mutareManuala'

export type SyncResult = {
  total: number
  inserted: number
  updated: number
  skipped: number
  errors: number
  logs: { type: 'ok'|'skip'|'err'|'info'; msg: string }[]
  deVerificat?: DeVerificat[]
  rezolvate?: string[]   // ID-uri 5starDesk gasite/importate la noi in sincronizarea asta (scoase din "De verificat")
}

// Rezervari 5starDesk ambigue, lasate pentru decizie manuala in Sync -> "De verificat" (cerut direct:
// "da-mi manual in aplicatie, sa editez eu, sa marchez daca bifam sau sarim"). Ambiguu = exista deja
// la noi un rand pe acelasi apartament+date sau acelasi nume+check-in, dar legat de ALT ID 5starDesk
// (acelasi client pe mai multe camere, rezervare noua pe slotul uneia anulate). rid = rezervarea e deja
// importata (inainte de lista asta) si asteapta doar confirmare.
export type DeVerificat = {
  id5sd: string; nume: string; checkin: string; checkout: string; aptId: string|null; cod: string
  canal: string; telefon: string|null; nrPersoane: number|null; pret: number; statusNou: string
  obs: string; motiv: string; rid?: string; la: string
  tip?: 'fara_camera'   // rezervare activa in 5starDesk, dar fara camera atribuita acolo -> alegi tu apartamentul
}
// Liste JSON in tabela setari (cheie/valoare) - fara migrare noua
export const CHEIE_DE_VERIFICAT = 'sync_de_verificat'
export const CHEIE_SARITE = 'sync_sarite'
export async function citesteListaSetari(cheie: string): Promise<any[]> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', cheie).maybeSingle()
  try { const v = JSON.parse(data?.valoare || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
export async function scrieListaSetari(cheie: string, lista: any[]) {
  await supabase.from('setari').upsert({ cheie, valoare: JSON.stringify(lista) }, { onConflict: 'cheie' })
}
export async function adaugaDeVerificat(items: DeVerificat[], rezolvate: string[] = []) {
  if (!items.length && !rezolvate.length) return
  const lista: DeVerificat[] = await citesteListaSetari(CHEIE_DE_VERIFICAT)
  // Ce a ajuns intre timp la noi (importat de sync sau gasit dupa ID) iese singur din lista
  const rez = new Set(rezolvate)
  const ramase = lista.filter(x => !rez.has(x.id5sd))
  const ids = new Set(ramase.map(x => x.id5sd))
  const noi = items.filter(x => !ids.has(x.id5sd))
  if (noi.length || ramase.length !== lista.length) await scrieListaSetari(CHEIE_DE_VERIFICAT, [...ramase, ...noi])
}

const aziISO = () => new Date().toISOString().slice(0, 10)

// Protectie anti-dubluri: doua sincronizari pornite in acelasi timp (cron + tab-uri deschise + buton)
// inserau aceeasi rezervare de 2-3 ori (19 cazuri gasite). Dupa fiecare insert verificam ID-ul: daca
// exista mai multe randuri, il pastram pe cel mai vechi (aceeasi alegere in ambele procese) si le
// stergem pe celelalte - DOAR daca sunt create in ultimele 10 minute (adica de sincronizarile astea).
async function eliminaDubluriProaspete(idExtern: string): Promise<number> {
  const { data } = await supabase.from('rezervari').select('id,observatii,created_at').ilike('observatii', `%${idExtern}%`).limit(10)
  const randuri = (data||[]).filter((r:any) => idsDinObs(r.observatii).includes(idExtern))
    .sort((a:any, b:any) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
  if (randuri.length < 2) return 0
  const prag = Date.now() - 10 * 60 * 1000
  const deSters = randuri.slice(1).filter((r:any) => new Date(r.created_at).getTime() > prag).map((r:any) => r.id)
  if (deSters.length) await supabase.from('rezervari').delete().setHeader('x-sursa', 'sync5sd').in('id', deSters)
  return deSters.length
}

// ── Unire cu rezervarea creata intai in apartpro (cerut direct: „când avem aceeași rezervare, făcută întâi pe
// XapartPro și apoi pe 5starDesk, la import, dacă se dovedește că sunt aceleași informații, să se unească cele 2
// rezervări și să rămână doar cea creată pe apartpro ca originală, iar cealaltă cumva în spate”).
// Originala din apartpro NU se suprascrie (nume, canal, preț, date, apartament, observații raman ale tale); primeste
// doar ID-ul 5starDesk in observatii (+ marcajul „unită 5SD”, ca sincronizarile urmatoare sa o recunoasca) si,
// daca ii lipsesc, telefonul / nr. de persoane. Datele din 5starDesk se pastreaza „in spate” in setari, pe rezervare.
export const MARCAJ_UNITA = 'unită 5SD'
export const CHEIE_UNITE = 'rez_unite_5sd'
export type Unire5sd = { id5sd: string; nume: string; telefon: string|null; checkin: string; checkout: string; pret: number; canal: string; status: string; cod: string|null; unitaLa: string; la: string }
export const esteUnita = (obs: any) => String(obs||'').split('|').some(x => x.trim() === MARCAJ_UNITA)
export async function citesteUnite(): Promise<Record<string, Unire5sd>> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_UNITE).maybeSingle()
  try { const v = JSON.parse(data?.valoare || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} }
}
async function salveazaUnire(rezId: string, u: Omit<Unire5sd,'unitaLa'|'la'>) {
  const toate = await citesteUnite()   // citire proaspata (read-modify-write), ca doua sincronizari sa nu-si stearga datele
  const prev = toate[rezId]
  const nou: Unire5sd = { ...u, unitaLa: prev?.unitaLa || new Date().toISOString(), la: new Date().toISOString() }
  if (prev && JSON.stringify({ ...prev, la: '' }) === JSON.stringify({ ...nou, la: '' })) return
  toate[rezId] = nou
  await supabase.from('setari').upsert({ cheie: CHEIE_UNITE, valoare: JSON.stringify(toate) }, { onConflict: 'cheie' })
}
const cifreTel9 = (t: any) => String(t||'').replace(/\D/g, '').slice(-9)
const cuvinteNume = (n: any) => String(n||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/).filter(w => w.length >= 3)
// Cauta rezervarea creata in apartpro (fara ID 5starDesk) care e de fapt aceeasi cu rezervarea 5starDesk: pe acelasi
// apartament, se suprapune pe date si are acelasi telefon sau un nume comun (sau exact aceleasi date); nealocata in
// 5starDesk: acelasi check-in + telefon/nume. Doua potriviri la fel de bune -> nu se uneste nimic.
export function alegeOriginala(cand: any[], x: { aptId: string|null; checkin: string; checkout: string; nume: string; telefon: string|null }): any|null {
  const tel = cifreTel9(x.telefon), cuv = cuvinteNume(x.nume)
  const scor = (r: any) => {
    if (idsDinObs(r.observatii).length || r.status_rezervare === 'anulata') return 0
    if (!(r.data_checkin < x.checkout && r.data_checkout > x.checkin)) return 0
    const telEgal = tel.length === 9 && cifreTel9(r.telefon_client) === tel
    const numeComun = cuvinteNume(r.nume_client).some(w => cuv.includes(w))
    const aptEgal = !!x.aptId && r.apartament_id === x.aptId
    const dateEgale = r.data_checkin === x.checkin && r.data_checkout === x.checkout
    if (aptEgal) return (telEgal || numeComun) ? 3 + (dateEgale ? 1 : 0) + (telEgal ? 1 : 0) : (dateEgale ? 2 : 0)
    if (!x.aptId && r.data_checkin === x.checkin && (telEgal || numeComun)) return 2 + (telEgal ? 1 : 0)
    // pe alt apartament: doar cu acelasi telefon + nume comun + exact aceleasi date (o familie cu 2 camere pe aceleasi
    // date nu trebuie lipita de camera gresita)
    return dateEgale && telEgal && numeComun ? 2 : 0
  }
  const ok = cand.map(r => ({ r, s: scor(r) })).filter(c => c.s > 0).sort((a, b) => b.s - a.s)
  if (!ok.length || (ok[1] && ok[1].s === ok[0].s)) return null
  return ok[0].r
}

export function fmt5star(iso: string): string {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const d = new Date(iso)
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`
}

export function parse5star(s: string): string {
  if (!s) return ''
  const months: Record<string,string> = {
    jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',
    jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12',
    ianuarie:'01',februarie:'02',martie:'03',aprilie:'04',mai:'05',iunie:'06',
    iulie:'07',august:'08',septembrie:'09',octombrie:'10',noiembrie:'11',decembrie:'12'
  }
  const p = s.trim().split(' ')
  if (p.length === 3) {
    const mon = months[p[1].toLowerCase().slice(0,3)] || months[p[1].toLowerCase()] || '01'
    return `${p[2]}-${mon}-${p[0].padStart(2,'0')}`
  }
  if (s.match(/^\d{4}-\d{2}-\d{2}/)) return s.slice(0,10)
  return s
}

export function parseCanal(s: string): string {
  const l = (s||'').toLowerCase()
  if (l.includes('airbnb')) return 'airbnb'
  if (l.includes('booking')) return 'booking'
  if (l.includes('direct')) return 'direct'
  return 'direct'
}

function normCod(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim()
}

export const ALIAS_MAP: Record<string, string> = {
  'MV07': 'VM07', 'VMV07': 'VM07', 'VILA07': 'VM07', 'VILA 07': 'VM07',
  'VILA PACURARI': 'VM07', 'VM 07': 'VM07',
  'COZY STUDIO': 'EX59', 'APARTAMENT 59': 'EX59', 'APT59': 'EX59',
  'SKYPORT': 'C64', 'SKYPORT RETREAT': 'C64', 'APARTAMENT 64': 'C64', 'APT64': 'C64',
  'PEACEFUL COPOU RETREAT': 'CG40', 'PEACEFUL COPOU': 'CG40', 'APARTAMENT 40': 'CG40',
  'COPOU RETREAT': 'CG40',
  'GREEN STATION': 'GS08', 'GS 08': 'GS08',
  'HIDEOUT': 'HD02', 'HD 02': 'HD02', 'HIDEOUT ROZELOR': 'HD02',
  'LAZAR COMFY': 'L83', 'LAZAR': 'L83', 'L 83': 'L83', 'LAZĂR COMFY': 'L83', 'LAZĂR': 'L83', 'LAZR': 'L83',
  'PALAS SKYNEST': 'L88', 'SKYNEST': 'L88', 'L 88': 'L88',
  'PALAS RETREAT': 'L94', 'L 94': 'L94',
  'AIRY PALAS': 'L99', 'L 99': 'L99',
  'MINT LOFT': 'N32', 'MINT LOFT COPOU': 'N32', 'N 32': 'N32',
  'NEWTON URBAN': 'NT9', 'NEWTON': 'NT9', 'NT 9': 'NT9',
}

// Extrasa separat, testabila independent de fetch/DB — vezi lib/syncFivestar.match.test.ts
// (script de verificare, nu framework de teste) pentru scenariul exact al bug-ului reparat.
export function matchAptFromBooking(b: any, aptByNota: Record<string,string>): { aptId: string|null; codIncredere: string[]; codFallback: string[] } {
  const codIncredere = [b.numar_camera, b.tip_camera, b.cod_camera]
    .filter(Boolean).map((s:any) => normCod(String(s)))
  const codFallback = [b.id_camera, b.camera, b.unitate, b.room, b.denumire_camera, b.name, b.room_name]
    .filter(Boolean).map((s:any) => normCod(String(s)))

  const aptByNotaNorm: Record<string,string> = {}
  for (const [k, v] of Object.entries(aptByNota)) aptByNotaNorm[normCod(k)] = v
  const aliasNorm: Record<string,string> = {}
  for (const [k, v] of Object.entries(ALIAS_MAP)) aliasNorm[normCod(k)] = v

  function matchCod(cod: string): string | null {
    if (aptByNotaNorm[cod]) return aptByNotaNorm[cod]
    if (aliasNorm[cod] && aptByNotaNorm[aliasNorm[cod]]) return aptByNotaNorm[aliasNorm[cod]]
    const matches = cod.match(/\b([A-Z]{1,4}\d{2,3})\b/g)
    if (matches) {
      for (const m of matches) {
        if (aptByNotaNorm[m]) return aptByNotaNorm[m]
        if (aliasNorm[m] && aptByNotaNorm[aliasNorm[m]]) return aptByNotaNorm[aliasNorm[m]]
      }
    }
    for (const [alias, codCorect] of Object.entries(aliasNorm)) {
      if (cod.includes(alias) && aptByNotaNorm[normCod(codCorect)]) return aptByNotaNorm[normCod(codCorect)]
    }
    for (const nota of Object.keys(aptByNotaNorm)) {
      if (cod.includes(nota)) return aptByNotaNorm[nota]
    }
    return null
  }

  let aptId: string | null = null
  for (const cod of codIncredere) { aptId = matchCod(cod); if (aptId) break }
  if (!aptId) for (const cod of codFallback) { aptId = matchCod(cod); if (aptId) break }
  return { aptId, codIncredere, codFallback }
}

// ID-urile 5starDesk dintr-un camp observatii ("L88 | 1386750 | Rezervare noua") - token exact,
// nu substring: ilike '%138674%' prindea si 1386749.
export function idsDinObs(obs: any): string[] {
  return String(obs||'').split('|').map(s => s.trim()).filter(s => /^\d{5,9}$/.test(s))
}

// Procesarea unei singure rezervari 5starDesk (potrivire apartament, cautare duplicat, insert/update) -
// extrasa separat din syncFivestar ca sa poata fi refolosita si de fetchOneBookingById (cautare
// manuala dupa ID, cerut direct: "sa luam numar de rezervare in 5 stars, care e pierdut si sistemul
// sa caute si sa aduca de acolo o rezervare"), fara sa duplice toata logica de potrivire/actualizare.
type Ctx = { sarite: Set<string>; force?: boolean }
export async function processOneBooking(b: any, aptByNota: Record<string,string>, apts: any[], res: SyncResult, ctx: Ctx): Promise<void> {
  try {
    const checkinRaw = b.prima_zi || b.checkin || b.check_in || b.data_checkin || ''
    const checkoutRaw = b.ultima_zi || b.checkout || b.check_out || b.data_checkout || ''
    const checkin = checkinRaw ? parse5star(checkinRaw) : null
    const checkout = checkoutRaw ? parse5star(checkoutRaw) : null
    const numeClient = b.nume || b.name || b.guest_name || '—'
    const canal = parseCanal(b.sursa || b.canal || b.source || '')
    const telefon = corecteazaTelefon(b.telefon || b.phone || null)
    const nrPersoane = (Number(b.adulti) || 0) + (Number(b.copii) || 0) || null
    const pret = parseFloat(b.pret_camera || b.price || b.total || '0') || 0
    const pretExtra = parseFloat(b.pret_extra || '0') || 0
    const totalPret = pret + pretExtra
    const idExtern = String(b.id || b.id_rezervare || '')

    // Doua niveluri de incredere, cautate SEPARAT (vezi matchAptFromBooking) — bug real gasit
    // prin testare directa: o rezervare cu tip_camera/numar_camera="GS08" (corect, scris si
    // in observatii) a fost atribuita gresit lui N32, fiindca un camp mai devreme in lista
    // amestecata veche (id_camera/camera/unitate/room — text liber, nu neaparat un cod) s-a
    // potrivit din greseala prin alias/substring INAINTE sa ajunga la campul de incredere.
    const { aptId, codIncredere, codFallback } = matchAptFromBooking(b, aptByNota)

    if (!checkin || !checkout) { res.skipped++; res.logs.push({ type:'skip', msg: `${numeClient}: data lipsa` }); return }
    // Fara nume de client = bloc de indisponibilitate in 5starDesk (ex: N33 inchis iul 2025 - dec 2026), nu rezervare
    if (!String(b.nume || b.name || b.guest_name || '').trim()) { res.skipped++; res.logs.push({ type:'skip', msg: `⊘ ID ${idExtern} (${checkin}→${checkout}) — bloc fără nume în 5starDesk, ignorat` }); return }
    // Marcata "sari" in Sync -> De verificat: nu se mai importa/actualizeaza niciodata automat
    if (!ctx.force && idExtern && ctx.sarite.has(idExtern)) { res.skipped++; res.logs.push({ type:'skip', msg: `⊘ ${numeClient} (${checkin}) — sărită manual` }); return }

    // "Oaspete decazat" (checked-out) trebuie sa devina 'finalizata', nu sa ramana 'confirmata'
    // la nesfarsit — exact aceeasi conventie deja folosita la Import Excel (parseStatus, app/import/page.tsx),
    // gasita inconsistenta aici in timpul verificarii: sincronizarea automata nu distingea deloc
    // starea "finalizata", spre deosebire de fluxul manual de import pentru aceleasi date.
    const statusRaw = (b.status_rezervare || '').toLowerCase()
    const statusNou = statusRaw.includes('anulat') ? 'anulata' : (statusRaw.includes('cazat') ? 'finalizata' : 'confirmata')

    const idExternValid = idExtern && idExtern.length > 2
    // Cautarea prin ID extern se face INAINTE de verificarea aptId (bug real gasit si reparat -
    // o rezervare noua, reala, era ascunsa in calendar de o rezervare veche ramasa "confirmata"):
    // o rezervare ANULATA pe 5starDesk isi pierde camera atribuita (numar_camera/tip_camera devin
    // null), deci aptId iese null pentru ea; daca am sari-o direct aici, ca pe o rezervare noua
    // negasita, statusul ei anulat n-ar mai ajunge NICIODATA la noi — ramane "confirmata" la
    // nesfarsit si se poate suprapune peste o rezervare noua, reala, pentru acelasi apartament.
    // select('*') peste tot mai jos, nu o lista explicita — camera_semnalata/camera_semnalata_la
    // sunt coloane noi, care pot sa nu existe inca (pana la migrare); o lista explicita ar rupe
    // interogarea intreaga cu eroare 42703, la fel ca la disponibil_booking mai demult.
    const { data: candById } = idExternValid ? await supabase.from('rezervari')
      .select('*').ilike('observatii', `%${idExtern}%`).limit(10)
      : { data: [] }
    const existingById = (candById||[]).filter((r:any) => idsDinObs(r.observatii).includes(idExtern)).slice(0,1)

    // Un rand deja legat de ALT ID 5starDesk nu e "aceeasi rezervare", chiar daca numele/datele/camera
    // coincid - bug raportat direct: acelasi client (firma) cu 2-3 camere pe aceleasi date (THINSLICES
    // L99+L88, STANCIU L83+L88+L99) -> a doua camera se lipea prin nume+checkin de randul primei camere,
    // ii suprascria ID-ul si nu se mai importa niciodata. La fel o rezervare noua, reala, pe un slot cu o
    // rezervare ANULATA veche (alt client, acelasi apartament+date) se lipea de cea anulata, iar la
    // urmatoarea trecere cea anulata o "lua inapoi" - rezervarea reala ramanea invizibila in calendar.
    const liber = (r:any) => { const ids = idsDinObs(r.observatii); return !idExternValid || !ids.length || ids.includes(idExtern) }

    if (existingById.length) (res.rezolvate ||= []).push(idExtern)

    const notaApt = (id: string|null) => id ? ((apts||[]).find((a:any)=>a.id===id)?.nota || null) : null
    const instantaneu = { id5sd: idExtern, nume: numeClient, telefon: telefon ? String(telefon) : null, checkin, checkout, pret: totalPret, canal, status: statusNou, cod: notaApt(aptId) }

    // Originala din apartpro, deja unita la o sincronizare anterioara: nu i se schimba nimic din datele tale -
    // doar statusul cazat/finalizat, telefonul / persoanele daca lipsesc; ce zice acum 5starDesk se pastreaza in spate
    if (existingById.length && esteUnita(existingById[0].observatii) && idExternValid) {
      const e = existingById[0], upd: any = {}
      if (statusNou === 'finalizata' && e.status_rezervare === 'confirmata') upd.status_rezervare = 'finalizata'
      if (telefon && !e.telefon_client) upd.telefon_client = String(telefon)
      if (nrPersoane && !e.nr_persoane) upd.nr_persoane = nrPersoane
      if (Object.keys(upd).length) await supabase.from('rezervari').update(upd).setHeader('x-sursa', 'sync5sd').eq('id', e.id)
      await salveazaUnire(e.id, instantaneu)
      if (statusNou === 'anulata' && e.status_rezervare !== 'anulata') res.logs.push({ type:'info', msg: `⚠ ${numeClient} (${checkin}) — anulată în 5starDesk, dar originala din apartpro rămâne activă — verifică` })
      res.skipped++
      res.logs.push({ type:'skip', msg: `🔗 ${e.nume_client} (${e.data_checkin}) — unită cu 5starDesk #${idExtern}${Object.keys(upd).length?' + actualizat ('+Object.keys(upd).join(',')+')':''}` })
      return
    }

    // Prima intalnire: rezervarea 5starDesk are deja o pereche creata in apartpro -> se unesc, ramane cea din apartpro
    if (!existingById.length && idExternValid && statusNou !== 'anulata' && checkin && checkout) {
      const { data: candOrig } = await supabase.from('rezervari').select('*')
        .lt('data_checkin', checkout).gt('data_checkout', checkin).neq('status_rezervare', 'anulata').limit(500)
      const orig = alegeOriginala(candOrig||[], { aptId, checkin, checkout, nume: numeClient, telefon: telefon ? String(telefon) : null })
      if (orig) {
        const upd: any = { observatii: [orig.observatii, idExtern, MARCAJ_UNITA].filter(Boolean).join(' | ') }
        if (telefon && !orig.telefon_client) upd.telefon_client = String(telefon)
        if (nrPersoane && !orig.nr_persoane) upd.nr_persoane = nrPersoane
        // pe alt apartament in 5starDesk -> nu se muta, doar se semnaleaza (Sync → „Camere semnalate”)
        if (aptId && orig.apartament_id !== aptId && notaApt(aptId)) { upd.camera_semnalata = notaApt(aptId); upd.camera_semnalata_la = new Date().toISOString() }
        const { error: uErr } = await supabase.from('rezervari').update(upd).setHeader('x-sursa', 'sync5sd').eq('id', orig.id)
        if (uErr) { const { camera_semnalata, camera_semnalata_la, ...fara } = upd; await supabase.from('rezervari').update(fara).setHeader('x-sursa', 'sync5sd').eq('id', orig.id) }
        await salveazaUnire(orig.id, instantaneu)
        ;(res.rezolvate ||= []).push(idExtern)
        res.skipped++
        const dif = [orig.nume_client !== numeClient && `nume „${numeClient}”`, (orig.data_checkin !== checkin || orig.data_checkout !== checkout) && `date ${checkin}→${checkout}`,
          totalPret > 0 && Math.round(Number(orig.suma_incasata)||0) !== Math.round(totalPret) && `preț ${totalPret}`, orig.canal !== canal && `canal ${canal}`,
          aptId && orig.apartament_id !== aptId && `cameră ${notaApt(aptId)}`].filter(Boolean)
        res.logs.push({ type:'ok', msg: `🔗 ${orig.nume_client} | ${orig.data_checkin}→${orig.data_checkout} | ${notaApt(orig.apartament_id)||''} — unită cu 5starDesk #${idExtern}; rămâne cea din apartpro${dif.length?' (în 5starDesk: '+dif.join(', ')+')':''}` })
        return
      }
    }

    if (!aptId && !existingById.length) {
      res.skipped++
      const codTrimis = [...codIncredere,...codFallback].filter(c => c !== 'AB HOMES IASI').join(',')
      // Activa, viitoare, dar 5starDesk n-are inca o camera atribuita -> nu o mai sarim in tacere,
      // apare in "De verificat" unde ii alegi apartamentul (sau astepti sa-i dea 5starDesk camera)
      if (statusNou !== 'anulata' && checkout >= aziISO() && idExternValid && !codIncredere.length) {
        res.logs.push({ type:'info', msg: `⏸ ${numeClient} (${checkin}) — nealocată în 5starDesk; o aloci din Calendar → „Nealocate”` })
      } else if (statusNou === 'anulata') {
        res.logs.push({ type:'skip', msg: `⊘ ${numeClient} (${checkin}) — anulată (fără cameră), nu se importă` })
      } else {
        res.logs.push({ type:'skip', msg: `⚠ ${numeClient} (${checkin}): apartament negasit - coduri: ${codTrimis || '—'}` })
      }
      return
    }

    const { data: candByApt } = (!existingById.length && aptId && checkin && checkout)
      ? await supabase.from('rezervari')
        .select('*')
        .eq('apartament_id', aptId)
        .eq('data_checkin', checkin)
        .eq('data_checkout', checkout)
        .limit(10)
      : { data: [] }
    const existingByApt = (candByApt||[]).filter(liber).slice(0,1)
    const blocate: any[] = (candByApt||[]).filter((r:any) => !liber(r))
    const { data: candByName } = (!existingById.length && !existingByApt.length)
      ? await supabase.from('rezervari')
        .select('*').eq('nume_client', numeClient).eq('data_checkin', checkin).limit(10)
      : { data: [] }
    // Intre randurile libere cu acelasi nume, cel de pe apartamentul indicat are prioritate
    const libereByName = (candByName||[]).filter(liber)
    for (const r of (candByName||[])) if (!liber(r) && !blocate.some(x => x.id === r.id)) blocate.push(r)
    const peAptIndicat = libereByName.find((r:any) => r.apartament_id === aptId)
    const existingByName = peAptIndicat ? [peAptIndicat] : libereByName.slice(0,1)

    const existing = existingById.length ? existingById : (existingByApt.length ? existingByApt : existingByName)

    if (existing && existing.length > 0) {
      const updates: any = {}
      const foundById = existingById.length > 0
      // Daca gasim prin date (nu ID) si rezervarea curenta e anulata → NU suprascriem, DECAT
      // daca si checkout-ul coincide exact (nume + checkin + checkout, nu doar nume + checkin) -
      // semnal destul de puternic ca e aceeasi rezervare, nu o coincidenta. Gasit cu un caz real:
      // o rezervare anulata pe 5starDesk nu mai are camera atribuita (numar_camera=null), deci
      // se gaseste DOAR prin nume+data, niciodata prin ID - garda originala o ignora mereu, deci
      // ramanea "confirmata" la nesfarsit si se suprapunea peste o rezervare noua, reala, pentru
      // acelasi apartament/noapte, ascunzand-o efectiv din calendar (gasit si reparat direct).
      const checkoutCoincide = !!(checkout && existing[0].data_checkout === checkout)
      if (!foundById && statusNou === 'anulata' && !checkoutCoincide) {
        res.skipped++
        res.logs.push({ type:'skip', msg: `⊘ ${numeClient} (${checkin}) — anulata gasita prin date, slot poate fi activ cu alt client` })
        return
      }
      if (!foundById) {
        // Gasit prin date/nume: actualizam clientul si ID-ul extern daca difera
        if (numeClient && existing[0].nume_client !== numeClient) updates.nume_client = numeClient
        if (canal && existing[0].canal !== canal) updates.canal = canal
        if (idExternValid) {
          const obsActuala = existing[0].observatii || ''
          if (!obsActuala.includes(idExtern)) {
            updates.observatii = [b.tip_camera || b.numar_camera, idExtern, b.status_rezervare].filter(Boolean).join(' | ')
          }
        }
      }
      // Rezervare fara telefon (ex: Booking nu l-a trimis) -> la fiecare sincronizare cautam iar numarul;
      // apare de indata ce e adaugat in 5starDesk. Un numar pus manual la noi nu e suprascris niciodata.
      if (telefon && !existing[0].telefon_client) {
        updates.telefon_client = String(telefon)
        res.logs.push({ type:'ok', msg: `📞 ${numeClient} (${checkin}) — telefon completat din 5starDesk` })
      }
      if (nrPersoane && Number(existing[0].nr_persoane) !== nrPersoane) updates.nr_persoane = nrPersoane
      // NU realocam automat apartamentul la potrivire prin ID extern - 5starDesk poate
      // redenumi/reatribui o camera (ex: L94 -> M08 dupa inchiderea unui apartament),
      // caz in care rezervari vechi, deja corect asociate, ar aparea brusc cu alt cod de
      // camera si ar fi mutate gresit. O nepotrivire de apartament aici e semnal de
      // verificat manual, nu de aplicat automat.
      // Rezervare activa (neincheiata) mutata in 5starDesk pe alta camera -> o mutam si la noi, ca
      // in calendar sa fie exact ca in 5starDesk (cerut direct: "sa functioneze complet in parametri"),
      // DOAR daca apartamentul tinta e liber pe datele ei. Rezervarile incheiate nu se muta (5starDesk
      // poate redenumi camere vechi, ex L94 -> M08), doar se semnaleaza.
      const notaDe = (id: string) => (apts||[]).find((a:any)=>a.id===id)?.nota || null
      const activaViitoare = statusNou !== 'anulata' && (checkout || existing[0].data_checkout) >= aziISO()
      let mutata = false
      // mutată de noi în apartpro (Update 342) -> rămâne unde am pus-o, nu o mută înapoi și nu o semnalează
      const manual = !!aptId && existing[0].apartament_id !== aptId && await mutataManual(existing[0].id, existing[0].apartament_id)
      if (manual) {
        res.logs.push({ type:'info', msg: `📌 ${numeClient} (${checkin}) — mutată de tine pe ${notaDe(existing[0].apartament_id)||'?'} (în 5starDesk e pe ${notaDe(aptId)||'alt apartament'}) — rămâne unde ai mutat-o` })
      } else if (aptId && existing[0].apartament_id !== aptId && foundById && activaViitoare) {
        const { data: ov, error: ovErr } = await supabase.from('rezervari').select('id,nume_client')
          .eq('apartament_id', aptId).neq('id', existing[0].id).neq('status_rezervare', 'anulata')
          .lt('data_checkin', checkout || existing[0].data_checkout).gt('data_checkout', checkin || existing[0].data_checkin).limit(5)
        if (!ovErr && !(ov||[]).length) {
          updates.apartament_id = aptId
          if (existing[0].camera_semnalata) { updates.camera_semnalata = null; updates.camera_semnalata_la = null }
          mutata = true
          res.logs.push({ type:'ok', msg: `↪ ${numeClient} (${checkin}) — mutată ${notaDe(existing[0].apartament_id)||'?'} → ${notaDe(aptId)}, ca în 5starDesk` })
        }
      }
      if (mutata || manual) {
        // deja tratat mai sus
      } else if (!aptId && foundById && statusNou !== 'anulata' && (existing[0].camera_semnalata === 'ALOCAT_MANUAL' || String(existing[0].observatii || '').includes('PMS 5SD'))) {
        // nealocata in 5starDesk, dar alocata de tine in aplicatie (Calendar → Nealocate) -> ramane unde ai pus-o.
        // La fel cea venita prin PMS Connect: 5starDesk o trimite pe tipul de camera = apartamentul, fara numar de camera,
        // deci „fara camera” in 5starDesk e starea ei normala - nu o mai scoatem din calendar (cazul Costel, L99)
      } else if (!aptId && foundById && statusNou !== 'anulata') {
        // 5starDesk i-a scos camera (ex: camera data altei rezervari lungi) -> ramane unde e, dar semnalata
        if (existing[0].camera_semnalata !== 'NEALOCAT') {
          updates.camera_semnalata = 'NEALOCAT'
          updates.camera_semnalata_la = new Date().toISOString()
        }
        res.logs.push({ type:'info', msg: `⚠ ${numeClient} (${checkin}) — nealocată în 5starDesk acum — o aloci din Calendar → „Nealocate”` })
      } else if (aptId && existing[0].apartament_id !== aptId) {
        // Semnalul se SALVEAZA acum (nu doar un rand de log care dispare) - cerut direct,
        // ca sa identifice singur toate discrepantele astea, la fiecare sincronizare, nu doar
        // o data, manual. Lista completa apare in Sync 5starDesk -> "Camere semnalate".
        const codDetectat = notaDe(aptId)
        if (codDetectat && codDetectat !== existing[0].camera_semnalata) {
          updates.camera_semnalata = codDetectat
          updates.camera_semnalata_la = new Date().toISOString()
        }
        res.logs.push({ type:'info', msg: `⚠ ${numeClient} (${checkin}) — camera indica ${codDetectat||'alt apartament'}, ${activaViitoare?'ocupată pe aceste date':'rezervare încheiată'} — NU s-a mutat automat (vezi „Camere semnalate”)` })
      } else if (existing[0].camera_semnalata) {
        // Resincronizare care confirma iar apartamentul curent -> semnalul vechi nu mai e valabil
        updates.camera_semnalata = null
        updates.camera_semnalata_la = null
      }
      if (existing[0].status_rezervare !== statusNou) updates.status_rezervare = statusNou
      // Update 372: datele / suma schimbate de noi în apartpro (scurtare, prelungire, preț) nu se mai rescriu cu cele din 5starDesk
      const vreaDate = (checkin && existing[0].data_checkin !== checkin) || (checkout && existing[0].data_checkout !== checkout)
      const vreaSuma = totalPret > 0 && Number(existing[0].suma_incasata) !== totalPret && String(existing[0].moneda || 'RON').toUpperCase() === 'RON'
      const blocate = statusNou !== 'anulata' && (vreaDate || vreaSuma) ? await campuriModificateManual(existing[0].id, existing[0]) : new Set<string>()
      const pastrate: string[] = []
      if (checkin && existing[0].data_checkin !== checkin) { if (blocate.has('data_checkin')) pastrate.push(`check-in ${existing[0].data_checkin} (în 5starDesk ${checkin})`); else updates.data_checkin = checkin }
      if (checkout && existing[0].data_checkout !== checkout) { if (blocate.has('data_checkout')) pastrate.push(`check-out ${existing[0].data_checkout} (în 5starDesk ${checkout})`); else updates.data_checkout = checkout }
      // pretul pus de mana in alta moneda (EUR etc.) nu se suprascrie cu suma in lei din 5starDesk
      if (vreaSuma) {
        if (blocate.has('suma_incasata')) pastrate.push(`suma ${existing[0].suma_incasata} RON (în 5starDesk ${totalPret} RON)`)
        else { updates.suma_incasata = totalPret; updates.valoare_bruta = totalPret }
      }
      if (pastrate.length) res.logs.push({ type: 'info', msg: `📌 ${numeClient} (${checkin}) — modificată de tine: ${pastrate.join(', ')} — rămâne cum ai pus-o` })
      if (Object.keys(updates).length > 0) {
        const { error: updErr } = await supabase.from('rezervari').update(updates).setHeader('x-sursa', 'sync5sd').eq('id', existing[0].id)
        if (updErr) {
          // Cel mai probabil camera_semnalata/camera_semnalata_la nu exista inca (pana la
          // migrare) - reincearca fara ele, ca actualizarea de baza sa nu se blocheze.
          const { camera_semnalata, camera_semnalata_la, ...fallbackUpdates } = updates
          if (Object.keys(fallbackUpdates).length > 0) {
            await supabase.from('rezervari').update(fallbackUpdates).setHeader('x-sursa', 'sync5sd').eq('id', existing[0].id)
          }
        }
      }
      res.skipped++
      res.logs.push({ type:'skip', msg: `↺ ${numeClient} (${checkin}) — există${Object.keys(updates).length?' + actualizat ('+Object.keys(updates).join(',')+')':''}` })
    } else if (statusNou === 'anulata') {
      // Nu inseram rezervari noi care sunt deja anulate pe 5starDesk
      res.skipped++
      res.logs.push({ type:'skip', msg: `⊘ ${numeClient} (${checkin}) — anulată, nu se importă` })
    } else if (!aptId) {
      // Nu se poate ajunge aici in practica (vezi skip-ul de mai sus: !aptId && !existingById.length
      // opreste deja bucla), dar TypeScript nu poate urmari invariantul peste tot fluxul de mai sus.
      res.skipped++
      res.logs.push({ type:'skip', msg: `⚠ ${numeClient} (${checkin}): apartament negasit` })
    } else {
      // Un rand cu ALT ID 5starDesk pe acelasi apartament+date / acelasi nume+check-in e alta rezervare
      // (acelasi client pe mai multe camere, sau slot eliberat de o anulare) -> se importa normal, separat.
      // (Inainte asteptau decizie manuala in "De verificat" - toate s-au dovedit rezervari reale, iar
      // cele netratate lipseau din calendar, ex. Duguleanu C64 9-10 oct.)
      if (blocate.length) res.logs.push({ type:'info', msg: `ℹ ${numeClient} (${checkin}) — pe aceleași date există și ID ${blocate.map((r:any)=>idsDinObs(r.observatii).join(',')).join(', ')} (altă rezervare); importată separat` })
      const { error } = await supabase.from('rezervari').insert(cuComisionImplicit({
        apartament_id: aptId,
        canal,
        nume_client: numeClient,
        data_checkin: checkin,
        data_checkout: checkout,
        suma_incasata: totalPret,
        valoare_bruta: totalPret,
        moneda: 'RON',
        telefon_client: telefon,
        nr_persoane: nrPersoane,
        status_rezervare: statusNou,
        status_plata: totalPret > 0 ? 'achitat' : 'neplatit',
        status_decont: 'nedecontat',
        observatii: [b.tip_camera || b.numar_camera, idExtern, b.status_rezervare].filter(Boolean).join(' | ') || null,
      })).setHeader('x-sursa', 'sync5sd')
      if (error) { res.errors++; res.logs.push({ type:'err', msg: `${numeClient}: ${error.message}` }) }
      else {
        if (idExternValid) {
          const sterse = await eliminaDubluriProaspete(idExtern)
          if (sterse) res.logs.push({ type:'info', msg: `🧹 ${numeClient} — ${sterse} dublură(i) din sincronizări paralele eliminată(e)` })
          ;(res.rezolvate ||= []).push(idExtern)
        }
        res.inserted++
        const aptName = (apts||[]).find((a:any)=>a.id===aptId)?.nota || aptId.slice(0,8)
        res.logs.push({ type:'ok', msg: `✓ ${numeClient} | ${checkin}→${checkout} | ${canal} | ${aptName}${telefon?' 📞':''}` })
      }
    }
  } catch(e:any) { res.errors++; res.logs.push({ type:'err', msg: `Eroare procesare: ${e.message}` }) }
}

export async function syncFivestar(dateFrom: string, dateTo: string): Promise<SyncResult> {
  const res: SyncResult = { total:0, inserted:0, updated:0, skipped:0, errors:0, logs:[] }

  try {
    const { data: apts } = await supabase.from('apartamente').select('id,nume,nota')
    const aptByNota: Record<string,string> = {}
    for (const a of apts||[]) {
      if (a.nota) aptByNota[a.nota.toUpperCase()] = a.id
    }

    let data: any = null
    let actiuneUsed = ''
    for (const actiune of ['getrezervari', 'rezervari_lista', 'get_bookings']) {
      const resp = await fetch('/api/fivestar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actiune,
          data_de_la: fmt5star(dateFrom),
          data_pana_la: fmt5star(dateTo),
          data_de: dateFrom,
          data_pana: dateTo,
          checkin: fmt5star(dateFrom),
          checkout: fmt5star(dateTo),
        })
      })
      data = await resp.json()
      const hasData = Array.isArray(data) || Array.isArray(data?.rezervari) || Array.isArray(data?.bookings) || Array.isArray(data?.data)
      if (hasData || (data?.ok !== 'false' && data?.ok !== false && !data?.mesaj?.includes('Eroare'))) {
        actiuneUsed = actiune
        break
      }
    }

    const rezervariList: any[] = Array.isArray(data) ? data :
      (Array.isArray(data?.rezervari) ? data.rezervari :
      Array.isArray(data?.bookings) ? data.bookings :
      Array.isArray(data?.data) ? data.data : [])

    res.logs.push({ type:'info', msg: `Actiune: ${actiuneUsed} | ${rezervariList.length} rezervari` })
    if (!rezervariList.length) {
      res.logs.push({ type:'err', msg: `Format nerecunoscut sau fara date. Raspuns: ${JSON.stringify(data).slice(0,300)}` })
      return res
    }

    res.total = rezervariList.length
    res.logs.push({ type:'info', msg: `${rezervariList.length} rezervari primite de la 5starDesk` })

    const sarite = new Set<string>((await citesteListaSetari(CHEIE_SARITE)).map(String))
    for (const b of rezervariList) {
      await processOneBooking(b, aptByNota, apts||[], res, { sarite })
    }
    await adaugaDeVerificat(res.deVerificat || [], res.rezolvate || [])
  } catch(e:any) {
    res.errors++; res.logs.push({ type:'err', msg: 'Eroare conexiune: ' + e.message })
  }

  return res
}

// Cautare + import manual dupa ID-ul de rezervare din 5starDesk — cerut direct: "sa facem o sectiune
// aici, in care sa luam numar de rezervare in 5 stars, care e pierdut si sistemul sa caute si sa
// aduca de acolo o rezervare". Refoloseste exact acelasi matching/insert/update ca sincronizarea
// normala (processOneBooking), doar pe un interval foarte larg (nu perioada aleasa in pagina), ca sa
// gaseasca rezervarea indiferent de datele ei - cautam un ID anume, nu totul dintr-o perioada.
export async function fetchOneBookingById(id: string): Promise<SyncResult> {
  const res: SyncResult = { total:0, inserted:0, updated:0, skipped:0, errors:0, logs:[] }
  const idTrim = id.trim()
  if (!idTrim) { res.errors++; res.logs.push({ type:'err', msg: 'Introdu un ID de rezervare' }); return res }

  try {
    const { data: apts } = await supabase.from('apartamente').select('id,nume,nota')
    const aptByNota: Record<string,string> = {}
    for (const a of apts||[]) if (a.nota) aptByNota[a.nota.toUpperCase()] = a.id

    const dateFrom = '2024-01-01'
    const dateTo = `${new Date().getFullYear()+2}-12-31`

    let data: any = null
    for (const actiune of ['getrezervari', 'rezervari_lista', 'get_bookings']) {
      const resp = await fetch('/api/fivestar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actiune,
          data_de_la: fmt5star(dateFrom), data_pana_la: fmt5star(dateTo),
          data_de: dateFrom, data_pana: dateTo,
          checkin: fmt5star(dateFrom), checkout: fmt5star(dateTo),
        })
      })
      data = await resp.json()
      const hasData = Array.isArray(data) || Array.isArray(data?.rezervari) || Array.isArray(data?.bookings) || Array.isArray(data?.data)
      if (hasData || (data?.ok !== 'false' && data?.ok !== false && !data?.mesaj?.includes('Eroare'))) break
    }

    const rezervariList: any[] = Array.isArray(data) ? data :
      (Array.isArray(data?.rezervari) ? data.rezervari :
      Array.isArray(data?.bookings) ? data.bookings :
      Array.isArray(data?.data) ? data.data : [])

    if (!rezervariList.length) {
      res.errors++
      res.logs.push({ type:'err', msg: `5starDesk nu a răspuns cu date (${JSON.stringify(data).slice(0,200)})` })
      return res
    }

    const b = rezervariList.find((x:any) => String(x.id || x.id_rezervare || '') === idTrim)
    if (!b) {
      res.errors++
      res.logs.push({ type:'err', msg: `Nu am găsit nicio rezervare cu ID-ul ${idTrim} în 5starDesk (verificat printre ${rezervariList.length} rezervări)` })
      return res
    }

    res.total = 1
    // Cautare explicita dupa ID = decizie manuala deja luata -> importa direct, chiar daca e ambigua
    // sau fusese marcata "sari"; o scoate si din listele De verificat / sarite.
    await processOneBooking(b, aptByNota, apts||[], res, { sarite: new Set(), force: true })
    const sarite = (await citesteListaSetari(CHEIE_SARITE)).map(String)
    if (sarite.includes(idTrim)) await scrieListaSetari(CHEIE_SARITE, sarite.filter(x => x !== idTrim))
    const coada: DeVerificat[] = await citesteListaSetari(CHEIE_DE_VERIFICAT)
    if (coada.some(x => x.id5sd === idTrim)) await scrieListaSetari(CHEIE_DE_VERIFICAT, coada.filter(x => x.id5sd !== idTrim))
  } catch(e:any) {
    res.errors++; res.logs.push({ type:'err', msg: 'Eroare conexiune: ' + e.message })
  }

  return res
}

// ── Rezervari nealocate in 5starDesk (cerut direct: "5stardesk are o sectiune unde sunt rezervari nealocate
// apartamentelor - cum am putea face sa le aducem si pe acestea in sistem?") ──────────────────────────────
// Lista vine LIVE din 5starDesk (orice data, inclusiv peste 1-2 ani), nu doar din fereastra sincronizarii.
// Alocarea facuta aici NU ajunge inapoi in 5starDesk (API-ul folosit doar citeste) - acolo tot trebuie apasat
// "Aloca o camera"; dupa asta sincronizarea o aliniaza singura (o muta daca e alt apartament si e liber).
export type Nealocata = {
  id5sd: string; nume: string; checkin: string; checkout: string; pret: number; canal: string; sursa: string
  telefon: string|null; nrPersoane: number|null; statusNou: string; status5sd: string
  rid: string|null; aptId: string|null; alocataManual: boolean; dinPms?: boolean
}

export async function incarcaNealocate(): Promise<Nealocata[]> {
  const azi = aziISO()
  const dinAzi = new Date(); dinAzi.setDate(dinAzi.getDate() - 3)
  const panaLa = new Date(); panaLa.setFullYear(panaLa.getFullYear() + 2)
  const resp = await fetch('/api/fivestar', { method:'POST', headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({ actiune:'get_bookings', checkin: fmt5star(dinAzi.toISOString()), checkout: fmt5star(panaLa.toISOString()) }) })
  const data = await resp.json()
  const lista: any[] = Array.isArray(data) ? data : []
  const nealocate = lista.filter(b => {
    const st = String(b.status_rezervare||'').toLowerCase()
    return !st.includes('anulat') && !b.tip_camera && !b.numar_camera && String(b.nume||'').trim() && parse5star(b.ultima_zi||'') >= azi
  })
  if (!nealocate.length) return []
  // Ce avem deja la noi pentru fiecare (dupa ID-ul 5starDesk din observatii)
  const ids = nealocate.map(b => String(b.id))
  const { data: rows } = await supabase.from('rezervari').select('id,apartament_id,observatii,camera_semnalata,status_rezervare')
    .or(ids.map(id => `observatii.ilike.%${id}%`).join(','))
  const peId: Record<string, any> = {}
  for (const r of rows||[]) for (const id of idsDinObs(r.observatii)) if (ids.includes(id) && r.status_rezervare !== 'anulata' && !peId[id]) peId[id] = r
  return nealocate.map(b => {
    const r = peId[String(b.id)]
    const st = String(b.status_rezervare||'').toLowerCase()
    return {
      id5sd: String(b.id), nume: String(b.nume).trim(), checkin: parse5star(b.prima_zi), checkout: parse5star(b.ultima_zi),
      pret: (parseFloat(b.pret_camera||'0')||0) + (parseFloat(b.pret_extra||'0')||0), canal: parseCanal(b.sursa||''), sursa: String(b.sursa||''),
      telefon: b.telefon ? corecteazaTelefon(String(b.telefon)) : null, nrPersoane: (Number(b.adulti)||0) + (Number(b.copii)||0) || null,
      statusNou: st.includes('cazat') ? 'finalizata' : 'confirmata', status5sd: String(b.status_rezervare||''),
      // „alocata la noi” = e in calendar pe un apartament (alocata manual, venita prin PMS Connect pe apartament, mutata de
      // tine) - nu doar cele alocate din panoul asta; NEALOCAT = scoasa din calendar pana o aloci
      rid: r?.id || null, aptId: r && r.apartament_id && r.camera_semnalata !== 'NEALOCAT' ? r.apartament_id : null, alocataManual: !!(r && r.apartament_id && r.camera_semnalata !== 'NEALOCAT'),
      dinPms: !!r && String(r.observatii || '').includes('PMS 5SD'),
    }
  }).sort((a, b) => a.checkin.localeCompare(b.checkin))
}

// Aloca (sau realoca) o rezervare nealocata pe un apartament, doar in aplicatie
export async function alocaNealocata(n: Nealocata, aptId: string): Promise<string|null> {
  const marcaj = { camera_semnalata: 'ALOCAT_MANUAL', camera_semnalata_la: new Date().toISOString() }
  if (n.rid) {
    const { error } = await supabase.from('rezervari').update({ apartament_id: aptId, ...marcaj }).setHeader('x-sursa', 'sync5sd').eq('id', n.rid)
    return error ? error.message : null
  }
  const { error } = await supabase.from('rezervari').insert(cuComisionImplicit({
    apartament_id: aptId, canal: n.canal, nume_client: n.nume, data_checkin: n.checkin, data_checkout: n.checkout,
    suma_incasata: n.pret, valoare_bruta: n.pret, moneda: 'RON', telefon_client: n.telefon, nr_persoane: n.nrPersoane,
    status_rezervare: n.statusNou, status_plata: n.pret > 0 ? 'achitat' : 'neplatit', status_decont: 'nedecontat',
    observatii: ['nealocată 5SD', n.id5sd, n.status5sd].filter(Boolean).join(' | '), ...marcaj,
  })).setHeader('x-sursa', 'sync5sd')
  if (error) return error.message
  await eliminaDubluriProaspete(n.id5sd)
  return null
}

// Lista nealocatelor, tinuta 5 minute in memorie - o folosesc si avertismentele de la rezervare noua
// (Calendar, Rezervari, Smart Booking), ca sa nu ceara 5starDesk la fiecare deschidere de formular
let _nealocateCache: { t: number; p: Promise<Nealocata[]> } | null = null
export function nealocateCache(fortat = false): Promise<Nealocata[]> {
  if (!fortat && _nealocateCache && Date.now() - _nealocateCache.t < 5 * 60 * 1000) return _nealocateCache.p
  const p = incarcaNealocate().catch(() => { _nealocateCache = null; return [] as Nealocata[] })
  _nealocateCache = { t: Date.now(), p }
  return p
}

// Notite interne pe rezervarile nealocate (cerut direct) - in setari, {id5sd: {text, la}}, fara migrare
export const CHEIE_NOTE_NEALOCATE = 'nealocate_note'
export async function citesteNoteNealocate(): Promise<Record<string, { text: string; la: string }>> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_NOTE_NEALOCATE).maybeSingle()
  try { const v = JSON.parse(data?.valoare || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} }
}
export async function salveazaNotaNealocata(id5sd: string, text: string): Promise<boolean> {
  const note = await citesteNoteNealocate()   // citire proaspata, ca doua dispozitive sa nu-si stearga notitele
  if (text.trim()) note[id5sd] = { text: text.trim(), la: new Date().toISOString() }; else delete note[id5sd]
  const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_NOTE_NEALOCATE, valoare: JSON.stringify(note) }, { onConflict: 'cheie' })
  return !error
}

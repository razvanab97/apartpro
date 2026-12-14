// Facturi de plată (cerut direct: în Asistent un mod „Facturi” care „să identifice facturile, să-mi spună care trebuiesc
// plătite, să confirmăm direct aici plata unei facturi sau a alteia, să putem adăuga aici factura și să zicem la ce
// apartament și să lege direct acolo factura; dacă a fost plătită să o seteze ca plătită, dacă nu, de plată, să nu uite
// care e și să aducă reminder pentru când sunt la scadență”).
// Sursa e tabela `cheltuieli` (aceeași ca paginile Cheltuieli și Facturi): status 'validat' (sau 'platit') = plătită,
// altfel de plată; `data` = scadența (așa o salvează și /facturi); `fisier_url` = factura atașată (bucket „Facturi”).
import { supabase } from '@/lib/supabase'
import { adaugaInbox } from '@/lib/reamintiri'
import { lunaRand, numeLuna } from '@/lib/facturaLuna'

export const ETICHETA_CATEGORIE: Record<string, string> = {
  chirie: 'Chirie', asociatie: 'Asociație', eon_curent: 'E.ON Energie', eon_gaz: 'E.ON Gaz', eon_duo: 'E.ON DUO',
  internet: 'Internet', salubris: 'Salubris', alte: 'Alte', contabilitate: 'Contabilitate', consumabile: 'Consumabile',
  salariati: 'Salariați', tva_intracomunitar: 'TVA intracomunitar', impozit_profit: 'Impozit pe profit', taxa_proprietati: 'Taxă pe proprietăți',
}
// categoriile in care o factura noua poate fi pusa (coloanele din Cheltuieli + „alte”)
export const CATEGORII_FACTURA = ['asociatie', 'eon_curent', 'eon_gaz', 'eon_duo', 'internet', 'salubris', 'chirie', 'alte'] as const
// E.ON DUO = energie + gaz pe aceeasi factura (cerut direct). In Cheltuieli nu are coloana proprie: se salveaza la
// E.ON Energie, ca facturile DUO din /facturi, iar descrierea incepe cu „E.ON DUO” ca sa se vada ce e
export const ETICHETA_DUO = 'E.ON DUO (energie + gaz)'
export const colSalvare = (cat: string) => cat === 'eon_duo' ? 'eon_curent' : cat

export const ePlatita = (status: any) => status === 'validat' || status === 'platit'
export const scadentaRand = (r: { data?: string | null; data_scadenta?: string | null }) => String(r.data_scadenta || r.data || '').slice(0, 10)
export const aziRo = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
export const plusZile = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const zileIntre = (de: string, pana: string) => Math.round((new Date(pana + 'T12:00:00Z').getTime() - new Date(de + 'T12:00:00Z').getTime()) / 86400000)
export const lei = (n: number) => (Math.round(n * 100) / 100).toLocaleString('ro-RO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const ziScurt = (d: string) => { const L = ['ian.', 'feb.', 'mar.', 'apr.', 'mai', 'iun.', 'iul.', 'aug.', 'sept.', 'oct.', 'nov.', 'dec.']; return d ? `${Number(d.slice(8, 10))} ${L[Number(d.slice(5, 7)) - 1] || ''}` : '—' }

// "null"/goale nu sunt numere de factura valide (acelasi filtru ca /facturi)
export function validNr(nr?: string | null): string { const s = String(nr || '').trim(); return s && !['null', 'n/a', 'undefined'].includes(s.toLowerCase()) ? s : '' }
// numarul facturii din nota „Factură <nr> | <perioadă>” - nu numele fisierului (aceeasi regula ca /facturi)
export const nrDinNota = (nota?: string | null) => { const m = /Factur[aă]\s+([^|]+?)\s*(\||$)/i.exec(nota || ''); const n = (m?.[1] || '').trim(); return /\d{4,}/.test(n) && !/\.(pdf|jpe?g|png)$/i.test(n) ? n.replace(/\s+/g, '') : '' }

// categoria de furnizor din /api/facturi-extract -> coloana din Cheltuieli (aceeasi regula ca saveToSupabase din /facturi)
const COL_DIN_FURNIZOR: Record<string, string> = {
  'e.on gaz': 'eon_gaz', eon_gaz: 'eon_gaz', 'e.on curent': 'eon_curent', 'e.on duo': 'eon_duo', eon_curent: 'eon_curent', eon_duo: 'eon_duo',
  chirie: 'chirie', urbica: 'asociatie', asociatie: 'asociatie', termoservice: 'asociatie', royal: 'asociatie', salubris: 'salubris', internet: 'internet',
}
export function colDinFactura(categorieLabel?: string | null, categorie?: string | null): string {
  const a = String(categorieLabel || '').toLowerCase().trim(), b = String(categorie || '').toLowerCase().trim()
  if ((CATEGORII_FACTURA as readonly string[]).includes(b)) return b
  return COL_DIN_FURNIZOR[a] || COL_DIN_FURNIZOR[b] || 'alte'
}

// ── potrivirea apartamentului dupa datele facturii (aceleasi reguli ca pagina /facturi → buildFactura) ──
type AptMin = { id: string; nota: string | null; nume: string | null; adresa?: string | null }
const URBICA_COD_MAP: Record<string, string> = {
  isextia5: '83', is1c3zgu: '94', isue3rni: '88', isqu7njc: '99', isrjpjvo: '32', is9woaaw: '33', isbiba8y: '59', is9pgrum: '9', isxdhxbg: '64', islynpyd: '16',
}
const URBICA_COD_NOTA_MAP: Record<string, string> = { is9pgrum: 'NT9' }
const TERMOSERVICE_BL: Record<string, string> = { a43: 'Mircea', vamasoaia: 'Mircea' }
const EBLOC_ADRESE: Record<string, string> = { rozelor: 'HD02' }
const nrDinCod = (nota: string | null) => (nota || '').match(/\d+/)?.[0] || null

function dupaAdresa(adresa: string | null | undefined, apts: AptMin[], nrExplicit?: string | null): string | null {
  if (!adresa || !apts.length) return null
  const af = adresa.toLowerCase().replace(/[,.\-]/g, ' ').replace(/\s+/g, ' ').trim()
  const cuvinte = af.split(' ').filter(w => w.length > 3)
  const nrAp = nrExplicit || af.match(/\bap(?:artament|\.)?\s*(\d+)\b/i)?.[1] || null
  let best: { id: string; s: number } | null = null
  for (const a of apts) {
    const adr = (a.adresa || '').toLowerCase().replace(/[,.\-]/g, ' '), nota = (a.nota || '').toLowerCase(), nume = (a.nume || '').toLowerCase(), nr = nrDinCod(a.nota)
    let s = 0
    if (adr) for (const w of cuvinte) if (adr.includes(w)) s += 2
    if (nrAp && nr) s += Number(nrAp) === Number(nr) ? 50 : -30
    if (nota.length > 2 && af.includes(nota)) s += 5
    if (nume.length > 2 && af.includes(nume)) s += 3
    if (s > 0 && (!best || s > best.s)) best = { id: a.id, s }
  }
  return best && best.s >= 2 ? best.id : null
}

export function potrivesteApartament(f: any, apts: AptMin[]): { id: string | null; conflict: string | null } {
  const fz = String(f?.furnizor || '').toLowerCase(), adr = String(f?.adresa_consum || '').toLowerCase()
  // codul e in `nota`; apartamentele „AB Extra” (R99, Canta, Mircea) au numele in `nume` si nota goala
  const dupaNota = (n: string) => apts.find(a => (a.nota || '').toUpperCase() === n.toUpperCase())?.id || apts.find(a => !a.nota && (a.nume || '').toUpperCase() === n.toUpperCase())?.id || null
  const nrUrbica = f?.cod_locatie_urbica ? URBICA_COD_MAP[f.cod_locatie_urbica] || null : null
  const nrAdresa = String(f?.adresa_consum || '').match(/\bap(?:artament)?\.?\s*(\d+)/i)?.[1] || (f?.nr_apartament ? String(f.nr_apartament).replace(/\D/g, '') || null : null)
  if (f?.cod_locatie_urbica && !nrUrbica) return { id: null, conflict: `Cod Urbica ${f.cod_locatie_urbica} necunoscut — alege apartamentul` }
  if (nrUrbica && nrAdresa && Number(nrUrbica) !== Number(nrAdresa)) return { id: null, conflict: `Codul Urbica spune ap. ${nrUrbica}, adresa spune ap. ${nrAdresa} — alege apartamentul` }
  const nrExplicit = nrUrbica || f?.nr_apartament || null
  const nd = f?.cod_locatie_urbica ? URBICA_COD_NOTA_MAP[f.cod_locatie_urbica] : null
  if (nd && dupaNota(nd)) return { id: dupaNota(nd), conflict: null }
  const royal = fz.includes('royal') || adr.includes('bl. r7') || adr.includes('bl r7')
  if (royal) { const id = dupaNota('R99'); if (id) return { id, conflict: null } }
  if (fz.includes('termo')) for (const [k, n] of Object.entries(TERMOSERVICE_BL)) if (adr.includes(k)) {
    const id = apts.find(a => (a.nota || '').toLowerCase().includes(n.toLowerCase()) || (a.nume || '').toLowerCase().includes(n.toLowerCase()))?.id
    if (id) return { id, conflict: null }
  }
  if (/e-?bloc|kondo/.test(fz) || String(f?.detalii || '').toLowerCase().includes('e-bloc')) for (const [k, n] of Object.entries(EBLOC_ADRESE)) if (adr.includes(k) && dupaNota(n)) return { id: dupaNota(n), conflict: null }
  if (!royal) for (const a of [f?.adresa_consum, ...(f?.adrese_matching || []), f?.adresa_titular].filter(Boolean)) { const id = dupaAdresa(a, apts, nrExplicit); if (id) return { id, conflict: null } }
  if (f?.titular) {
    const t = String(f.titular).toLowerCase()
    const a = apts.find(x => ((x.nota || '').length > 2 && t.includes((x.nota || '').toLowerCase())) || ((x.nume || '').length > 3 && t.includes((x.nume || '').toLowerCase())))
    if (a) return { id: a.id, conflict: null }
  }
  return { id: null, conflict: null }
}

// ── reamintirea automata de scadenta (cron-reamintiri, dimineata) ──
// O singura notificare pe zi, doar cand e ceva: facturile / platile neplatite cu scadenta AZI si cele cu scadenta peste
// 3 zile (ca sa ai timp sa platesti); lunea se adauga si cate restante sunt (scadenta trecuta). Nimic programat de mana.
export type RandPlata = { id: string; apartament_id: string | null; categorie: string; descriere: string | null; valoare: number; status: string; data: string; data_scadenta?: string | null; nota: string | null; fisier_url: string | null; apartament?: any }
export const SELECT_PLATA = 'id,apartament_id,categorie,descriere,valoare,status,data,data_scadenta,nota,fisier_url,data_plata,apartament:apartamente(nota,nume)'
export const etichetaPlata = (r: RandPlata) => {
  const a = Array.isArray(r.apartament) ? r.apartament[0] : r.apartament
  const apt = a?.nota || a?.nume || ''
  const ce = String(r.descriere || ETICHETA_CATEGORIE[r.categorie] || r.categorie).split('—')[0].trim()
  return `${apt ? apt + ' · ' : ''}${ce}`
}

export async function citestePlatiNeplatite(panaLa?: string): Promise<RandPlata[]> {
  let q = supabase.from('cheltuieli').select(SELECT_PLATA).not('status', 'in', '(validat,platit)').gt('valoare', 0).order('data', { ascending: true }).limit(1000)
  if (panaLa) q = q.lte('data', panaLa)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return ((data || []) as any[]).filter(r => !ePlatita(r.status))
}

export async function livreazaScadente(origin: string, o: { simulare?: boolean } = {}) {
  const azi = aziRo(), peste3 = plusZile(azi, 3)
  const cheie = `facturi_scadente_notif_${azi}`
  const { data: deja } = await supabase.from('setari').select('valoare').eq('cheie', cheie).maybeSingle()
  if (deja && !o.simulare) return { sarit: 'deja trimis azi' }
  const toate = await citestePlatiNeplatite(peste3)
  const azil = toate.filter(r => scadentaRand(r) === azi), curand = toate.filter(r => scadentaRand(r) === peste3)
  const luni = new Date(azi + 'T12:00:00Z').getUTCDay() === 1
  const restante = luni ? toate.filter(r => scadentaRand(r) < azi) : []
  const linie = (r: RandPlata) => `${etichetaPlata(r)} — ${lei(Number(r.valoare))} lei${r.fisier_url ? ' 📄' : ''}`
  const linii = [
    ...azil.map(r => `Scadență AZI: ${linie(r)}`),
    ...curand.map(r => `Scadență ${ziScurt(peste3)} (peste 3 zile): ${linie(r)}`),
    ...(restante.length ? [`Restante (scadența a trecut): ${restante.length} · ${lei(restante.reduce((s, r) => s + Number(r.valoare), 0))} lei — vezi în Asistent → Facturi`] : []),
  ]
  const n = azil.length + curand.length
  const total = [...azil, ...curand].reduce((s, r) => s + Number(r.valoare), 0)
  const titlu = n ? `📄 Facturi la scadență: ${n} · ${lei(total)} lei` : `📄 ${restante.length} facturi restante`
  if (o.simulare) return { simulare: true, dejaTrimisAzi: !!deja, n, titlu, linii }
  if (!linii.length) { await supabase.from('setari').upsert({ cheie, valoare: JSON.stringify({ n: 0, la: new Date().toISOString() }) }, { onConflict: 'cheie' }); return { n: 0 } }
  // intai „o data pe zi”, apoi notificarile (doua rulari apropiate nu trimit de doua ori)
  await supabase.from('setari').upsert({ cheie, valoare: JSON.stringify({ n, restante: restante.length, la: new Date().toISOString() }) }, { onConflict: 'cheie' })
  await supabase.from('notificari').insert(linii.map(l => ({ mesaj: `📄 ${l}`, tip: 'reamintire', citit: false, url: '/cheltuieli' })))
  await adaugaInbox([{ text: `${titlu}\n${linii.map(l => '• ' + l).join('\n')}\nSpune-mi „am plătit …” sau deschide modul 🧾 Facturi ca să le bifezi.` }]).catch(() => {})
  let push: any = null
  try {
    const res = await fetch(`${origin}/api/push-send`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: titlu, body: linii.slice(0, 4).join('\n') + (linii.length > 4 ? `\n+ încă ${linii.length - 4}` : ''), url: '/cheltuieli', tag: 'facturi-' + azi }) })
    push = await res.json().catch(() => null)
  } catch (e) { push = { eroare: e instanceof Error ? e.message : 'push' } }
  return { n, restante: restante.length, linii, push }
}

// ── dubluri (cerut direct: „atunci când avem o factură în sistem, asistentul să o identifice și să ne spună că deja există”) ──
// Aceeasi factura = acelasi numar de factura (pe acelasi apartament sau cu aceeasi suma - o factura Urbica impartita pe
// mai multe apartamente are acelasi numar dar sume diferite, ca la /facturi), SAU, cand nu se stie numarul, aceeasi suma
// la acelasi apartament, cu factura atasata, cu scadenta la cel mult 40 de zile distanta. Plata lunii fara factura
// (Internet / Chirie puse automat) NU e dublura - de ea se leaga factura noua.
export type Dublura = RandPlata & { data_plata?: string | null; motiv: string }
const nrCurat = (s: any) => validNr(s).replace(/\s+/g, '')
// luna (YYYY-MM, Update 392): aceeași sumă în ALTĂ lună nu e dublură (ex. Urbica august vs. septembrie); fără apartament,
// se caută după sumă + lună la toate apartamentele (doar când luna e cunoscută - altfel suma singură e prea slabă)
export async function cautaDubluri(f: { nr?: string | null; valoare?: number | null; apartament_id?: string | null; scadenta?: string | null; luna?: string | null }): Promise<Dublura[]> {
  const nr = nrCurat(f.nr), v = Math.round((Number(f.valoare) || 0) * 100) / 100, apt = f.apartament_id || null
  const gasite = new Map<string, Dublura>()
  const sel = SELECT_PLATA + ',data_plata'
  if (/\d{4,}/.test(nr)) {
    // se cauta dupa cifre: numarul e salvat cu spatii („Factură BCVMD 12294”), iar `nr` e fara spatii - altfel nu se gasea
    const cifre = (nr.match(/\d{4,}/g) || []).sort((a, b) => b.length - a.length)[0]
    const { data } = await supabase.from('cheltuieli').select(sel).ilike('nota', `%${cifre}%`).limit(20)
    for (const r of (data || []) as any[]) if (nrDinNota(r.nota) === nr && ((apt && r.apartament_id === apt) || (v > 0 && Math.abs(Number(r.valoare) - v) < 0.01)))
      gasite.set(r.id, { ...r, motiv: 'același număr de factură' })
  }
  const luna = f.luna || null
  if (v > 0 && (apt || luna)) {
    let q = supabase.from('cheltuieli').select(sel).gte('valoare', v - 0.01).lte('valoare', v + 0.01).or('fisier_url.not.is.null,nota.ilike.Factur*').limit(apt ? 10 : 30)
    if (apt) q = q.eq('apartament_id', apt)
    // cu luna cunoscută nu mai limităm la ±40 de zile de scadență: scadența citită poate lipsi (atunci e „azi”)
    if (!luna && /^\d{4}-\d{2}-\d{2}$/.test(f.scadenta || '')) q = q.gte('data', plusZile(f.scadenta!, -40)).lte('data', plusZile(f.scadenta!, 40))
    const { data } = await q
    for (const r of (data || []) as any[]) {
      const nrVechi = nrDinNota(r.nota), lr = lunaRand(r)
      if (gasite.has(r.id) || (nr && nrVechi && nrVechi !== nr)) continue   // ambele cu numar si diferite -> facturi diferite
      if (luna && lr && lr !== luna) continue   // aceeasi suma, alta luna -> alta factura
      if (!apt && lr !== luna) continue         // fara apartament: doar luna confirmata
      if (!lr && /^\d{4}-\d{2}-\d{2}$/.test(f.scadenta || '') && Math.abs(zileIntre(f.scadenta!, scadentaRand(r) || f.scadenta!)) > 40) continue   // rand fara luna: doar in jurul scadentei
      gasite.set(r.id, { ...r, motiv: luna && lr === luna ? `aceeași sumă, aceeași lună (${numeLuna(luna)})${apt ? ', același apartament' : ''}` : 'aceeași sumă la același apartament, în aceeași perioadă' })
    }
  }
  return Array.from(gasite.values())
}
export const descrieDublura = (d: Dublura) => `${etichetaPlata(d)} — ${lei(Number(d.valoare))} lei${lunaRand(d) ? `, luna ${numeLuna(lunaRand(d))}` : ''}, scadența ${ziScurt(scadentaRand(d))}, ${ePlatita(d.status) ? `plătită${d.data_plata ? ' pe ' + ziScurt(String(d.data_plata)) : ''}` : 'de plată'}${nrDinNota(d.nota) ? `, nr. ${nrDinNota(d.nota)}` : ''} (${d.motiv})`

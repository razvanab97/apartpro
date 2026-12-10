import { supabase, corecteazaTelefon } from '@/lib/supabase'
import { campuriModificateManual, mutataManual } from '@/lib/mutareManuala'
import { cuComisionImplicit } from '@/lib/comisionPlatforma'
import { idsDinObs } from '@/lib/syncFivestar'
import type { Rezervare5sd } from '@/lib/pms5sd'

// 5starDesk PMS Connect - din TEST în REAL (Update 325, cerut direct: „cum facem să transformăm din test în realitate, că a
// intrat această rezervare și încă nu apare în sistem”). O rezervare primită de la 5starDesk se scrie în `rezervari` în
// ACELAȘI format ca sincronizarea de noapte („NOTA | ID 5starDesk | PMS 5SD” în observații), așa că sincronizarea veche o
// recunoaște după ID (aceeași serie de numere, verificat) și nu o dublează. Se aplică:
//  - automat, la primire, DOAR când modul e „real” (setari „pms5sd_mod”, comutat din pagina PMS Connect);
//  - la cerere, din butonul fiecărei rezervări din jurnal (și în modul test).
// Mutarea pe alt apartament NU se face orbește (ca la sincronizare): rezervarea rămâne și e semnalată (camera_semnalata).

export const CHEIE_MOD = 'pms5sd_mod'
export const MARCAJ_PMS = 'PMS 5SD'
export type ModPms = 'test' | 'real'
export const parseMod = (v: any): ModPms => String(v || '').trim() === 'real' ? 'real' : 'test'

export function canalDin(r: Rezervare5sd): string {
  const t = `${r.comentariu} ${r.email}`.toLowerCase()
  if (t.includes('airbnb')) return 'airbnb'
  if (t.includes('booking')) return 'booking'
  return 'direct'
}
// codul rezervării de pe platformă, din comentariul trimis de 5starDesk („Booking.com reservation id: 6382…”, cod Airbnb HM…)
export function codPlatforma(r: Rezervare5sd): string | null {
  const b = r.comentariu.match(/booking\.com\s*reservation\s*id\s*:?\s*(\d{6,})/i)
  if (b) return b[1]
  const a = r.comentariu.match(/\b(HM[A-Z0-9]{8})\b/)
  return a ? a[1] : null
}

// câmpurile goale în apartpro pe care 5starDesk le are (sincronizarea veche nu aduce email / nr. Booking) - Update 326
export function completari(g: any, r: Rezervare5sd): Record<string, any> {
  const p: Record<string, any> = {}, cod = codPlatforma(r)
  if (!g.email_client && r.email) p.email_client = r.email
  if (!g.cod_rezervare_platforma && cod) p.cod_rezervare_platforma = cod
  if (!g.telefon_client && r.telefon) p.telefon_client = corecteazaTelefon(r.telefon)
  if (!g.nr_persoane && r.oaspeti) p.nr_persoane = r.oaspeti
  return p
}
export const NUME_CAMP: Record<string, string> = { email_client: 'email', cod_rezervare_platforma: 'nr. rezervare platformă', telefon_client: 'telefon', nr_persoane: 'persoane',
  status_rezervare: 'stare', data_checkin: 'check-in', data_checkout: 'check-out', suma_incasata: 'sumă', valoare_bruta: 'sumă', camera_semnalata: 'apartament', observatii: 'ID 5starDesk' }
const numeCampuri = (p: Record<string, any>) => [...new Set(Object.keys(p).filter(k => k !== 'camera_semnalata_la' && k !== 'valoare_bruta').map(k => NUME_CAMP[k] || k))].join(', ')

export type Aplicare = { stare: 'creata' | 'actualizata' | 'legata' | 'anulata' | 'exista' | 'nimic' | 'eroare'; detaliu: string; rezervare_id?: string; la: string }

export async function aplicaRezervare5sd(r: Rezervare5sd): Promise<Aplicare> {
  const la = new Date().toISOString(), id = r.reservationId.replace(/\D/g, '')
  const out = (stare: Aplicare['stare'], detaliu: string, rezervare_id?: string): Aplicare => ({ stare, detaliu, rezervare_id, la })
  if (id.length < 5) return out('eroare', 'ID 5starDesk invalid')
  const { data: apt } = await supabase.from('apartamente').select('id,nume,nota').eq('id', r.roomTypeId).maybeSingle()
  if (!apt) return out('eroare', `Camera „${r.roomTypeId}” nu e un apartament din apartpro`)
  const cols = 'id,apartament_id,data_checkin,data_checkout,status_rezervare,observatii,suma_incasata,moneda,camera_semnalata,email_client,cod_rezervare_platforma,telefon_client,nr_persoane'
  const [byId, byDate] = await Promise.all([
    supabase.from('rezervari').select(cols).ilike('observatii', `%${id}%`).limit(10),
    supabase.from('rezervari').select(cols).eq('apartament_id', apt.id).eq('data_checkin', r.checkin).eq('data_checkout', r.checkout).neq('status_rezervare', 'anulata').limit(5),
  ])
  if (byId.error || byDate.error) return out('eroare', 'Nu am putut citi rezervările: ' + (byId.error || byDate.error)!.message)
  const gId = (byId.data || []).find((x: any) => idsDinObs(x.observatii).includes(id))
  // pe aceleași date, dar fără ID 5starDesk (pusă de mână) -> e aceeași; cu ALT ID -> altă rezervare
  const gData = gId ? undefined : (byDate.data || []).find((x: any) => !idsDinObs(x.observatii).length)
  const g: any = gId || gData
  const upd = (p: Record<string, any>) => supabase.from('rezervari').update(p).setHeader('x-sursa', 'pms5sd').eq('id', g.id)

  if (r.status === 'Cancelled') {
    if (!g || g.status_rezervare === 'anulata') return out('nimic', g ? 'Era deja anulată în apartpro' : 'Anulată — nu exista în apartpro', g?.id)
    const { error } = await upd({ status_rezervare: 'anulata' })
    return error ? out('eroare', error.message, g.id) : out('anulata', 'Anulată în apartpro', g.id)
  }
  if (gData) {
    const c = completari(gData, r)
    const { error } = await upd({ observatii: [gData.observatii, id, MARCAJ_PMS].filter(Boolean).join(' | '), ...c })
    return error ? out('eroare', error.message, g.id) : out('legata', 'Exista deja (aceleași date) — am legat-o de ID-ul 5starDesk' + (Object.keys(c).length ? ` și am completat: ${numeCampuri(c)}` : ''), g.id)
  }
  if (gId) {
    const p: Record<string, any> = completari(g, r)
    if (g.status_rezervare === 'anulata') p.status_rezervare = 'confirmata'
    // Update 372: datele / suma schimbate de noi în apartpro nu se rescriu cu cele din 5starDesk
    const vreaSuma = r.total > 0 && r.moneda === 'RON' && String(g.moneda || 'RON').toUpperCase() === 'RON' && Number(g.suma_incasata) !== r.total
    const blocate = (g.data_checkin !== r.checkin || g.data_checkout !== r.checkout || vreaSuma) ? await campuriModificateManual(g.id, g) : new Set<string>()
    if (g.data_checkin !== r.checkin && !blocate.has('data_checkin')) p.data_checkin = r.checkin
    if (g.data_checkout !== r.checkout && !blocate.has('data_checkout')) p.data_checkout = r.checkout
    if (vreaSuma && !blocate.has('suma_incasata')) { p.suma_incasata = r.total; p.valoare_bruta = r.total }
    // mutată de noi în apartpro (Update 342) -> nu se semnalează ca nepotrivire
    if (g.apartament_id !== apt.id && g.camera_semnalata !== apt.nota && !(await mutataManual(g.id, g.apartament_id))) { p.camera_semnalata = apt.nota || 'ALT'; p.camera_semnalata_la = la }
    if (!Object.keys(p).length) return out('exista', 'Există deja, identică', g.id)
    const { error } = await upd(p)
    return error ? out('eroare', error.message, g.id) : out('actualizata', 'Actualizată: ' + numeCampuri(p) + (p.camera_semnalata ? ' (alt apartament — vezi „Camere semnalate”)' : ''), g.id)
  }
  const cod = codPlatforma(r)
  const rand = cuComisionImplicit({
    apartament_id: apt.id, canal: canalDin(r), nume_client: r.nume || 'Oaspete 5starDesk',
    email_client: r.email || null, telefon_client: r.telefon ? corecteazaTelefon(r.telefon) : null,
    data_checkin: r.checkin, data_checkout: r.checkout, nr_persoane: r.oaspeti || null,
    suma_incasata: r.total, valoare_bruta: r.total, moneda: r.moneda || 'RON',
    status_rezervare: 'confirmata', status_plata: r.total > 0 ? 'achitat' : 'neplatit', status_decont: 'nedecontat',
    observatii: [apt.nota, id, MARCAJ_PMS].filter(Boolean).join(' | '),
    ...(cod ? { cod_rezervare_platforma: cod } : {}),
  })
  let ins = await supabase.from('rezervari').insert(rand).setHeader('x-sursa', 'pms5sd').select('id').single()
  if (ins.error && cod) { const { cod_rezervare_platforma, ...fara } = rand as any; ins = await supabase.from('rezervari').insert(fara).setHeader('x-sursa', 'pms5sd').select('id').single() }
  if (ins.error) return out('eroare', ins.error.message)
  // altă rezervare activă pe aceleași nopți -> o semnalăm (nu blocăm: 5starDesk e sursa rezervărilor de pe platforme)
  const { data: supr } = await supabase.from('rezervari').select('id').eq('apartament_id', apt.id).neq('id', ins.data.id).neq('status_rezervare', 'anulata').lt('data_checkin', r.checkout).gt('data_checkout', r.checkin).limit(3)
  return out('creata', `Creată în apartpro (${apt.nota || apt.nume})${supr?.length ? ` — ⚠ se suprapune cu ${supr.length} altă rezervare, verifică în Calendar` : ''}`, ins.data.id)
}

// rezultatul aplicării se notează pe intrarea din jurnal (după momentul primirii + ID), ca pagina să-l arate
export async function noteazaInJurnal(cheie: string, la: string, reservationId: string, a: Aplicare) {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', cheie).maybeSingle()
  let l: any[] = []; try { const v = JSON.parse(data?.valoare || '[]'); if (Array.isArray(v)) l = v } catch {}
  const i = l.findIndex(x => x?.la === la && x?.r?.reservationId === reservationId)
  if (i < 0) return false
  l[i] = { ...l[i], aplicat: a }
  const { error } = await supabase.from('setari').upsert({ cheie, valoare: JSON.stringify(l) }, { onConflict: 'cheie' })
  return !error
}

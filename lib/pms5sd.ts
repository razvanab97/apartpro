// 5starDesk PMS Connect - MOD TEST, in paralel cu sincronizarea actuala (cerut direct: „creează sistemul doar de test pentru
// a integra token-ul în sistemul nostru, în paralel cu sistemul pe care îl avem acum, astfel încât să nu stricăm toată
// funcționalitatea”). Documentatia: „Documentatie integrare 5stardesk - PMS Connect” v1.0.
// - apartpro = „PMS extern”: fiecare apartament = un RoomType (Id = id-ul apartamentului) cu un singur RatePlan „STD”
// - IN TEST: rezervarile primite de la 5starDesk NU intra in `rezervari` - doar in jurnalul de test (setari
//   „pms5sd_test_rezervari”), comparate cu ce exista deja (adus de sincronizarea actuala); set_disp / set_prices NU se
//   trimit - doar se calculeaza si se afiseaza (previzualizare).

import { calculeazaZile, pretLista, netPentruLista, tarifEfectiv, type SetariTarife } from './tarife'

// Update 332 (cerut direct: „către Airbnb pleacă un preț prea mare comparativ cu Booking - să fie același preț și pe o platformă
// și pe alta”): DOUĂ tarife pe apartament. „STD” = Booking (încasat + comision + reducerea afișată - Genius/promoții, pe care
// Booking o scade la oaspete), „ABN” = Airbnb (încasat + comisionul Airbnb, fără reducere). Oaspetele vede același preț pe
// ambele, iar tu încasezi la fel. În 5starDesk, la mapare, tariful Airbnb se leagă de „Airbnb (ABN)”; până atunci rămâne pe STD.
export const RATE_PLAN = { RatePlanId: 'STD', RatePlanName: 'Booking' }
export const RATE_PLAN_AIRBNB = { RatePlanId: 'ABN', RatePlanName: 'Airbnb' }
export const RATE_PLANS = [RATE_PLAN, RATE_PLAN_AIRBNB]
const CANAL_PLAN = [['STD', 'booking'], ['ABN', 'airbnb']] as const
export const CHEIE_JURNAL = 'pms5sd_test_rezervari'
export const MAX_JURNAL = 120

type Apt = { id: string; nume: string; status?: string | null; pret_standard?: number | null; capacitate_max?: number | null }
type Rez = { id?: string; apartament_id: string | null; data_checkin: string; data_checkout: string; status_rezervare?: string | null; camera_semnalata?: string | null; observatii?: string | null; nume_client?: string | null }
type Blocare = { apt: string; de_la: string; pana_la: string }

export const scurt = (n: string) => String(n || '').replace(/\s*by AB HOMES\s*/i, '').trim()
export const plusZile = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
// Update 315 (cerut direct: „pentru mapare să scoatem locațiile următoare, să nu le mai trimită sistemul spre mapare”):
// apartamente excluse de la 5starDesk (setari „pms5sd_excluse” = lista de id-uri) - nu apar la GetRooms, disponibilitate, prețuri
export const CHEIE_EXCLUSE = 'pms5sd_excluse'
export const CHEIE_TRIMITERI = 'pms5sd_trimiteri'   // jurnalul trimiterilor reale (test pe un apartament, Update 322)
export const parseExcluse = (v: any): string[] => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x.map(String) : [] } catch { return [] } }
export const apartamenteActive = (apts: Apt[], excluse: string[] = []) => apts.filter(a => (!a.status || a.status === 'activ') && !excluse.includes(a.id))

// raspunsul la GetRooms
export function roomTypes(apts: Apt[], excluse: string[] = []) {
  return apartamenteActive(apts, excluse).map(a => ({ Id: a.id, Name: scurt(a.nume), RatePlans: RATE_PLANS, ...(a.capacitate_max ? { GuestMax: Number(a.capacitate_max) } : {}) }))
}

// noaptea `zi` e ocupata? (rezervare: check-in <= zi < check-out; blocare proprietar: de_la <= zi <= pana_la)
const rezActiva = (r: Rez) => r.status_rezervare !== 'anulata' && r.camera_semnalata !== 'NEALOCAT'

// Body.Allocation pentru set_disp: 1 = liber, 0 = ocupat, pentru `zile` nopti incepand cu `de`
export function allocation(apts: Apt[], rez: Rez[], blocari: Blocare[], de: string, zile: number, excluse: string[] = []) {
  const out: Record<string, Record<string, { AvailableRooms: number }>> = {}
  for (const a of apartamenteActive(apts, excluse)) {
    const r = rez.filter(x => x.apartament_id === a.id && rezActiva(x)), b = blocari.filter(x => x.apt === a.id)
    const m: Record<string, { AvailableRooms: number }> = {}
    for (let i = 0; i < zile; i++) {
      const z = plusZile(de, i)
      const ocupat = r.some(x => x.data_checkin <= z && z < x.data_checkout) || b.some(x => x.de_la <= z && z <= x.pana_la)
      m[z] = { AvailableRooms: ocupat ? 0 : 1 }
    }
    out[a.id] = m
  }
  return out
}

// Body.Rates pentru set_prices, RON/noapte. Cu „Setare prețuri” (lib/tarife, /tarife): prețul de listă al canalului ales
// pentru 5starDesk (implicit Booking: încasatul dorit + comision + reducere), pe zile, cu strategiile smart. Fără setări
// pentru un apartament -> prețul standard ca bază, cu aceleași strategii (tarifEfectiv, Update 324); fără niciun preț -> nimic.
export function rates(apts: Apt[], de: string, zile: number, t?: { set: SetariTarife; rez: Rez[]; blocari: Blocare[]; azi: string }, excluse: string[] = []) {
  return apartamenteActive(apts, excluse).map(a => {
    const te = t ? tarifEfectiv(t.set, a.id, a.pret_standard) : null, areMan = !!t?.set.ajustari.some(x => x.sursa === 'manual' && x.apt === a.id)
    if (t && (te || areMan)) {
      const ta2 = te?.t || { pret: 0 }
      const z = calculeazaZile({ aptId: a.id, t: ta2, set: t.set, rez: t.rez as any, blocari: t.blocari, azi: t.azi, de, zile }).filter(x => x.net > 0)
      return CANAL_PLAN.map(([plan, canal]) => ({ RoomTypeId: a.id, RatePlanId: plan, Entry: z.map(x => ({ Date: x.zi, Rate: String(pretLista(x.net, t.set.canale[canal])) })) }))
    }
    if (!(Number(a.pret_standard) > 0)) return []
    // fără setări de preț deloc: prețul standard e cel de pe Booking; pe Airbnb același încasat
    const ps = Number(a.pret_standard), c = t?.set.canale
    return CANAL_PLAN.map(([plan, canal]) => ({ RoomTypeId: a.id, RatePlanId: plan, Entry: Array.from({ length: zile }, (_, i) => ({ Date: plusZile(de, i), Rate: String(canal === 'booking' || !c ? ps : pretLista(netPentruLista(ps, c.booking), c[canal])) })) }))
  }).flat() as { RoomTypeId: string; RatePlanId: string; Entry: { Date: string; Rate: string }[] }[]
}

// Body.Rules pentru set_restrictions (formatul din documentația 5stardesk v1.0, Update 318): camera -> rate plan -> zi -> { MinStay }.
// Doar MinStay e procesat de 5stardesk. Din „Setare prețuri” (minimul de nopți pe zi, cu regulile smart); trimitem doar
// zilele cu minim > 1 (fără preț în Setare prețuri -> din prețul standard, Update 324; fără niciun preț -> nimic).
export function restrictions(apts: Apt[], de: string, zile: number, t: { set: SetariTarife; rez: Rez[]; blocari: Blocare[]; azi: string } | undefined, excluse: string[] = []) {
  const out: Record<string, Record<string, Record<string, { MinStay: number }>>> = {}
  if (!t) return out
  for (const a of apartamenteActive(apts, excluse)) {
    const ta = tarifEfectiv(t.set, a.id, a.pret_standard)?.t
    if (!ta) continue
    const m: Record<string, { MinStay: number }> = {}
    for (const x of calculeazaZile({ aptId: a.id, t: ta, set: t.set, rez: t.rez as any, blocari: t.blocari, azi: t.azi, de, zile })) if (x.minNopti > 1) m[x.zi] = { MinStay: x.minNopti }
    if (Object.keys(m).length) out[a.id] = Object.fromEntries(RATE_PLANS.map(p => [p.RatePlanId, m]))
  }
  return out
}

// prețurile (set_prices) și minimul de nopți (set_restrictions, pe TOATE zilele, minim 1) dintr-un SINGUR calcul pe zile per
// apartament (optimizare CPU): înainte, aceleași tarife se calculau o dată pentru prețuri și încă o dată pentru minimul de
// nopți. Rezultatul e identic cu rates() + minimul calculat separat (verificat pe datele reale înainte de schimbare).
export function tarifeSiMinim(apts: Apt[], de: string, zile: number, t: { set: SetariTarife; rez: Rez[]; blocari: Blocare[]; azi: string }, excluse: string[] = []) {
  const reguli: Record<string, Record<string, Record<string, { MinStay: number }>>> = {}
  const pr = apartamenteActive(apts, excluse).map(a => {
    const te = tarifEfectiv(t.set, a.id, a.pret_standard), areMan = !!t.set.ajustari.some(x => x.sursa === 'manual' && x.apt === a.id)
    if (te || areMan) {
      const toate = calculeazaZile({ aptId: a.id, t: te?.t || { pret: 0 }, set: t.set, rez: t.rez as Parameters<typeof calculeazaZile>[0]['rez'], blocari: t.blocari, azi: t.azi, de, zile })
      if (te?.t) { const m = Object.fromEntries(toate.map(z => [z.zi, { MinStay: Math.max(1, z.minNopti) }])); reguli[a.id] = Object.fromEntries(RATE_PLANS.map(p => [p.RatePlanId, m])) }
      const z = toate.filter(x => x.net > 0)
      return CANAL_PLAN.map(([plan, canal]) => ({ RoomTypeId: a.id, RatePlanId: plan, Entry: z.map(x => ({ Date: x.zi, Rate: String(pretLista(x.net, t.set.canale[canal])) })) }))
    }
    return rates([a], de, zile, t)
  }).flat() as { RoomTypeId: string; RatePlanId: string; Entry: { Date: string; Rate: string }[] }[]
  return { pr, reguli }
}

export const cerere = (method: 'set_disp' | 'set_prices' | 'set_restrictions', token: string, body: any) => ({ Method: method, Token: token, Body: body })

// rezervarea primita (Method: reservation) -> forma normalizata; null daca lipseste ceva esential
export type Rezervare5sd = { reservationId: string; hotelId: string; submit: string; checkin: string; checkout: string; nume: string; email: string; telefon: string
  comentariu: string; total: number; moneda: string; status: 'Confirmed' | 'Cancelled' | string; roomTypeId: string; ratePlanId: string; oaspeti: number; copii: number }
const ISO = /^\d{4}-\d{2}-\d{2}$/
export function citesteRezervare(body: any): { ok: true; r: Rezervare5sd } | { ok: false; eroare: string } {
  const b = body?.Body
  if (!b || typeof b !== 'object') return { ok: false, eroare: 'lipseste Body' }
  const room = Array.isArray(b.Rooms) ? b.Rooms[0] || {} : {}
  const r: Rezervare5sd = {
    reservationId: String(b.ReservationID ?? '').trim(), hotelId: String(b.HotelId ?? ''), submit: String(b.SubmitDate || ''),
    checkin: String(b.Arrival || '').slice(0, 10), checkout: String(b.Departure || '').slice(0, 10),
    nume: String(b.GuestFullName || '').trim().slice(0, 120), email: String(b.GuestEmail || '').trim().slice(0, 120), telefon: String(b.GuestPhone || '').trim().slice(0, 40),
    comentariu: String(b.GuestComment || '').replace(/<br\s*\/?>/gi, '\n').slice(0, 4000), total: Number(b.TotalPrice) || 0, moneda: String(b.Currency || 'RON').toUpperCase(),
    status: String(b.Status || ''), roomTypeId: String(room.RoomTypeId || ''), ratePlanId: String(room.RatePlanId || ''),
    oaspeti: Number(room.GuestCount) || 0, copii: Array.isArray(room.ChildAges) ? room.ChildAges.length : 0,
  }
  if (!r.reservationId) return { ok: false, eroare: 'lipseste ReservationID' }
  if (!ISO.test(r.checkin) || !ISO.test(r.checkout) || r.checkout <= r.checkin) return { ok: false, eroare: 'date Arrival/Departure invalide' }
  if (!['Confirmed', 'Cancelled'].includes(r.status)) return { ok: false, eroare: 'Status necunoscut: ' + r.status }
  return { ok: true, r }
}

// ce ar face sistemul nou cu rezervarea, fata de ce exista deja in apartpro (adus de sincronizarea actuala)
// - dupa ID-ul 5starDesk din observatii (asa le leaga sincronizarea actuala) sau dupa apartament + aceleasi date
export type Comparatie = { stare: 'exista' | 'exista_diferit' | 'lipseste' | 'anulata_ok' | 'anulata_dar_activa' | 'camera_necunoscuta'; detaliu: string; rezervare_id?: string }
export function compara(r: Rezervare5sd, rez: Rez[], apts: Apt[]): Comparatie {
  const apt = apts.find(a => a.id === r.roomTypeId)
  if (!apt) return { stare: 'camera_necunoscuta', detaliu: `RoomTypeId „${r.roomTypeId}” nu e un apartament din apartpro (maparea din 5starDesk e greșită?)` }
  const idRe = new RegExp(`(^|[^0-9])${r.reservationId.replace(/\D/g, '')}([^0-9]|$)`)
  const dupaId = r.reservationId.replace(/\D/g, '').length >= 4 ? rez.find(x => idRe.test(String(x.observatii || ''))) : undefined
  const dupaDate = rez.find(x => x.apartament_id === apt.id && x.data_checkin === r.checkin && x.data_checkout === r.checkout && x.status_rezervare !== 'anulata')
  const g = dupaId || dupaDate
  if (r.status === 'Cancelled') return g && g.status_rezervare !== 'anulata'
    ? { stare: 'anulata_dar_activa', detaliu: 'Anulată în 5starDesk, dar în apartpro rezervarea e încă activă', rezervare_id: g.id }
    : { stare: 'anulata_ok', detaliu: g ? 'Anulată și în apartpro' : 'Anulată — nu există în apartpro', rezervare_id: g?.id }
  if (!g) return { stare: 'lipseste', detaliu: `Nu există în apartpro — sistemul nou ar crea-o (${scurt(apt.nume)})` }
  const dif: string[] = []
  if (g.apartament_id !== apt.id) dif.push('alt apartament')
  if (g.data_checkin !== r.checkin || g.data_checkout !== r.checkout) dif.push(`alte date (${g.data_checkin} → ${g.data_checkout})`)
  if (g.status_rezervare === 'anulata') dif.push('anulată în apartpro')
  return dif.length ? { stare: 'exista_diferit', detaliu: 'Există, dar diferă: ' + dif.join(', '), rezervare_id: g.id } : { stare: 'exista', detaliu: dupaId ? 'Există deja (legată după ID-ul 5starDesk)' : 'Există deja (același apartament și aceleași date)', rezervare_id: g.id }
}

// token comparat in timp constant
export function tokenEgal(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

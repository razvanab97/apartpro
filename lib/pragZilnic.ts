// Pragul minim pe zi (cerut direct în Asistent, 04.12: „pragul minim de acoperire a costurilor fixe” — chiriile + utilitățile
// celor 11 apartamente ale noastre ≈ 36.328 lei/lună ≈ 1.211 lei/zi; ținta afișată: 1.300 lei/zi, actualizată lunar).
// Regulile date de utilizator: doar apartamentele noastre (nu cele în administrare), se numără NOPȚILE (check-in inclusiv,
// check-out exclus; rezervarea de zi = ziua ei), venitul unei nopți = valoarea brută a rezervării ÷ nopți (în lei),
// R99 nu mai aduce venit dar costul lui rămâne în prag; N33 are un oaspete pe termen lung (sumă fixă pe lună, fără rezervare).
// Setările stau în setari „prag_zilnic” (se pot schimba din bara din Asistent); aici doar calculul, pur (testat).

export type VenitFix = { apt: string; suma: number; moneda: string; de_la: string; pana_la: string; nota?: string }
export type ConfigPrag = { tinta: number; apartamente: string[]; fixe: VenitFix[] }
export const CHEIE_PRAG = 'prag_zilnic'
export const PRAG_IMPLICIT: ConfigPrag = {
  tinta: 1300,
  apartamente: ['EX59', 'M08', 'L88', 'L99', 'GS08', 'C64', 'HD02', 'N33', 'N32', 'NT9', 'R99'],
  fixe: [{ apt: 'N33', suma: 880, moneda: 'EUR', de_la: '2026-12-01', pana_la: '2027-01-31', nota: 'termen lung, pe lună' }],
}

export function citesteConfig(v: string | null | undefined): ConfigPrag {
  try {
    const o = JSON.parse(v || 'null')
    if (!o || typeof o !== 'object') return PRAG_IMPLICIT
    return {
      tinta: Number(o.tinta) > 0 ? Number(o.tinta) : PRAG_IMPLICIT.tinta,
      apartamente: Array.isArray(o.apartamente) && o.apartamente.length ? o.apartamente.map((x: any) => String(x).trim().toUpperCase()) : PRAG_IMPLICIT.apartamente,
      fixe: Array.isArray(o.fixe) ? o.fixe.filter((f: any) => f && f.apt && Number(f.suma) > 0) : PRAG_IMPLICIT.fixe,
    }
  } catch { return PRAG_IMPLICIT }
}

const zileIntre = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5)
const zileInLuna = (zi: string) => new Date(Date.UTC(Number(zi.slice(0, 4)), Number(zi.slice(5, 7)), 0)).getUTCDate()
const r2 = (n: number) => Math.round(n * 100) / 100

export type RandVenit = { apartament_id: string | null; data_checkin: string; data_checkout: string; valoare_bruta?: number | null; suma_incasata?: number | null; status_rezervare?: string | null; camera_semnalata?: string | null }
// rows: rezervările DEJA în lei (laLei); cod: apartament_id -> cod (nota); cursFix: moneda -> lei
export function venitPeZi(rows: RandVenit[], cod: Record<string, string>, cfg: ConfigPrag, zi: string, cursFix: Record<string, number> = { RON: 1 }) {
  const ale = new Set(cfg.apartamente.map(x => x.toUpperCase()))
  const pe: Record<string, number> = {}
  for (const r of rows) {
    const c = String(cod[r.apartament_id || ''] || '').trim().toUpperCase()
    if (!c || !ale.has(c) || r.status_rezervare === 'anulata' || r.camera_semnalata === 'NEALOCAT') continue
    const deZi = r.data_checkin === r.data_checkout
    if (!(deZi ? r.data_checkin === zi : r.data_checkin <= zi && zi < r.data_checkout)) continue
    const tot = Number(r.valoare_bruta) || Number(r.suma_incasata) || 0
    if (!(tot > 0)) continue
    pe[c] = (pe[c] || 0) + tot / Math.max(1, zileIntre(r.data_checkin, r.data_checkout))
  }
  // venit fix (oaspete pe termen lung, fără rezervare): suma lunii ÷ zilele lunii; nu se adună peste o rezervare a aceleiași zile
  for (const f of cfg.fixe) {
    const c = String(f.apt).trim().toUpperCase()
    if (!ale.has(c) || zi < f.de_la || zi > f.pana_la || pe[c]) continue
    const curs = String(f.moneda || 'RON').toUpperCase() === 'RON' ? 1 : cursFix[String(f.moneda).toUpperCase()] || 0
    if (curs > 0) pe[c] = Number(f.suma) * curs / zileInLuna(zi)
  }
  const lista = Object.entries(pe).map(([c, s]) => ({ cod: c, suma: r2(s) })).sort((a, b) => b.suma - a.suma)
  const total = r2(lista.reduce((t, x) => t + x.suma, 0))
  return { total, lista, peste: r2(total - cfg.tinta), procent: cfg.tinta > 0 ? total / cfg.tinta : 0 }
}

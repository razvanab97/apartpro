// Ordinea curățeniilor pe zi (Update 395, cerut direct: „la apartamentele care sunt la curățenie să le putem trece în ordinea
// în care trebuie curățate — să bifăm important / urgent, să urce în clasament, și să scrie «apartamentele trebuie făcute în
// ordinea aceasta: 1, 2, 3…»”). Salvat în setari (cheie curatenie_ordine_<zi>, fără migrare), citit și de Staff.
// Ordinea: 🔥 Urgent → ⭐ Important → restul; în fiecare grup ordinea mutată manual (↑ / ↓), apoi cea automată: check-in
// azi cu oră devreme (cea mai devreme prima) → check-in azi → fără check-in; check-out târziu la coadă. Pur (testat).
export type Prio = 'urgent' | 'important'
export type StareOrdine = { prio: Record<string, Prio>; ordine: string[] }
export type ElemOrdine = { id: string; nota?: string | null; areCheckin?: boolean; ciDevreme?: string | null; coTarziu?: string | null }

export const cheieOrdine = (zi: string) => `curatenie_ordine_${zi}`
export const GOALA: StareOrdine = { prio: {}, ordine: [] }
const HH = /^([01]\d|2[0-3]):[0-5]\d$/

export function parseOrdine(v?: string | null): StareOrdine {
  if (!v) return { prio: {}, ordine: [] }
  try {
    const o = JSON.parse(v)
    const prio: Record<string, Prio> = {}
    for (const [k, p] of Object.entries(o?.prio || {})) if (p === 'urgent' || p === 'important') prio[k] = p
    return { prio, ordine: Array.isArray(o?.ordine) ? o.ordine.filter((x: unknown) => typeof x === 'string') : [] }
  } catch { return { prio: {}, ordine: [] } }
}

const rangPrio = (p?: Prio) => p === 'urgent' ? 0 : p === 'important' ? 1 : 2
const rangAuto = (e: ElemOrdine) => {
  const ci = String(e.ciDevreme || '').slice(0, 5), co = String(e.coTarziu || '').slice(0, 5)
  return [e.areCheckin && HH.test(ci) ? 0 : e.areCheckin ? 1 : 2, HH.test(ci) ? ci : '99:99', HH.test(co) ? 1 : 0] as const
}

export function sorteaza<T extends ElemOrdine>(lista: T[], s: StareOrdine): T[] {
  const poz = new Map(s.ordine.map((id, i) => [id, i]))
  return [...lista].sort((a, b) => {
    const d = rangPrio(s.prio[a.id]) - rangPrio(s.prio[b.id]); if (d) return d
    const pa = poz.get(a.id), pb = poz.get(b.id)
    if (pa !== undefined && pb !== undefined) return pa - pb
    if (pa !== undefined) return -1
    if (pb !== undefined) return 1
    const ra = rangAuto(a), rb = rangAuto(b)
    return ra[0] - rb[0] || ra[2] - rb[2] || ra[1].localeCompare(rb[1]) || String(a.nota || '').localeCompare(String(b.nota || ''))
  })
}

// ↑ / ↓: schimbă locul cu vecinul din ACELAȘI grup (urgent / important / normal); întoarce noua ordine completă
export function muta(sortata: ElemOrdine[], id: string, dir: -1 | 1, s: StareOrdine): StareOrdine {
  const ids = sortata.map(x => x.id), i = ids.indexOf(id), j = i + dir
  if (i < 0 || j < 0 || j >= ids.length || rangPrio(s.prio[ids[i]]) !== rangPrio(s.prio[ids[j]])) return s
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  return { ...s, ordine: ids }
}

// 🔥 / ⭐: apăsat din nou = scos. Ordinea manuală se păstrează (apartamentul urcă în grupul lui)
export function comutaPrio(s: StareOrdine, id: string, p: Prio): StareOrdine {
  const prio = { ...s.prio }
  if (prio[id] === p) delete prio[id]; else prio[id] = p
  return { ...s, prio }
}

export const areModificari = (s: StareOrdine) => Object.keys(s.prio).length > 0 || s.ordine.length > 0
export const eticheta = (e: ElemOrdine) => String(e.nota || '').trim() || '?'
export const semn = (p?: Prio) => p === 'urgent' ? ' 🔥' : p === 'important' ? ' ⭐' : ''
// „Apartamentele trebuie făcute în ordinea aceasta: 1. C64 🔥, 2. VM07 ⭐, 3. N32”
export function textOrdine(sortata: ElemOrdine[], s: StareOrdine): string {
  if (!sortata.length) return ''
  return 'Apartamentele trebuie făcute în ordinea aceasta: ' + sortata.map((e, i) => `${i + 1}. ${eticheta(e)}${semn(s.prio[e.id])}`).join(', ')
}

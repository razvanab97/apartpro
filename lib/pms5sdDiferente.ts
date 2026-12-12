// 5starDesk PMS Connect - trimiterea DOAR a diferențelor (optimizare CPU, cerut direct: „o schimbare la o rezervare nu trebuie
// să recalculeze și să trimită toate apartamentele pentru 365 de zile; la mutare, și apartamentul vechi și cel nou”).
// După fiecare trimitere acceptată de 5starDesk păstrăm un „instantaneu” mic (setari „pms5sd_ultim_trimis”): disponibilitatea
// pe zile ca șir 0/1 per apartament și o amprentă (hash) a prețurilor / minimului de nopți per apartament. La următoarea
// schimbare se trimit doar apartamentele și perioada (prima → ultima zi schimbată) care diferă de ce are deja 5starDesk.
// Așa sunt prinse singure: mutarea (ambele apartamente diferă), anularea, NEALOCAT, blocările, scurtarea / prelungirea,
// schimbările făcute de server sau de alt dispozitiv, și cele apărute în timpul unei trimiteri (diferă la rularea următoare).
// Noaptea (cron) și „Trimite tot” rămân COMPLETE (ignoră instantaneul și îl rescriu) - reconcilierea zilnică.
// Pur (fără bază / rețea), testat în scratchpad.

export const CHEIE_INSTANTANEU = 'pms5sd_ultim_trimis'
type Disp = Record<string, Record<string, { AvailableRooms: number }>>
type Rates = { RoomTypeId: string; RatePlanId: string; Entry: { Date: string; Rate: string }[] }[]
type Reguli = Record<string, Record<string, Record<string, { MinStay: number }>>>
export type Instantaneu = { v: 1; disp: Record<string, { de: string; s: string }>; pr: Record<string, string>; mn: Record<string, string>; la?: string }

export const instantaneuGol = (): Instantaneu => ({ v: 1, disp: {}, pr: {}, mn: {} })
export function citesteInstantaneu(v: string | null | undefined): Instantaneu {
  try {
    const o = JSON.parse(v || 'null')
    if (!o || o.v !== 1 || typeof o.disp !== 'object' || typeof o.pr !== 'object' || typeof o.mn !== 'object') return instantaneuGol()
    return { v: 1, disp: o.disp || {}, pr: o.pr || {}, mn: o.mn || {}, la: o.la }
  } catch { return instantaneuGol() }
}

const zileIntre = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5)

// amprentă FNV-1a pe 32 de biți (doar pentru „s-a schimbat ceva?”, nu securitate)
export function amprenta(x: unknown): string {
  const s = JSON.stringify(x)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0') + s.length.toString(36)
}

// disponibilitatea unui apartament ca șir 0/1 de la prima zi (zilele sunt consecutive, cum le produce allocation())
export function dispSir(m: Record<string, { AvailableRooms: number }>): { de: string; s: string } {
  const zile = Object.keys(m).sort()
  return { de: zile[0] || '', s: zile.map(z => (m[z].AvailableRooms > 0 ? '1' : '0')).join('') }
}

// ce trebuie trimis din disponibilitate: per apartament, intervalul continuu dintre prima și ultima zi diferită
// (zilele din mijloc nemodificate se retrimit - inofensiv, iar cererea rămâne simplă). Apartamentul fără instantaneu -> tot.
export function dispDeTrimis(disp: Disp, inst: Instantaneu): { alloc: Disp; perioade: { apt: string; de: string; pana: string; zile: number }[] } {
  const alloc: Disp = {}, perioade: { apt: string; de: string; pana: string; zile: number }[] = []
  for (const [apt, m] of Object.entries(disp)) {
    const zile = Object.keys(m).sort(), vechi = inst.disp[apt]
    let p = -1, u = -1
    for (let i = 0; i < zile.length; i++) {
      const k = vechi ? zileIntre(vechi.de, zile[i]) : -1
      const anterior = vechi && k >= 0 && k < vechi.s.length ? vechi.s[k] : undefined
      if (anterior !== (m[zile[i]].AvailableRooms > 0 ? '1' : '0')) { if (p < 0) p = i; u = i }
    }
    if (p < 0) continue
    alloc[apt] = Object.fromEntries(zile.slice(p, u + 1).map(z => [z, m[z]]))
    perioade.push({ apt, de: zile[p], pana: zile[u], zile: u - p + 1 })
  }
  return { alloc, perioade }
}

// prețurile: apartamentele a căror listă (ambele tarife, STD + ABN) s-a schimbat față de ultima trimitere acceptată
export function amprentePreturi(pr: Rates): Record<string, string> {
  const pe: Record<string, Rates> = {}
  for (const p of pr) (pe[p.RoomTypeId] ||= []).push(p)
  return Object.fromEntries(Object.entries(pe).map(([apt, l]) => [apt, amprenta([...l].sort((a, b) => a.RatePlanId.localeCompare(b.RatePlanId)).map(p => [p.RatePlanId, p.Entry]))]))
}
export function preturiDeTrimis(pr: Rates, inst: Instantaneu): { pr: Rates; apts: string[] } {
  const a = amprentePreturi(pr), apts = Object.keys(a).filter(apt => inst.pr[apt] !== a[apt])
  return { pr: pr.filter(p => apts.includes(p.RoomTypeId)), apts }
}

// minimul de nopți: la fel, pe apartament (aceeași hartă pe ambele tarife)
export const amprenteMinim = (r: Reguli): Record<string, string> => Object.fromEntries(Object.entries(r).map(([apt, q]) => [apt, amprenta(q)]))
export function minimDeTrimis(r: Reguli, inst: Instantaneu): { reguli: Reguli; apts: string[] } {
  const a = amprenteMinim(r), apts = Object.keys(a).filter(apt => inst.mn[apt] !== a[apt])
  return { reguli: Object.fromEntries(apts.map(apt => [apt, r[apt]])), apts }
}

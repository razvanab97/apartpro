// Termenul avansului cu oră + reamintire cu o oră înainte (Update 390, cerut direct: „termen până mâine — să putem pune și ora
// și asistentul AI să ne dea reminder cu o oră înainte”). Ora în rezervari.avans_termen_ora (HH:MM, migrarea dată în chat).
// Pur (testat): ce avansuri trebuie amintite acum și textul lor.
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const TZ = 'Europe/Bucharest'
export const ACUM_RO = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]))
  return { zi: `${p.year}-${p.month}-${p.day}`, ora: `${p.hour}:${p.minute}` }
}
const minute = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5)
const plusZi = (zi: string, n: number) => { const d = new Date(zi + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

// „termen mâine, 18:00” / „termen azi, 18:00” / „termen depășit (12.12, 18:00)”
export function textTermen(termen: string, ora: string | null | undefined, azi: string, acumOra?: string): { text: string; stare: 'depasit' | 'azi' | 'maine' | 'viitor' } {
  const o = ora && HHMM.test(ora) ? ora : ''
  const zz = `${termen.slice(8, 10)}.${termen.slice(5, 7)}`
  const trecut = termen < azi || (termen === azi && !!o && !!acumOra && minute(acumOra) > minute(o))
  if (trecut) return { text: `termen depășit (${zz}${o ? `, ${o}` : ''})`, stare: 'depasit' }
  if (termen === azi) return { text: `termen azi${o ? `, ${o}` : ''}`, stare: 'azi' }
  if (termen === plusZi(azi, 1)) return { text: `termen mâine${o ? `, ${o}` : ''}`, stare: 'maine' }
  return { text: `până la ${zz}${o ? `, ${o}` : ''}`, stare: 'viitor' }
}

export type RezAvans = { id: string; nume_client?: string | null; avans?: number | null; avans_cerut?: number | null; avans_termen?: string | null; avans_termen_ora?: string | null
  status_plata?: string | null; status_rezervare?: string | null; moneda?: string | null; data_checkin?: string; apartament?: { nume?: string | null; nota?: string | null } | null }
export const cheieAvans = (r: RezAvans) => `${r.id}|${r.avans_termen}|${r.avans_termen_ora}`
// de amintit ACUM: termen azi cu oră, mai e de primit, suntem cu cel mult 60 min înainte (dar nu după termen) și n-a fost trimisă
export function deAmintit(rows: RezAvans[], acum: { zi: string; ora: string }, trimise: Set<string>): RezAvans[] {
  return rows.filter(r => r.status_rezervare !== 'anulata' && r.status_plata !== 'achitat' && r.avans_termen === acum.zi && !!r.avans_termen_ora && HHMM.test(r.avans_termen_ora)
    && (Number(r.avans_cerut) || 0) - (Number(r.avans) || 0) > 0.009
    && minute(r.avans_termen_ora) - minute(acum.ora) <= 60 && minute(r.avans_termen_ora) - minute(acum.ora) >= 0 && !trimise.has(cheieAvans(r)))
}
export function textAmintire(r: RezAvans, acumOra: string): string {
  const lipsa = Math.round(((Number(r.avans_cerut) || 0) - (Number(r.avans) || 0)) * 100) / 100
  const peste = minute(String(r.avans_termen_ora)) - minute(acumOra)
  const apt = r.apartament?.nota || r.apartament?.nume || ''
  return `Avans de primit${apt ? ` · ${apt}` : ''} · ${r.nume_client || 'client'} — ${lipsa.toLocaleString('ro-RO')} ${r.moneda && r.moneda !== 'RON' ? r.moneda : 'lei'}, termen azi la ${r.avans_termen_ora}${peste > 0 ? ` (peste ${peste >= 55 ? 'o oră' : `${peste} min`})` : ' (acum)'}`
}

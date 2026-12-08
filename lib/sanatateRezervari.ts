// „Sănătatea rezervărilor” (cerut direct, după verificarea din 02.12 în care dublurile / rezervarea scoasă din calendar
// au fost găsite de mână): verificări pure, fără scrieri, pe rezervările curente și viitoare - folosite de panoul de pe
// Dashboard și (de încasat azi) de reamintirea de la 16:00 (/api/cron-incasari), ca să fie exact aceeași regulă.

export type RandSanatate = {
  id: string; apartament_id?: string | null; data_checkin: string; data_checkout: string; status_rezervare?: string | null
  valoare_bruta?: number | null; suma_incasata?: number | null; avans?: number | null; moneda?: string | null; canal?: string | null
  status_plata?: string | null; camera_semnalata?: string | null; observatii?: string | null; nume_client?: string | null
  apartament?: { nota?: string | null; nume?: string | null } | null
  avans_cerut?: number | null; avans_termen?: string | null; avans_data?: string | null; culoare?: string | null
}
const r2 = (n: number) => Math.round(n * 100) / 100

// restul de încasat = total (valoarea brută, altfel încasatul) - avansul primit
export const restDupaAvans = (r: RandSanatate) => r2((Number(r.valoare_bruta) || Number(r.suma_incasata) || 0) - (Number(r.avans) || 0))

// sosesc azi sau sunt deja cazați, plata neîncasată (≠ achitat; Airbnb încasează singur), rest > 0
// (cerut direct: „rezervările din ziua respectivă pentru care avem doar avans încasat și trebuie să încasăm restul sumei”)
export function deIncasatAzi<T extends RandSanatate>(rows: T[], azi: string) {
  return rows.filter(r => r.status_rezervare !== 'anulata' && r.data_checkin <= azi && r.data_checkout > azi && r.status_plata !== 'achitat' && r.canal !== 'airbnb' && r.camera_semnalata !== 'NEALOCAT')
    .map(r => ({ r, rest: restDupaAvans(r), avans: Number(r.avans) || 0, sosesteAzi: r.data_checkin === azi }))
    .filter(x => x.rest > 0)
    .sort((a, b) => Number(b.sosesteAzi) - Number(a.sosesteAzi) || String(a.r.apartament?.nota || '').localeCompare(String(b.r.apartament?.nota || '')))
}

export type Problema =
  | { tip: 'suprapunere'; cheie: string; a: RandSanatate; b: RandSanatate; dublura: boolean }
  | { tip: 'fara_apartament'; cheie: string; r: RandSanatate; dinPms: boolean }
  | { tip: 'fara_suma'; cheie: string; r: RandSanatate }
  | { tip: 'date_gresite'; cheie: string; r: RandSanatate }

// problemele rezervărilor curente / viitoare (check-out azi sau mai târziu), fără cele ignorate (cheile din `ignorate`)
export function problemeRezervari(rows: RandSanatate[], azi: string, ignorate: string[] = []): Problema[] {
  const ign = new Set(ignorate), out: Problema[] = []
  const act = rows.filter(r => r.status_rezervare !== 'anulata' && (r.data_checkout >= azi || r.data_checkin >= azi))
  const add = (p: Problema) => { if (!ign.has(p.cheie)) out.push(p) }
  for (const r of act) {
    if (r.data_checkout < r.data_checkin) add({ tip: 'date_gresite', cheie: `date|${r.id}`, r })
    if (!r.apartament_id) add({ tip: 'fara_apartament', cheie: `apt|${r.id}`, r, dinPms: String(r.observatii || '').includes('PMS 5SD') })
    if (!(Number(r.valoare_bruta) > 0) && !(Number(r.suma_incasata) > 0)) add({ tip: 'fara_suma', cheie: `suma|${r.id}`, r })
  }
  // suprapuneri: același apartament, nopți comune (rezervarea de zi, check-in = check-out, nu ocupă noaptea); „nealocat” nu ocupă
  const pe: Record<string, RandSanatate[]> = {}
  for (const r of act) if (r.apartament_id && r.camera_semnalata !== 'NEALOCAT' && r.data_checkout >= r.data_checkin) (pe[r.apartament_id] ||= []).push(r)
  for (const l of Object.values(pe)) {
    l.sort((x, y) => x.data_checkin.localeCompare(y.data_checkin))
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length && l[j].data_checkin < l[i].data_checkout; j++) {
      const [a, b] = [l[i], l[j]]
      if (!(a.data_checkin < b.data_checkout && b.data_checkin < a.data_checkout)) continue
      const dublura = a.data_checkin === b.data_checkin && a.data_checkout === b.data_checkout && String(a.nume_client || '').trim().toLowerCase() === String(b.nume_client || '').trim().toLowerCase()
      add({ tip: 'suprapunere', cheie: `supr|${[a.id, b.id].sort().join('|')}`, a, b, dublura })
    }
  }
  const ord = { date_gresite: 0, suprapunere: 1, fara_apartament: 2, fara_suma: 3 }
  return out.sort((x, y) => ord[x.tip] - ord[y.tip])
}

const plusZile = (z: string, n: number) => { const d = new Date(z + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

// avansurile de primit cu termenul trecut, azi sau mâine (cerut direct: „dacă avem de încasat avans până mâine, să apară
// acolo să fie confirmată sau infirmată plata”); lipsa = avansul cerut - ce s-a primit deja. Rezervările care sosesc / sunt
// cazate deja apar la „De încasat azi” (cu avansul arătat acolo), nu și aici.
export function avansuriDeIncasat<T extends RandSanatate>(rows: T[], azi: string) {
  const maine = plusZile(azi, 1)
  return rows.filter(r => r.status_rezervare !== 'anulata' && r.status_plata !== 'achitat' && r.camera_semnalata !== 'NEALOCAT' && r.data_checkout >= azi
      && !!r.avans_termen && r.avans_termen <= maine && !(r.data_checkin <= azi && r.data_checkout > azi))
    .map(r => ({ r, lipsa: r2((Number(r.avans_cerut) || 0) - (Number(r.avans) || 0)), termen: r.avans_termen as string,
      stare: (r.avans_termen! < azi ? 'depasit' : r.avans_termen === azi ? 'azi' : 'maine') as 'depasit' | 'azi' | 'maine' }))
    .filter(x => x.lipsa > 0)
    .sort((a, b) => a.termen.localeCompare(b.termen))
}

// o plată primită (întreagă sau parțială, cerut direct: „să putem seta plata parțială și să rămână de plată restul sumei după
// ce se scade ce s-a plătit”): se adună la avansul încasat; dacă acoperă totalul -> Achitat (galbenul „De plată” pus de mână
// redevine normal), altfel statusul e „Avans”. v = rândul din bază (citit chiar înainte).
export function patchPlata(v: RandSanatate, suma: number, azi: string): Record<string, any> {
  const total = Number(v.valoare_bruta) || Number(v.suma_incasata) || 0
  const avans = r2((Number(v.avans) || 0) + Math.max(0, suma))
  if (total > 0 && avans >= total - 0.005) {
    const p: Record<string, any> = { status_plata: 'achitat' }
    if (!(Number(v.suma_incasata) > 0) && Number(v.valoare_bruta) > 0) p.suma_incasata = Number(v.valoare_bruta)
    if (v.culoare === 'galben') p.culoare = null
    return p
  }
  return { avans, avans_data: azi, status_plata: 'avans' }
}

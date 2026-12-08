// Culoarea pusa de mana pe rezervarile private (cerut direct: „la cele private: roșu - rezervarea e mutată de la o
// locație la alta și să fim atenți; galben - clientul are de plătit, ori avans, ori toată suma”).
// Coloana rezervari.culoare (null = culoarea canalului). Si pe Airbnb / Booking (cerut direct: „să putem schimba culoarea și
// pentru rezervările Booking și Airbnb, în aceeași logică, doar să acopere jumătate din card, să știm că e de la Booking sau
// Airbnb în continuare”): acolo culoarea acoperă jumătatea din dreapta a barei, stânga rămâne culoarea platformei.
export type CuloareRez = 'rosu' | 'galben'

export const CULORI_REZ: Record<CuloareRez, { bg: string; text: string; sub: string; icon: string; scurt: string; sens: string }> = {
  rosu:   { bg: '#B91C1C', text: '#FFFFFF', sub: 'rgba(255,255,255,0.72)', icon: '⇄', scurt: 'Mutată', sens: 'Mutată de la altă locație - atenție' },
  galben: { bg: '#FACC15', text: '#1C1917', sub: 'rgba(28,25,23,0.7)', icon: '€', scurt: 'De plată', sens: 'Clientul are de plătit (avans sau toată suma)' },
}

export const CULOARE_OPTIUNI: Record<string, string> = { '': 'Normală', rosu: '🔴 Mutată', galben: '🟡 De plată' }

export function ePrivata(canal?: string | null) { return !['airbnb', 'booking'].includes(String(canal || '').toLowerCase()) }

// culoarea efectiva a rezervarii (null = cea a canalului)
export function culoareRez(r: { canal?: string | null; culoare?: string | null } | null | undefined): CuloareRez | null {
  if (!r) return null
  return r.culoare === 'rosu' || r.culoare === 'galben' ? r.culoare : null
}

// Galbenul „De plată” automat (cerut direct: „dacă e de plată pentru o rezervare, să se coloreze automat în galben; dacă nu
// s-a plătit avans, galbenul actual; dacă s-a plătit avans, în funcție de cât s-a plătit, mai spre verde”). Doar rezervările
// private (Airbnb / Booking încasează platforma), neanulate, cu sumă, neachitate, încă nefinalizate (check-out azi sau după).
// Culoarea pusă de mână are întâietate (roșu „Mutată”, galben „De plată”). platit = avansul primit / total (0..1).
export type RandPlata = { canal?: string | null; culoare?: string | null; status_rezervare?: string | null; status_plata?: string | null
  valoare_bruta?: number | null; suma_incasata?: number | null; avans?: number | null; data_checkout?: string | null; camera_semnalata?: string | null; moneda?: string | null }
export function dePlataAuto(r: RandPlata | null | undefined, azi: string): { platit: number; total: number; avans: number; rest: number } | null {
  if (!r || culoareRez(r) || !ePrivata(r.canal) || r.status_rezervare === 'anulata' || r.status_plata === 'achitat' || r.camera_semnalata === 'NEALOCAT') return null
  if (r.data_checkout && r.data_checkout < azi) return null
  const total = Number(r.valoare_bruta) || Number(r.suma_incasata) || 0
  if (!(total > 0)) return null
  // avansul primit; rezervările mai vechi au doar statusul „Avans” cu suma plătită în „încasat” (sub total) - ca la confirmare
  const vb = Number(r.valoare_bruta) || 0, si = Number(r.suma_incasata) || 0
  const avans = Math.max(0, Number(r.avans) || (r.status_plata === 'avans' && vb > 0 && si > 0 && si < vb ? si : 0))
  if (avans >= total) return null
  return { platit: Math.min(1, avans / total), total, avans, rest: Math.round((total - avans) * 100) / 100 }
}
const GALBEN = [250, 204, 21], VERDE = [34, 197, 94]
// galben (nimic plătit) -> verde (aproape tot plătit); textul rămâne închis la culoare (ambele capete sunt deschise)
export function culoareDePlata(platit: number): string {
  const p = Math.max(0, Math.min(1, platit)), c = GALBEN.map((g, i) => Math.round(g + (VERDE[i] - g) * p))
  return `#${c.map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`
}
// culoarea afișată: cea pusă de mână, altfel galbenul automat „de plată”, altfel null (culoarea canalului)
export function culoareAfisata(r: RandPlata | null | undefined, azi: string): { bg: string; text: string; sub: string; icon: string; scurt: string; sens: string; auto?: boolean; cheie: string } | null {
  const c = culoareRez(r)
  if (c) return { ...CULORI_REZ[c], cheie: c }
  const d = dePlataAuto(r, azi)
  if (!d) return null
  const m = String(r?.moneda || 'RON').toUpperCase(), f = (n: number) => `${Math.round(n).toLocaleString('ro-RO')} ${m === 'RON' ? 'lei' : m}`
  // orice avans primit se vede (pornește de la o treime din drum), apoi proporțional cu cât s-a plătit
  return { bg: culoareDePlata(d.avans > 0 ? 0.3 + 0.7 * d.platit : 0), text: '#1C1917', sub: 'rgba(28,25,23,0.7)', icon: '€', scurt: 'De plată', auto: true, cheie: 'galben_auto',
    sens: d.avans > 0 ? `De plată: ${f(d.rest)} (avans ${f(d.avans)} din ${f(d.total)}, ${Math.round(d.platit * 100)}% plătit)` : `De plată: ${f(d.total)} — nimic plătit încă` }
}

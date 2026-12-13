import { cuComision } from '@/lib/rezervareEdit'

// „Confirmare pentru client” -> rezervarea (Update 385, cerut direct: „orice actualizare facem în zona de confirmare client
// de preț, număr oaspeți, nume, să se salveze și în toată rezervarea unde sunt acele informații”). Pur (testat): ce câmpuri
// ale rezervării se schimbă. Doar ce diferă; nimic la simpla deschidere a confirmării.
// - numele: câmpul de pe confirmare e salutul („Vă mulțumim, Andrei!”) - adesea doar prenumele; în rezervare trece DOAR un
//   nume complet (minim 2 cuvinte), ca prenumele singur să nu șteargă numele de familie
// - prețul: „Total sejur” = valoare_bruta (+ comisionul platformei recalculat, ca în fereastra rezervării); încasatul urmează
//   totalul doar dacă era egal cu totalul vechi sau gol (aceeași regulă ca în fereastra rezervării)
// - oaspeți: nr_persoane (minim 1)
export type DinConfirmare = { nume?: string; oaspeti?: string | number; total?: string | number }
const curat = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim()
const nr = (v: unknown) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : NaN }
export const numeComplet = (s: string) => curat(s).split(' ').filter(w => /\p{L}/u.test(w)).length >= 2

export function patchDinConfirmare(r: Record<string, unknown>, c: DinConfirmare): Record<string, unknown> {
  const p: Record<string, unknown> = {}
  if (c.nume !== undefined) {
    const n = curat(c.nume)
    if (numeComplet(n) && n.toLowerCase() !== curat(r.nume_client).toLowerCase()) p.nume_client = n
  }
  if (c.oaspeti !== undefined) {
    const o = Math.round(nr(c.oaspeti))
    if (o >= 1 && o <= 50 && o !== Number(r.nr_persoane)) p.nr_persoane = o
  }
  if (c.total !== undefined) {
    const t = Math.round(nr(c.total) * 100) / 100, vechi = Number(r.valoare_bruta) || 0, inc = Number(r.suma_incasata) || 0
    const totalVechi = vechi || inc
    if (t > 0 && t !== totalVechi) {
      p.valoare_bruta = t
      // comisionul se recalculează doar când rezervarea are procent (un comision scris de mână, fără procent, rămâne)
      const pct = Number(r.comision_platforma_procent) || 0
      if (pct > 0) { const cu = cuComision(r, t, pct); for (const k of ['comision_platforma_valoare', 'tva_comision_platforma']) if (cu[k] !== r[k]) p[k] = cu[k] }
      if (inc === 0 || inc === totalVechi) p.suma_incasata = t
    }
  }
  return p
}

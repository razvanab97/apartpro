import { supabase } from '@/lib/supabase'

// Update 342 (cerut direct: „dacă mutăm o rezervare de la o locație la alta să rămână salvat și să nu se mai mute singură
// înapoi”): sincronizarea 5starDesk muta rezervările active pe camera din 5starDesk, deci o mutare făcută de noi în apartpro
// (fereastra rezervării, calendar, asistent) era desfăcută la următoarea sincronizare (2.12: HD02 → C64 și NT9 → CG40, mutate
// înapoi la 10:34). Regula: dacă ULTIMA schimbare de apartament din istoric (rezervari_istoric, scris de trigger la orice
// modificare) e făcută de un om și a dus-o exact unde e acum, apartamentul ales de noi câștigă. Sincronizările nu contează ca
// mutare manuală; crearea rezervării nici ea (nu e o mutare). Când 5starDesk ajunge pe același apartament, totul e iar normal.

const SURSE_AUTOMATE = new Set(['sync5sd', 'pms5sd', 'server', 'sql'])
export type IntrareMutare = { la: string; tip?: string | null; sursa?: string | null; modificari?: Record<string, [any, any]> | null }

export function eMutataManual(istoric: IntrareMutare[], aptCurent: string): boolean {
  const ult = [...istoric].filter(x => x.modificari?.apartament_id && x.tip !== 'creata' && x.modificari.apartament_id[0])
    .sort((a, b) => (a.la < b.la ? 1 : -1))[0]
  return !!ult && !SURSE_AUTOMATE.has(String(ult.sursa || '')) && ult.modificari!.apartament_id[1] === aptCurent
}

// la eroare (istoricul indisponibil) -> false: comportamentul de dinainte, nu blocăm sincronizarea
export async function mutataManual(rezId: string, aptCurent: string): Promise<boolean> {
  const { data, error } = await supabase.from('rezervari_istoric').select('la,tip,sursa,modificari').eq('rezervare_id', rezId).order('la', { ascending: false }).limit(200)
  if (error || !data) return false
  return eMutataManual(data as IntrareMutare[], aptCurent)
}

// Update 372 (cerut direct: „de ce s-a prelungit automat, dacă noi deja manual am setat că e gata închisă rezervarea de ieri?
// actualizează să nu se mai întâmple”): o rezervare scurtată de noi (10.12, check-out 14 → 10 dec.) a fost readusă la 14 dec.
// de sincronizarea 5starDesk, pentru că în 5starDesk/Booking rezervarea a rămas cu datele inițiale. Aceeași regulă ca la mutare:
// dacă ULTIMA schimbare a unui câmp (check-in, check-out, sumă) din istoric e făcută de un om și a dus câmpul exact la valoarea
// de acum, valoarea noastră câștigă — sincronizarea nu o mai rescrie. Anularea venită din 5starDesk se aplică în continuare.
export const CAMPURI_PROTEJATE = ['data_checkin', 'data_checkout', 'suma_incasata', 'valoare_bruta'] as const
const egal = (a: unknown, b: unknown) => (a == null ? '' : String(a)) === (b == null ? '' : String(b)) || (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && a !== '' && b !== '' && a != null && b != null && Number(a) === Number(b))
export function campuriModificateManualDin(istoric: IntrareMutare[], curent: Record<string, unknown>): Set<string> {
  const out = new Set<string>()
  const ord = [...istoric].sort((a, b) => (a.la < b.la ? 1 : -1))
  for (const c of CAMPURI_PROTEJATE) {
    const ult = ord.find(x => x.tip !== 'creata' && x.modificari && Object.prototype.hasOwnProperty.call(x.modificari, c))
    if (ult && !SURSE_AUTOMATE.has(String(ult.sursa || '')) && egal(ult.modificari![c][1], curent[c])) out.add(c)
  }
  // prețul se judecă după suma încasată; valoarea brută doar o urmează (sincronizarea le scrie mereu împreună)
  if (out.has('suma_incasata')) out.add('valoare_bruta'); else out.delete('valoare_bruta')
  return out
}
// la eroare (istoricul indisponibil) -> nimic protejat: comportamentul de dinainte, nu blocăm sincronizarea
export async function campuriModificateManual(rezId: string, curent: Record<string, unknown>): Promise<Set<string>> {
  const { data, error } = await supabase.from('rezervari_istoric').select('la,tip,sursa,modificari').eq('rezervare_id', rezId).order('la', { ascending: false }).limit(200)
  if (error || !data) return new Set()
  return campuriModificateManualDin(data as IntrareMutare[], curent)
}

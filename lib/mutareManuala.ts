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

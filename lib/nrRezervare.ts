import { supabase } from '@/lib/supabase'

// Numărul rezervării interne „ABH-N” (cerut direct: „numărul rezervării să fie cel mai mare + 1”). Înainte era
// 100 + numărul total de rezervări, deci după o ștergere (ex. dublurile din 02.12) un număr se putea repeta.
// Acum: cel mai mare ABH-N găsit în observații (și în „GR-ABH-N” de la grupuri, și la cele anulate) + 1.
export const maxNrAbh = (texte: (string | null | undefined)[]) => {
  let max = 0
  for (const t of texte) for (const m of String(t || '').matchAll(/ABH-(\d{1,7})(?!\d)/g)) max = Math.max(max, Number(m[1]))
  return max
}

export async function urmatorulNrAbh(): Promise<number> {
  const texte: string[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('rezervari').select('observatii').ilike('observatii', '%ABH-%').range(from, from + 999)
    if (error) throw new Error(error.message)
    texte.push(...(data || []).map((r: any) => r.observatii))
    if ((data || []).length < 1000) break
  }
  const max = maxNrAbh(texte)
  if (max > 0) return max + 1
  // nicio rezervare ABH încă: ca înainte (100 + câte rezervări sunt)
  const { count } = await supabase.from('rezervari').select('*', { count: 'exact', head: true })
  return 100 + (count || 0)
}

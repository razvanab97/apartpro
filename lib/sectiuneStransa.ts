'use client'
import { useState } from 'react'

// Secțiuni care se strâng / extind la clic pe titlu (cerut direct: „să putem strânge și extinde secțiunea De facturat și
// Facturi Airbnb gata de emis”). Alegerea se ține minte în browser, ca să nu se redeschidă la fiecare reîncărcare.
export function useSectiuneDeschisa(cheie: string, implicit = true): [boolean, () => void] {
  const k = `apartpro_sectiune_${cheie}`
  const [d, setD] = useState<boolean>(() => {
    try { const v = typeof window !== 'undefined' ? localStorage.getItem(k) : null; return v === null ? implicit : v === '1' } catch { return implicit }
  })
  const comuta = () => setD(x => { const n = !x; try { localStorage.setItem(k, n ? '1' : '0') } catch {} ; return n })
  return [d, comuta]
}

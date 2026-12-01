'use client'
import { useEffect } from 'react'
import { CHEI_BLOCARE } from '@/lib/mentenanta'
import { CHEIE_TARIFE } from '@/lib/tarife'

// 5starDesk PMS Connect - trimiterea AUTOMATĂ spre 5starDesk după o schimbare făcută în apartpro (Update 327): orice scriere
// în rezervări / blocări / mentenanțe -> disponibilitatea; în Setare prețuri sau Apartamente -> și prețurile + minimul de nopți.
// Ascultă evenimentul „observator:scriere” (lib/supabase) și trimite o singură dată după 8 s de liniște, la /api/pms-5stardesk/sync
// (acolo se verifică modul REAL, tokenul și se calculează totul din bază). În modul TEST serverul nu trimite nimic.
export default function Pms5sdAuto() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null, preturi = false, sursa = new Set<string>()
    const trimite = async () => {
      t = null
      const corp = { ce: { disp: true, preturi, restrictii: preturi }, sursa: [...sursa].join(', ') }
      preturi = false; sursa = new Set()
      try {
        const r = await fetch('/api/pms-5stardesk/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corp) }).then(x => x.json())
        // rezultatul, pentru cine vrea să-l arate (Calendar → Prețuri, Update 328)
        window.dispatchEvent(new CustomEvent('pms5sd:rezultat', { detail: r }))
        // altă trimitere în curs -> mai încercăm o dată peste 30 s, ca schimbarea să nu se piardă
        if (r?.sarit === 'altă trimitere e în curs') { preturi = preturi || corp.ce.preturi; corp.sursa.split(', ').forEach(s => s && sursa.add(s)); if (!t) t = setTimeout(trimite, 30000) }
      } catch {}
    }
    const onScriere = (e: Event) => {
      const d = (e as CustomEvent).detail || {}
      if (!d.ok) return
      const disp = d.tabel === 'rezervari' || (d.tabel === 'setari' && CHEI_BLOCARE.includes(d.cheie))
      const pr = d.tabel === 'apartamente' || (d.tabel === 'setari' && d.cheie === CHEIE_TARIFE)
      if (!disp && !pr) return
      if (pr) preturi = true
      sursa.add(d.tabel === 'setari' ? d.cheie : d.tabel)
      if (t) clearTimeout(t)
      t = setTimeout(trimite, 8000)
    }
    window.addEventListener('observator:scriere', onScriere)
    return () => { window.removeEventListener('observator:scriere', onScriere); if (t) clearTimeout(t) }
  }, [])
  return null
}

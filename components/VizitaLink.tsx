'use client'
import { useEffect } from 'react'
import type { EtapaVizita, TipVizita } from '@/lib/fisaVizite'

// Pe linkul de check-in (/c/<rezervare>): notează o deschidere (Update 376, lib/fisaVizite). O dată la încărcarea paginii,
// cu ce vede oaspetele (fișa / fișa scurtă / datele de acces) și cum a ajuns (deschidere, reîncărcare, înapoi, după
// trimiterea fișei). Nu afișează nimic; o eroare nu deranjează oaspetele.
export default function VizitaLink({ token, etapa }: { token: string; etapa: EtapaVizita }) {
  useEffect(() => {
    let tip: TipVizita = 'deschidere'
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      if (nav?.type === 'reload') tip = 'reincarcare'
      else if (nav?.type === 'back_forward') tip = 'revenire'
      // FisaCazareForm pune semnul chiar înainte de a reîncărca pagina după trimiterea fișei
      if (sessionStorage.getItem('fisa_trimisa_' + token)) { tip = 'dupa_fisa'; sessionStorage.removeItem('fisa_trimisa_' + token) }
    } catch { /* */ }
    fetch(`/api/fisa/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vizita: { etapa, tip } }), keepalive: true }).catch(() => {})
  }, [token, etapa])
  return null
}

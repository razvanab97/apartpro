'use client'
import { useEffect, useRef, useState } from 'react'
import { ceCopiatDinAcces, type CeCopiat } from '@/lib/fisaVizite'
import GhidView from '@/components/GhidView'
import type { Ghid } from '@/lib/ghid'

// Partea interactiva a paginii publice; datele vin deja completate de pe server (fara ecran „Se încarcă ghidul”).
// rezToken (Update 379): doar pe linkul rezervării - copierea Wi-Fi-ului / parolei / codului se notează în istoricul ei
export default function GhidPublicClient({ g, aptId, rezToken }: { g: Ghid; aptId: string; rezToken?: string }) {
  // aceeași dată copiată de mai multe ori într-un minut = o singură notare
  const ultima = useRef<Partial<Record<CeCopiat, number>>>({})
  const laCopiere = (a: Ghid['acces'][number]) => {
    const ce = ceCopiatDinAcces(a), t = Date.now()
    if (!rezToken || !ce || t - (ultima.current[ce] || 0) < 60_000) return
    ultima.current[ce] = t
    fetch(`/api/fisa/${rezToken}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ copiere: { ce } }), keepalive: true }).catch(() => {})
  }
  // butonul „Editează” apare doar pe dispozitivele de pe care s-a folosit aplicatia ca admin (vezi Layout) - nu la oaspeti
  const [admin, setAdmin] = useState(false)
  useEffect(() => { try { setAdmin(localStorage.getItem('apartpro_admin') === '1') } catch {} }, [])
  // aplicatia blocheaza derularea documentului (html, body overflow hidden) -> ghidul are zona lui de derulare
  return (
    <div style={{ position: 'fixed', inset: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch', background: '#120d0a' }}>
      <GhidView g={g} laCopiere={rezToken ? laCopiere : undefined} />
      {admin && (
        <a href={`/ghiduri/${aptId}`} style={{ position: 'fixed', left: 16, bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))', zIndex: 30, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 16px', borderRadius: 50, background: '#ff6600', color: '#fff', fontFamily: 'system-ui,sans-serif', fontWeight: 700, fontSize: 14, textDecoration: 'none', boxShadow: '0 8px 24px rgba(0,0,0,.45)' }}>✏️ Editează ghidul</a>
      )}
    </div>
  )
}

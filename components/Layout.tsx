'use client'
import Link from 'next/link'
import Image from 'next/image'
import Chatbot from '@/components/Chatbot'
import UpdatesWidget from '@/components/UpdatesWidget'
import ComutatorTema from '@/components/ComutatorTema'
import Agent from '@/components/Agent'
import Observator from '@/components/Observator'
import Pms5sdAuto from '@/components/Pms5sdAuto'
import AlertaNealocate from '@/components/AlertaNealocate'
import { eGazdaGhid } from '@/lib/gazdeGhid'
import NotificationBell from '@/components/NotificationBell'
import PriceCalc from '@/components/PriceCalc'
import ScanCopyPopup from '@/components/ScanCopyPopup'
import { usePathname } from 'next/navigation'
import { ReactNode, useState, useEffect } from 'react'
import {
  LayoutDashboard, Building2, Users, CalendarCheck, Inbox,
  Receipt, FileText, Settings, CheckSquare, TrendingUp,
  Upload, RefreshCw, CalendarDays, Menu, X, ChevronRight
, Zap, Megaphone, MapPin, MessageSquareHeart, Tag } from 'lucide-react'

const navItems = [
  { href: '/',            icon: LayoutDashboard, label: 'Dashboard',      group: 'P', bottom: true },
  { href: '/rezervari',   icon: CalendarCheck,   label: 'Rezervări',      group: 'P', bottom: true },
  { href: '/inbox',       icon: Inbox,           label: 'Smart Booking',   group: 'P', bottom: false },
  { href: '/calendar',    icon: CalendarDays,    label: 'Calendar',       group: 'P', bottom: true },
  { href: '/taskuri',     icon: CheckSquare,     label: 'Task-uri',       group: 'O', bottom: true },
  { href: '/sabloane',    icon: FileText, label: 'Șabloane mesaje', group: 'O', bottom: true },
  { href: '/marketing',   icon: Megaphone,       label: 'Generator Marketing', group: 'O', bottom: false },
  { href: '/curatenie',   icon: Zap,         label: 'Curățenie',      group: 'O', bottom: true },
  { href: '/ghiduri',     icon: MapPin,      label: 'Ghiduri check-in', group: 'O', bottom: false },
  { href: '/sugestii-oaspeti', icon: MessageSquareHeart, label: 'Sugestii oaspeți', group: 'O', bottom: false },
  { href: '/apartamente', icon: Building2,       label: 'Apartamente',    group: 'P', bottom: false },
  { href: '/proprietari', icon: Users,           label: 'Proprietari',    group: 'P', bottom: false },
  { href: '/sync',        icon: RefreshCw,       label: 'Sync 5starDesk', group: 'P', bottom: false },
  { href: '/cheltuieli',  icon: Receipt,         label: 'Cheltuieli',     group: 'F', bottom: false },
  { href: '/facturi',      icon: Receipt,         label: 'Facturi',        group: 'F', bottom: false },
  { href: '/tarife',      icon: Tag,            label: 'Setare prețuri', group: 'F', bottom: false },
  { href: '/preturi',     icon: TrendingUp,     label: 'Prețuri live',   group: 'F', bottom: false },
  { href: '/statistici',  icon: TrendingUp,     label: 'Statistici',     group: 'F', bottom: false },
  { href: '/rapoarte',    icon: FileText,        label: 'Rapoarte',       group: 'F', bottom: false },
  { href: '/documente',        icon: FileText,        label: 'Documente',      group: 'F', bottom: false },
  { href: '/setari',      icon: Settings,        label: 'Setări',         group: 'S', bottom: false },
]

const groups = [
  { key: 'P', label: 'Principal' },
  { key: 'F', label: 'Financiar' },
  { key: 'O', label: 'Operațional' },
  { key: 'S', label: 'Sistem' },
]

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    // className: pe calculator lasă loc în dreapta pentru clopoțelul fix (top 16, right 16, 38 px) - butoanele din antet nu
    // mai intră sub el (Update 323, raportat direct: „PMS Connect (test)” tăiat de clopoțel); pe telefon clopoțelul e în bara de sus
    <div className="page-header" style={{
      padding: '12px 16px', borderBottom: '1px solid rgba(159,215,255,0.08)',
      background: 'rgba(11,18,32,0.6)', backdropFilter: 'blur(20px)',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      flexShrink: 0, flexWrap: 'wrap', gap: 8,
    }}>
      <div>
        <h1 style={{ fontSize: 16, fontWeight: 600, color: '#FFFFFF', margin: 0 }}>{title}</h1>
        {subtitle && <p style={{ fontSize: 11, color: 'rgba(159,215,255,0.45)', margin: '2px 0 0' }}>{subtitle}</p>}
      </div>
      {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>{actions}</div>}
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [reincarc, setReincarc] = useState(false)

  useEffect(() => {
    async function bgSync() {
      try {
        if (localStorage.getItem('sync_auto') !== '1' || location.pathname.startsWith('/ghid/') || location.pathname.startsWith('/o/') || location.pathname.startsWith('/c/') || eGazdaGhid(location.hostname)) return
        const last = parseInt(localStorage.getItem('sync_last') || '0')
        if (last && Date.now() - last < 1790000) return
        localStorage.setItem('sync_last', Date.now().toString())
        // o singură sincronizare la 30 min pentru TOATE dispozitivele (Update 375: fiecare telefon / laptop cu „automat”
        // pornit o făcea separat): revendicare atomică în setari - doar cine reușește sincronizează; o eroare de citire nu
        // oprește sincronizarea (rămâne cum era)
        const { supabase } = await import('@/lib/supabase')
        const K = 'sync_auto_ultim', acum = new Date().toISOString(), prag = new Date(Date.now() - 1790000).toISOString()
        await supabase.from('setari').upsert({ cheie: K, valoare: '' }, { onConflict: 'cheie', ignoreDuplicates: true })
        const rev = await supabase.from('setari').update({ valoare: acum }).eq('cheie', K).or(`valoare.is.null,valoare.eq."",valoare.lt."${prag}"`).select('cheie')
        if (!rev.error && !(rev.data || []).length) return
        const { syncFivestar } = await import('@/lib/syncFivestar')
        const d = new Date()
        const from = new Date(d.getFullYear(), d.getMonth()-1, 1).toISOString().split('T')[0]
        const to = new Date(d.getFullYear(), d.getMonth()+4, 0).toISOString().split('T')[0]
        await syncFivestar(from, to)
      } catch {}
    }
    // delay 10s la pornire — lasă dashboard-ul să se încarce primul
    const init = setTimeout(bgSync, 10000)
    const id = setInterval(bgSync, 60000)
    // Update 390: reamintirile cu oră (avans cu termen la o oră -> cu o oră înainte; „amintește-mi mâine la 17:00”): cât
    // aplicația e deschisă pe un dispozitiv, la 4 minute; ruta trimite doar ce e scadent, o dată (lib/reamintiri)
    const ream = () => { fetch('/api/reamintiri-acum', { cache: 'no-store' }).catch(() => {}) }
    const initR = setTimeout(ream, 15000), idR = setInterval(ream, 240000)
    return () => { clearTimeout(init); clearInterval(id); clearTimeout(initR); clearInterval(idR) }
  }, [])

  const bottomItems = navItems.filter(i => i.bottom)
  const isStaff = pathname === '/staff'
  // ghidul de check-in pentru oaspeti (/ghid/<COD>) e o pagina publica: fara meniu, asistent sau observator
  if (pathname?.startsWith('/ghid/')) return <>{children}</>
  // calendarul proprietarului (/p/<token>, link public) - la fel, fara interfata de admin
  if (pathname?.startsWith('/p/')) return <>{children}</>
  // formularul public de sugestii pentru oaspeti - fara interfata de admin
  if (pathname === '/sugestii') return <>{children}</>
  // oferta de rezervare trimisa clientului (/o/<token>, link public) - fara interfata de admin
  if (pathname?.startsWith('/o/')) return <>{children}</>
  // linkul personal de check-in al rezervării (/c/<token>): fișa de cazare, apoi ghidul - pagină publică
  if (pathname?.startsWith('/c/')) return <>{children}</>
  if (typeof window !== 'undefined' && !isStaff) { try { localStorage.setItem('apartpro_admin', '1') } catch {} }

  return (
    <div style={{ display: 'flex', height: '100dvh', overflow: 'auto', position: 'relative' }}>

      {/* ── DESKTOP SIDEBAR ── */}
      <aside className="desktop-sidebar" style={{width:188,flexShrink:0,display:isStaff?'none':'flex',flexDirection:'column',height:'100dvh',background:'rgba(11,18,32,0.85)',backdropFilter:'blur(40px)',WebkitBackdropFilter:'blur(40px)',borderRight:'1px solid rgba(159,215,255,0.08)'}}>
        {/* Logo */}
        <div style={{ padding: '14px 14px 12px', borderBottom: '1px solid rgba(159,215,255,0.07)', display: 'flex', alignItems: 'center', gap: 9 }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(77,163,255,0.16)', border: '1px solid rgba(159,215,255,0.15)', overflow: 'hidden', padding: 0 }}>
            <Image src="/logo.jpg" alt="AB Homes" width={28} height={28} style={{ objectFit: 'cover', width: '100%', height: '100%', display: 'block' }} /></div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#FFFFFF', letterSpacing: '.02em' }}>XapartPro</div>
            <div style={{ fontSize: 9, color: 'rgba(159,215,255,0.35)', fontFamily: 'monospace' }}>AB Homes Iași</div>
          </div>
        </div>
        {/* Nav */}
        <nav style={{ flex: 1, overflowY: 'auto', padding: '10px 8px 52px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groups.map(g => {
            const items = navItems.filter(i => i.group === g.key)
            if (!items.length) return null
            return (
              <div key={g.key}>
                <div style={{ fontSize: 9, fontWeight: 600, color: 'rgba(159,215,255,0.25)', textTransform: 'uppercase', letterSpacing: '0.8px', padding: '0 8px', marginBottom: 4 }}>{g.label}</div>
                {items.map(item => {
                  const active = pathname === item.href
                  return (
                    <Link key={item.href} href={item.href} style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', borderRadius: 8, marginBottom: 1, background: active ? 'rgba(77,163,255,0.15)' : 'transparent', color: active ? '#FFFFFF' : 'rgba(159,215,255,0.55)', transition: 'all 0.12s' }}>
                      <item.icon size={15} style={{ flexShrink: 0, color: active ? '#4DA3FF' : 'inherit' }}/>
                      <span style={{ fontSize: 12, fontWeight: active ? 500 : 400 }}>{item.label}</span>
                      {active && <ChevronRight size={10} style={{ marginLeft: 'auto', color: '#4DA3FF' }}/>}
                    </Link>
                  )
                })}
              </div>
            )
          })}
        </nav>
        <div style={{ padding: '10px 12px 4px', borderTop: '1px solid rgba(159,215,255,0.07)' }}>
          <ComutatorTema compact/>
        </div>
        <div style={{ padding: '6px 14px 10px', fontSize: 10, color: 'rgba(159,215,255,0.25)' }}>
          Razvan Abunei · Admin
        </div>
      </aside>

      {/* ── MOBILE HEADER ── */}
      {!isStaff&&<div style={{
        display: 'none', position: 'fixed', top: 0, left: 0, right: 0, zIndex: 50,
        background: 'rgba(11,18,32,0.95)', backdropFilter: 'blur(20px)',
        borderBottom: '1px solid rgba(159,215,255,0.1)',
        padding: '12px 16px', alignItems: 'center', justifyContent: 'space-between',
        height: 52,
      }} className="mobile-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 16 }}>🏢</span>
          <span style={{ fontSize: 14, fontWeight: 600, color: '#FFFFFF' }}>ApartPro</span>
          {/* ↻ Reîncarcă (cerut direct: „un buton de refresh atunci când știm că a intrat o rezervare și încă nu apare în ERP,
              să ceară din nou informația, ca și cum închid aplicația și o redeschid, dar fără să o mai închid”): reîncărcare completă */}
          <button type="button" data-reincarca-app aria-label="Reîncarcă datele" title="Reîncarcă (ca la redeschiderea aplicației)" disabled={reincarc}
            onClick={() => { setReincarc(true); setTimeout(() => window.location.reload(), 150) }}
            style={{ marginLeft: 4, background: 'rgba(77,163,255,0.1)', border: '1px solid rgba(159,215,255,0.15)', borderRadius: 8, width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'rgba(159,215,255,0.8)' }}>
            <RefreshCw size={17} style={reincarc ? { animation: 'reincarcaRot 0.8s linear infinite' } : undefined}/>
          </button>
          <style>{`@keyframes reincarcaRot { to { transform: rotate(360deg) } }`}</style>
        </div>
        <button onClick={() => setMobileMenuOpen(o => !o)} style={{
          background: 'rgba(77,163,255,0.1)', border: '1px solid rgba(159,215,255,0.15)',
          borderRadius: 8, width: 34, height: 34, display: 'flex', alignItems: 'center',
          justifyContent: 'center', cursor: 'pointer', color: 'rgba(159,215,255,0.8)',
        }}>
          {mobileMenuOpen ? <X size={18}/> : <Menu size={18}/>}
        </button>
      </div>}

      {/* ── MOBILE DRAWER ── */}
      {mobileMenuOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 49 }} onClick={() => setMobileMenuOpen(false)}>
          <div style={{
            position: 'absolute', top: 52, left: 0, bottom: 0, width: '75vw', maxWidth: 280,
            background: 'rgba(11,18,32,0.98)', backdropFilter: 'blur(40px)',
            borderRight: '1px solid rgba(159,215,255,0.1)',
            overflowY: 'auto', padding: '12px 10px',
            display: 'flex', flexDirection: 'column', gap: 12,
            animation: 'slideIn 0.2s ease',
          }} onClick={e => e.stopPropagation()}>
            <ComutatorTema/>
            {groups.map(g => {
              const items = navItems.filter(i => i.group === g.key)
              if (!items.length) return null
              return (
                <div key={g.key}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: 'rgba(159,215,255,0.25)', textTransform: 'uppercase', letterSpacing: '0.8px', padding: '0 10px', marginBottom: 4 }}>{g.label}</div>
                  {items.map(item => {
                    const active = pathname === item.href
                    return (
                      <Link key={item.href} href={item.href} onClick={() => setMobileMenuOpen(false)} style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px', borderRadius: 10, marginBottom: 2, background: active ? 'rgba(77,163,255,0.18)' : 'transparent', color: active ? '#FFFFFF' : 'rgba(159,215,255,0.6)' }}>
                        <item.icon size={17} style={{ color: active ? '#4DA3FF' : 'inherit', flexShrink: 0 }}/>
                        <span style={{ fontSize: 13, fontWeight: active ? 600 : 400 }}>{item.label}</span>
                      </Link>
                    )
                  })}
                </div>
              )
            })}
            <UpdatesWidget inline/>
          </div>
        </div>
      )}

      {/* ── MAIN CONTENT ── */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'auto', minWidth: 0, paddingTop: isStaff?0:undefined, paddingBottom: isStaff?0:undefined }} className="main-content">
        {children}
      </main>

      {/* ── MOBILE BOTTOM NAV ── */}
      {!isStaff&&<nav style={{
        display: 'none', position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 40,
        background: 'rgba(11,18,32,0.97)', backdropFilter: 'blur(20px)',
        borderTop: '1px solid rgba(159,215,255,0.1)',
        padding: '6px 0 env(safe-area-inset-bottom, 6px)',
        justifyContent: 'space-around', alignItems: 'center',
      }} className="mobile-bottom-nav">
        {bottomItems.map(item => {
          const active = pathname === item.href
          return (
            <Link key={item.href} href={item.href} style={{ textDecoration: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '4px 12px', borderRadius: 10, minWidth: 56, transition: 'all 0.12s', color: active ? '#4DA3FF' : 'rgba(159,215,255,0.4)' }}>
              <div style={{ position: 'relative' }}>
                <item.icon size={20}/>
                {active && <div style={{ position: 'absolute', bottom: -4, left: '50%', transform: 'translateX(-50%)', width: 4, height: 4, borderRadius: '50%', background: '#4DA3FF' }}/>}
              </div>
              <span style={{ fontSize: 10, fontWeight: active ? 600 : 400 }}>{item.label}</span>
            </Link>
          )
        })}
        {/* More button */}
        <button onClick={() => setMobileMenuOpen(o => !o)} style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '4px 12px', color: mobileMenuOpen ? '#4DA3FF' : 'rgba(159,215,255,0.4)', minWidth: 56 }}>
          <Menu size={20}/>
          <span style={{ fontSize: 10 }}>Mai mult</span>
        </button>
      </nav>}

      {/* admin: Asistentul AB Homes (agent cu acces la date + actiuni cu confirmare); staff: chatbotul simplu */}
      {isStaff ? <Chatbot/> : <Agent/>}
      {!isStaff && <AlertaNealocate/>}
      {/* observa tot ce se face in aplicatie (jurnal_activitate) - doar observare */}
      <Observator/>
      <Pms5sdAuto/>
      <UpdatesWidget/>
      <NotificationBell/>
      {/* loc pentru clopoțelul fix în antetul oricărei pagini (.page-header), pe calculator (Update 323) */}
      <style>{`@media (min-width: 769px) { .page-header { padding-right: 68px !important; min-height: 62px; box-sizing: border-box; } }`}</style>
      <PriceCalc/>
      <ScanCopyPopup/>

      <style>{`
        .staff-hidden { display: none !important; }
        @media (max-width: 768px) {
          .desktop-sidebar { display: none !important; }
          .upd-flotant { display: none !important; }
          /* butoanele plutitoare (asistent / calculator / scanare) urca deasupra barei de jos, ca sa nu acopere „Mai mult” */
          body:not(:has([data-staff])) .flot-ag { bottom: 84px !important; right: 14px !important; width: 48px !important; height: 48px !important; }
          body:not(:has([data-staff])) .flot-calc { bottom: 142px !important; right: 16px !important; }
          body:not(:has([data-staff])) .flot-scan { bottom: 196px !important; right: 16px !important; }
          .mobile-header { display: flex !important; }
          .mobile-bottom-nav { display: flex !important; }
          .main-content { padding-top: 52px; padding-bottom: 72px; }
          body:has([data-staff]) .main-content { padding-top: 0; padding-bottom: 0; }
          @media (max-width: 768px) {
            .desktop-sidebar { display: none !important; }
            .mobile-header { display: flex !important; }
            .mobile-bottom-nav { display: flex !important; }
          }
          @media (min-width: 769px) {
            .mobile-header { display: none !important; }
            .mobile-bottom-nav { display: none !important; }
            .main-content { padding-top: 0 !important; padding-bottom: 0 !important; }
          }
        }
        @keyframes slideIn { from { transform: translateX(-100%) } to { transform: translateX(0) } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px) } to { opacity: 1; transform: translateY(0) } }
        @keyframes spin { to { transform: rotate(360deg) } }
      `}</style>
    </div>
  )
}

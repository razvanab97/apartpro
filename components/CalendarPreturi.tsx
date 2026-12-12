'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import { CHEIE_TARIFE, parseTarife, calculeazaZile, tarifEfectiv, pretLista, netPentruLista, setPretManual, pretManual, plusZile, type SetariTarife } from '@/lib/tarife'

// Calendar → modul „Prețuri” (Update 328, cerut direct: „să adăugăm zona de prețuri în calendar - să putem și de pe telefon
// să creștem și să scădem prețurile și să le trimitem de aici către Booking și Airbnb”). Prețul arătat = prețul de listă
// trimis la 5starDesk (canalul din Setare prețuri, implicit Booking; Airbnb primește același preț de la 5starDesk), calculat
// exact ca la trimitere (lib/tarife calculeazaZile + tarifEfectiv). O modificare = „preț pus de mână” pe zi (ca în grila din
// Setare prețuri, Update 321), salvat în setari „tarife_v1”; trimiterea automată (components/Pms5sdAuto, modul REAL) îl duce
// singură spre 5starDesk după câteva secunde, iar rezultatul vine înapoi prin evenimentul „pms5sd:rezultat”.

export type PretZi = { lista: number; airbnb: number; min: number; manual: boolean; stare: string }
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })

export function usePreturiCalendar(activ: boolean, aptIds: string[], de: string, zile: number, rez: any[], versiune: number) {
  const [set, setSet] = useState<SetariTarife | null>(null), [std, setStd] = useState<Record<string, number>>({}), [bl, setBl] = useState<any[]>([])
  const [rezLarg, setRezLarg] = useState<any[]>([])
  const [mod, setMod] = useState<'test' | 'real' | null>(null)
  useEffect(() => {
    if (!activ) return
    let anulat = false
    Promise.all([
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle(),
      supabase.from('apartamente').select('id,pret_standard'),
      supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
      // rezervările din jur (golurile și ocuparea lunii se calculează și cu zilele de dinainte/după fereastra vizibilă)
      supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata').gte('data_checkout', plusZile(de, -40)).lte('data_checkin', plusZile(de, zile + 40)),
      fetch('/api/pms-5stardesk', { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    ]).then(([t, a, b, r, s]) => {
      if (anulat) return
      setSet(parseTarife(t.data?.valoare)); setStd(Object.fromEntries((a.data || []).map((x: any) => [x.id, Number(x.pret_standard) || 0])))
      setBl(blocariDinSetari(b.data) as any[]); setRezLarg(r.data || rez); setMod(s?.mod || null)
    })
    return () => { anulat = true }
  }, [activ, de, zile, versiune])  // eslint-disable-line react-hooks/exhaustive-deps

  const pret = useMemo(() => {
    const out: Record<string, Record<string, PretZi>> = {}
    if (!activ || !set) return out
    const azi = aziRo(), canal = set.canale[set.trimis5sd]
    for (const id of aptIds) {
      const te = tarifEfectiv(set, id, std[id]), areMan = set.ajustari.some(x => x.sursa === 'manual' && x.apt === id)
      if (!te && !areMan) continue
      const m: Record<string, PretZi> = {}
      for (const z of calculeazaZile({ aptId: id, t: te?.t || { pret: 0 }, set, rez: rezLarg, blocari: bl, azi, de, zile }))
        if (z.net > 0) m[z.zi] = { lista: pretLista(z.net, canal), airbnb: pretLista(z.net, set.canale.airbnb), min: z.minNopti, manual: pretManual(set, id, z.zi) != null, stare: z.stare }
      out[id] = m
    }
    return out
  }, [activ, set, std, bl, rezLarg, aptIds.join(','), de, zile])  // eslint-disable-line react-hooks/exhaustive-deps
  return { pret, set, mod }
}

// celula: prețul pe Booking + minimul de nopți (doar zile libere, de azi încolo)
// stanga = loc lăsat marcajului „CO” (plecarea din ziua 1 a lunii ocupă jumătatea stângă a celulei, Update 334)
export function CelulaPret({ p, mobil, stanga = 0 }: { p?: PretZi; mobil: boolean; stanga?: number }) {
  if (!p) return null
  return (
    <div data-pret-zi={p.lista} data-manual={p.manual ? 'da' : undefined} style={{ position: 'absolute', top: 6, bottom: 6, left: 3 + stanga, right: 3, borderRadius: 7, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 1,
      background: p.manual ? 'rgba(251,191,36,0.12)' : 'rgba(77,163,255,0.07)', border: `1px solid ${p.manual ? 'rgba(251,191,36,0.45)' : 'rgba(77,163,255,0.18)'}` }}>
      <span style={{ fontSize: stanga ? 11 : mobil ? 12 : 13, fontWeight: 800, color: p.manual ? '#FCD34D' : '#BFE3FF', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{p.manual && !stanga ? '✏️' : ''}{p.lista}</span>
      {p.min > 1 && <span style={{ fontSize: 9.5, color: 'rgba(159,215,255,0.55)', lineHeight: 1.1 }}>min {p.min}n</span>}
    </div>
  )
}

const CHIPS = [-15, -10, -5, 5, 10, 15]

// panoul de jos (merge și pe telefon): alegi zilele, scrii prețul sau apeși un procent, salvezi -> pleacă singur spre 5starDesk
type AptP = { id: string; nume: string; nota?: string | null }
// Update 340: panoul lucrează pe unul sau mai multe apartamente (aceleași zile); procentele se aplică pe prețul fiecărei
// zile din fiecare apartament, prețul scris - la toate
export function PanouPret({ apts, toate, setAptIds, multi, setMulti, de, pana, setPana, preturi, mod, onInchide, onSalvat }: {
  apts: AptP[]; toate: AptP[]; setAptIds: (ids: string[]) => void; multi: boolean; setMulti: (m: boolean) => void
  de: string; pana: string; setPana: (z: string) => void
  preturi: Record<string, Record<string, PretZi>>; mod: 'test' | 'real' | null; onInchide: () => void; onSalvat: () => void
}) {
  const [val, setVal] = useState(''), [salvez, setSalvez] = useState(false), [msg, setMsg] = useState<{ t: string; c: string } | null>(null)
  const zile = useMemo(() => { const l: string[] = []; for (let z = de; z <= pana && l.length < 120; z = plusZile(z, 1)) l.push(z); return l }, [de, pana])
  const libereApt = (id: string) => zile.filter(z => preturi[id]?.[z] && preturi[id][z].stare !== 'ocupat')
  const perApt = apts.map(a => ({ a, z: libereApt(a.id), p: preturi[a.id] || {} }))
  const libere = perApt.flatMap(x => x.z.map(z => ({ id: x.a.id, z, p: x.p[z] })))
  const v = libere.map(x => x.p.lista), va = libere.map(x => x.p.airbnb), manuale = libere.filter(x => x.p.manual).length
  const ids = apts.map(a => a.id), unul = apts.length === 1, apt = apts[0]
  const zz = (z: string) => `${+z.slice(8, 10)}.${z.slice(5, 7)}`

  // rezultatul trimiterii automate (Pms5sdAuto)
  useEffect(() => {
    const f = (e: Event) => {
      const r = (e as CustomEvent).detail || {}
      if (r.sarit) setMsg({ t: r.sarit === 'modul e TEST — nu trimit automat' ? 'Salvat. Modul PMS e TEST — prețurile nu pleacă spre Booking/Airbnb.' : r.sarit, c: '#FCD34D' })
      else setMsg(r.ok ? { t: '✓ Trimis spre 5starDesk → Booking / Airbnb', c: '#4ADE80' } : { t: '✕ Nu s-a trimis: ' + (r.eroare || (r.rezultate || []).filter((x: any) => !x.ok).map((x: any) => `${x.metoda}: ${x.status}`).join(' · ')), c: '#F87171' })
    }
    window.addEventListener('pms5sd:rezultat', f)
    return () => window.removeEventListener('pms5sd:rezultat', f)
  }, [])

  async function salveaza(calc: (p: PretZi) => number | null, descriere: string) {
    if (!libere.length || salvez) return
    setSalvez(true); setMsg(null)
    // citire proaspătă: nu suprascriem ce s-a schimbat între timp în Setare prețuri (alt dispozitiv)
    const { data, error: e1 } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle()
    if (e1) { setSalvez(false); setMsg({ t: 'Nu am putut citi prețurile: ' + e1.message, c: '#F87171' }); return }
    let s = parseTarife(data?.valoare)
    const canal = s.canale[s.trimis5sd]
    for (const x of libere) { const nou = calc(x.p); s = setPretManual(s, x.id, x.z, nou == null ? null : netPentruLista(nou, canal)) }
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_TARIFE, valoare: JSON.stringify(s) }, { onConflict: 'cheie' })
    setSalvez(false)
    if (error) { setMsg({ t: 'Nu s-a salvat: ' + error.message, c: '#F87171' }); return }
    setVal('')
    setMsg({ t: `${descriere}${unul ? '' : ` la ${perApt.filter(x => x.z.length).length} apartamente`} — salvat. ${mod === 'real' ? 'Se trimite spre Booking / Airbnb în câteva secunde…' : 'Modul PMS e TEST — nu pleacă spre platforme.'}`, c: '#7BC8FF' })
    onSalvat()
  }
  const nr = Number(String(val).replace(',', '.'))

  return (
    <div data-panou-pret style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 1050, display: 'flex', justifyContent: 'center', padding: '0 10px calc(10px + env(safe-area-inset-bottom, 0px))', pointerEvents: 'none' }}>
      <div onMouseDown={e => e.stopPropagation()} style={{ pointerEvents: 'auto', width: '100%', maxWidth: 560, maxHeight: '80vh', overflowY: 'auto', background: 'rgba(8,18,36,0.98)', border: '1px solid rgba(77,163,255,0.35)', borderRadius: 14, boxShadow: '0 -8px 30px rgba(0,0,0,0.5)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-pret-titlu style={{ fontSize: 14, fontWeight: 800, color: '#fff' }}>💰 {unul ? `${apt.nota ? `${apt.nota} · ` : ''}${apt.nume}` : `${apts.length} apartamente · ${apts.map(a => a.nota || a.nume).join(', ')}`}</div>
            <div style={{ fontSize: 12, color: 'rgba(159,215,255,0.7)', marginTop: 2 }}>
              {zz(de)}{pana !== de ? ` → ${zz(pana)}` : ''} · {libere.length} {libere.length === 1 ? 'noapte liberă' : 'nopți libere'}{unul ? '' : ' în total'}
              {v.length ? <> · acum <b style={{ color: '#BFE3FF' }}>{Math.min(...v) === Math.max(...v) ? Math.min(...v) : `${Math.min(...v)}–${Math.max(...v)}`} RON</b> pe Booking · <b style={{ color: '#BFE3FF' }}>{Math.min(...va) === Math.max(...va) ? Math.min(...va) : `${Math.min(...va)}–${Math.max(...va)}`}</b> pe Airbnb</> : null}
              {manuale ? <span style={{ color: '#FCD34D' }}> · {manuale} puse de mână</span> : null}
            </div>
          </div>
          <button data-pret-inchide onClick={onInchide} style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid rgba(159,215,255,0.2)', background: 'transparent', color: '#9FD7FF', cursor: 'pointer', fontSize: 16, flexShrink: 0 }}>×</button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'rgba(159,215,255,0.7)', flexWrap: 'wrap' }}>
          Până la (ultima noapte):
          <button data-pret-pana="-" disabled={pana <= de} onClick={() => setPana(plusZile(pana, -1))} style={btnMic}>−</button>
          <b style={{ color: '#fff', minWidth: 44, textAlign: 'center' }}>{zz(pana)}</b>
          <button data-pret-pana="+" onClick={() => setPana(plusZile(pana, 1))} style={btnMic}>+</button>
          <button onClick={() => setPana(plusZile(de, 6))} style={{ ...btnMic, width: 'auto', padding: '0 8px' }}>7 zile</button>
        </div>

        {/* mai multe apartamente: din listă sau apăsând pe celulele lor din calendar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button data-pret-multi onClick={() => setMulti(!multi)} style={{ ...btnMic, width: 'auto', padding: '0 10px', fontSize: 12, background: multi ? 'rgba(252,211,77,0.15)' : 'rgba(77,163,255,0.1)', border: `1px solid ${multi ? 'rgba(252,211,77,0.55)' : 'rgba(159,215,255,0.25)'}`, color: multi ? '#FCD34D' : '#BFE3FF' }}>
              🏢 {multi ? 'Gata cu alegerea' : 'Mai multe apartamente'}</button>
            {multi && <>
              <button data-pret-toate onClick={() => setAptIds(toate.map(a => a.id))} style={{ ...btnMic, width: 'auto', padding: '0 9px', fontSize: 12 }}>Toate</button>
              <span style={{ fontSize: 11, color: 'rgba(159,215,255,0.55)' }}>sau apasă pe celulele lor din calendar · ține apăsat și trage în jos</span>
            </>}
          </div>
          {multi && <div data-pret-apts style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {toate.map(a => { const on = ids.includes(a.id), n = on ? libereApt(a.id).length : 0
              return <button key={a.id} data-pret-apt={a.nota || a.id} title={a.nume} onClick={() => setAptIds(on ? ids.filter(x => x !== a.id) : [...ids, a.id])}
                style={{ padding: '5px 9px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${on ? 'rgba(252,211,77,0.6)' : 'rgba(159,215,255,0.2)'}`, background: on ? 'rgba(252,211,77,0.14)' : 'transparent', color: on ? '#FCD34D' : 'rgba(191,227,255,0.75)' }}>
                {on ? '✓ ' : ''}{a.nota || a.nume}{on && !n ? ' · ocupat' : ''}</button> })}
          </div>}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {CHIPS.map(p => (
            <button key={p} data-pret-procent={p} disabled={!libere.length || salvez} onClick={() => salveaza(x => Math.round(x.lista * (1 + p / 100)), `${p > 0 ? '+' : ''}${p}%`)}
              style={{ flex: '1 0 60px', padding: '9px 0', borderRadius: 9, cursor: 'pointer', fontSize: 13, fontWeight: 800, border: `1px solid ${p < 0 ? 'rgba(248,113,113,0.45)' : 'rgba(74,222,128,0.45)'}`, background: p < 0 ? 'rgba(248,113,113,0.1)' : 'rgba(74,222,128,0.1)', color: p < 0 ? '#FCA5A5' : '#86EFAC' }}>
              {p > 0 ? '+' : ''}{p}%</button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <input data-pret-nou inputMode="decimal" value={val} onChange={e => setVal(e.target.value)} placeholder="Preț nou (RON/noapte)"
            onKeyDown={e => { if (e.key === 'Enter' && nr > 0) salveaza(() => Math.round(nr), `${Math.round(nr)} RON`) }}
            style={{ flex: 1, minWidth: 0, padding: '10px 12px', borderRadius: 9, border: '1px solid rgba(77,163,255,0.35)', background: '#0A1424', color: '#fff', fontSize: 15 }} />
          <button data-pret-salveaza disabled={!(nr > 0) || !libere.length || salvez} onClick={() => salveaza(() => Math.round(nr), `${Math.round(nr)} RON`)}
            style={{ padding: '0 16px', borderRadius: 9, border: 'none', background: nr > 0 ? '#2F80ED' : 'rgba(47,128,237,0.35)', color: '#fff', fontWeight: 800, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {salvez ? 'Salvez…' : 'Salvează'}</button>
        </div>

        {manuale > 0 && <button data-pret-automat disabled={salvez} onClick={() => salveaza(() => null, 'Revenit la prețul automat')} style={{ alignSelf: 'flex-start', fontSize: 12, padding: '6px 10px', borderRadius: 8, border: '1px solid rgba(159,215,255,0.25)', background: 'transparent', color: '#9FD7FF', cursor: 'pointer' }}>↺ Revino la prețul automat ({manuale} {manuale === 1 ? 'zi' : 'zile'})</button>}
        {!libere.length && <div style={{ fontSize: 12, color: '#FCD34D' }}>Zilele alese sunt ocupate sau fără preț — alege nopți libere.</div>}
        {msg && <div data-pret-mesaj style={{ fontSize: 12, color: msg.c }}>{msg.t}</div>}
        <div style={{ fontSize: 10.5, color: 'rgba(159,215,255,0.4)' }}>Scrii prețul de pe Booking; Airbnb primește automat prețul echivalent (fără reducerea Booking), ca oaspetele să vadă același preț pe ambele. Procentele se aplică pe prețul fiecărei zile (la fiecare apartament ales). Mai multe apartamente: „🏢 Mai multe apartamente”; pe telefon ține apăsat pe o zi și trage (în jos = alte apartamente, în dreapta = alte zile) sau, cât ții un deget, atinge cu al doilea alt apartament; pe calculator trage cu mouse-ul în orice direcție sau Shift / ⌘ + clic. Un preț pus aici rămâne fix (nu-l mai schimbă regulile automate) până apeși „Revino la prețul automat”.</div>
      </div>
    </div>
  )
}
const btnMic: React.CSSProperties = { width: 30, height: 28, borderRadius: 7, border: '1px solid rgba(159,215,255,0.25)', background: 'rgba(77,163,255,0.1)', color: '#BFE3FF', cursor: 'pointer', fontWeight: 800 }

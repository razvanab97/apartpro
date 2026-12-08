'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { PageHeader } from '@/components/Layout'
import { Card } from '@/components/ui'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import {
  CHEIE_TARIFE, CANALE, IMPLICIT, COMENZI_RAPIDE, parseTarife, tarifEfectiv, pretLista, prag, recomandat, minimEfectiv, calculeazaZile,
  parseazaComanda, plusZile, zz, ziSapt, fereastraDeparte, urmatoareaCerere, ZILE_IASI, ZILE_SAPT, type SetariTarife, type TarifApt, type Ajustare, type Canal, type ZiPret, type ZiCerere, setPretManual, pretManual, netPentruLista } from '@/lib/tarife'

// Setare prețuri (vezi lib/tarife.ts). O singură pagină, de sus în jos: comandă rapidă → comisioane platforme → prețul
// pe apartament (ce încasezi, ce apare pe Booking / Airbnb / site) → strategii smart → perioade speciale → calendarul de
// prețuri pe zile. Totul se salvează în setari `tarife_v1`; spre platforme pleacă prin 5starDesk PMS Connect (încă în test).

const C = { text: '#E6EEF9', dim: 'rgba(159,215,255,0.55)', faint: 'rgba(159,215,255,0.32)', line: 'rgba(159,215,255,0.14)', ok: '#4ADE80', warn: '#FBBF24', err: '#F87171', acc: '#7DD3FC', vio: '#C4B5FD' }
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const ZS = ['Du', 'Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ']
const lei = (n: number) => `${Math.round(n).toLocaleString('ro-RO')} lei`
const scurt = (n: string) => String(n || '').replace(/\s*by AB HOMES\s*/i, '').trim()
const nou = () => `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
type Apt = { id: string; nota: string | null; nume: string; status?: string | null; pret_standard?: number | null }

const inp: React.CSSProperties = { width: '100%', padding: '7px 9px', borderRadius: 8, border: `1px solid ${C.line}`, background: 'rgba(20,38,65,0.7)', color: C.text, fontSize: 13, boxSizing: 'border-box' }
const btn: React.CSSProperties = { padding: '7px 12px', borderRadius: 8, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.04)', color: C.text, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }
const h2: React.CSSProperties = { fontSize: 14.5, fontWeight: 700, color: C.text, margin: 0 }
const sub: React.CSSProperties = { fontSize: 12, color: C.dim, margin: '3px 0 12px', lineHeight: 1.5 }
const lbl: React.CSSProperties = { fontSize: 11, color: C.dim, display: 'block', marginBottom: 4 }

function Num({ v, on, ph, w, suf, data }: { v: number | null | undefined; on: (n: number | null) => void; ph?: string; w?: number; suf?: string; data?: string }) {
  return <span style={{ position: 'relative', display: 'inline-block', width: w || '100%' }}>
    <input data-camp={data} type="number" inputMode="decimal" value={v ?? ''} placeholder={ph} onChange={e => on(e.target.value === '' ? null : Number(e.target.value))} style={{ ...inp, paddingRight: suf ? 30 : 9 }} />
    {suf && <span style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)', fontSize: 11.5, color: C.faint, pointerEvents: 'none' }}>{suf}</span>}
  </span>
}
function Comutator({ on, set, data }: { on: boolean; set: (v: boolean) => void; data?: string }) {
  return <button type="button" data-comutator={data} aria-pressed={on} onClick={() => set(!on)} style={{ width: 40, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer', flexShrink: 0, position: 'relative', background: on ? '#16A34A' : 'rgba(159,215,255,0.18)', transition: 'background .15s' }}>
    <span style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 16, height: 16, borderRadius: 8, background: '#fff', transition: 'left .15s' }} />
  </button>
}

export default function TarifePage() {
  const azi = aziRo()
  const [apts, setApts] = useState<Apt[]>([])
  const [set, setSet] = useState<SetariTarife>(IMPLICIT)
  const [salvat, setSalvat] = useState<string>('')   // JSON-ul salvat, pentru „modificări nesalvate”
  const [rez, setRez] = useState<any[]>([]), [bl, setBl] = useState<any[]>([]), [costAuto, setCostAuto] = useState<Record<string, number>>({})
  const [incarcat, setIncarcat] = useState(false), [eroare, setEroare] = useState(''), [salvez, setSalvez] = useState(false), [mesaj, setMesaj] = useState('')
  const [cmd, setCmd] = useState(''), [aptCal, setAptCal] = useState(''), [ziSel, setZiSel] = useState<ZiPret | null>(null)
  const [perForm, setPerForm] = useState<Omit<Ajustare, 'id'> | null>(null)
  const [perSemn, setPerSemn] = useState<1 | -1>(1)   // Update 369: + / − ales direct (valoarea se scrie pozitivă)
  const [zcForm, setZcForm] = useState<Omit<ZiCerere, 'id'> | null>(null)
  const [lunaCal, setLunaCal] = useState(0)   // 0 = luna curenta ... 12
  // grila de prețuri (Update 321): apartamente × zile, editabilă direct
  const [grDe, setGrDe] = useState(0), [grZile, setGrZile] = useState(14), [grCanal, setGrCanal] = useState<'net' | Canal>('net')
  const [grEdit, setGrEdit] = useState<string | null>(null)

  // fila aleasă (ținută în browser) + starea trimiterii spre 5starDesk (Update 332)
  const [tab, setTab] = useState<'preturi' | 'reguli' | 'calendar' | 'platforme'>('preturi')
  useEffect(() => { try { const t = localStorage.getItem('tarife_tab'); if (t === 'preturi' || t === 'reguli' || t === 'calendar' || t === 'platforme') setTab(t) } catch {} }, [])
  const alegeTab = (t: typeof tab) => { setTab(t); try { localStorage.setItem('tarife_tab', t) } catch {} }
  const [stare5sd, setStare5sd] = useState<{ mod: string | null; ultima: { la: string; ok: boolean } | null } | null>(null)
  async function incarcaStare5sd() {
    const [s, t] = await Promise.all([fetch('/api/pms-5stardesk', { cache: 'no-store' }).then(r => r.json()).catch(() => null), supabase.from('setari').select('valoare').eq('cheie', 'pms5sd_trimiteri').maybeSingle()])
    let u: any = null; try { u = JSON.parse(t.data?.valoare || '[]')[0] || null } catch {}
    setStare5sd({ mod: s?.mod || null, ultima: u ? { la: u.la, ok: !!u.ok } : null })
  }
  useEffect(() => { incarcaStare5sd(); const f = () => incarcaStare5sd(); window.addEventListener('pms5sd:rezultat', f); return () => window.removeEventListener('pms5sd:rezultat', f) }, [])
  async function load() {
    setEroare('')
    const d3 = new Date(azi.slice(0, 7) + '-01T12:00:00Z'); d3.setUTCMonth(d3.getUTCMonth() - 3)
    const [a, t, r, b, ch] = await Promise.all([
      supabase.from('apartamente').select('id,nota,nume,status,pret_standard').order('nota'),
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle(),
      supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata').gte('data_checkout', plusZile(azi, -40)).lte('data_checkin', plusZile(azi, 400)),
      supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
      supabase.from('cheltuieli').select('apartament_id,valoare,data').gte('data', d3.toISOString().slice(0, 10)).lt('data', azi.slice(0, 7) + '-01'),
    ])
    if (a.error || t.error) { setEroare((a.error || t.error)!.message); return }
    const lista = ((a.data || []) as Apt[]).filter(x => !x.status || x.status === 'activ')
    setApts(lista); setAptCal(v => v || lista[0]?.id || '')
    const s = parseTarife(t.data?.valoare); setSet(s); setSalvat(JSON.stringify(s))
    setRez(r.data || []); setBl(blocariDinSetari(b.data))
    // costul lunar mediu pe apartament, din ultimele 3 luni întregi de cheltuieli
    const cst: Record<string, number> = {}
    for (const c of (ch.data || []) as any[]) if (c.apartament_id) cst[c.apartament_id] = (cst[c.apartament_id] || 0) + Number(c.valoare || 0) / 3
    setCostAuto(Object.fromEntries(Object.entries(cst).map(([k, v]) => [k, Math.round(v)])))
    setIncarcat(true)
  }
  useEffect(() => { load() }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const nesalvat = incarcat && JSON.stringify(set) !== salvat
  async function salveaza(s: SetariTarife = set, msg = 'Prețurile au fost salvate ✓') {
    setSalvez(true); setMesaj('')
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_TARIFE, valoare: JSON.stringify(s) }, { onConflict: 'cheie' })
    setSalvez(false)
    if (error) { setMesaj('Nu s-a putut salva: ' + error.message); return false }
    setSet(s); setSalvat(JSON.stringify(s)); setMesaj(msg); setTimeout(() => setMesaj(''), 3500); return true
  }

  const setApt = (id: string, p: Partial<TarifApt>) => setSet(s => ({ ...s, apts: { ...s.apts, [id]: { ...(s.apts[id] || { pret: 0 }), ...p } } }))
  const tarif = (a: Apt): TarifApt => { const t = set.apts[a.id] || { pret: 0 }; return { ...t, costLunar: t.costLunar ?? costAuto[a.id] ?? null } }
  // pentru calcul (calendar, grilă): fără „Vreau să încasez” -> prețul standard ca bază, ca la 5starDesk (Update 324)
  const tarifCalc = (a: Apt): TarifApt => { const t = tarif(a); return Number(t.pret) > 0 ? t : { ...t, pret: tarifEfectiv(set, a.id, a.pret_standard)?.t.pret || 0 } }

  // ── comanda rapida
  const prev = useMemo(() => cmd.trim() ? parseazaComanda(cmd, apts, azi) : null, [cmd, apts, azi])
  async function aplicaComanda() {
    if (!prev || !prev.ok) return
    const creat = new Date().toISOString()
    const noi: Ajustare[] = prev.aj.apt === 'toate' ? [{ ...prev.aj, id: nou(), creat_la: creat }] : prev.apts.map(id => ({ ...prev.aj, apt: id, id: nou(), creat_la: creat }))
    if (await salveaza({ ...set, ajustari: [...set.ajustari, ...noi] }, `Aplicat: ${prev.descriere}`)) setCmd('')
  }
  const stergeAj = (id: string) => salveaza({ ...set, ajustari: set.ajustari.filter(a => a.id !== id) }, 'Șters ✓')
  const ajActive = set.ajustari.filter(a => a.pana_la >= azi && a.sursa !== 'manual').sort((a, b) => a.de_la.localeCompare(b.de_la))
  const numeApt = (id: string) => id === 'toate' ? 'toate locațiile' : (apts.find(a => a.id === id)?.nota || scurt(apts.find(a => a.id === id)?.nume || '?'))
  const valTxt = (a: Pick<Ajustare, 'tip' | 'valoare'>) => a.tip === 'baza' ? `bază ${a.valoare} lei pe ${CANALE.find(c => c.k === set.trimis5sd)?.nume || 'Booking'}` : a.tip === 'fix' ? `${a.valoare} lei fix` : `${a.valoare > 0 ? '+' : '−'}${Math.abs(a.valoare)}${a.tip === 'procent' ? '%' : ' lei'}`

  // ── calendarul de preturi
  const aptC = apts.find(a => a.id === aptCal)
  const zileCal = useMemo(() => aptC && Number(tarifCalc(aptC).pret) > 0 ? calculeazaZile({ aptId: aptC.id, t: tarifCalc(aptC), set, rez, blocari: bl, azi, de: azi, zile: 365 }) : [],
    [aptC, set, rez, bl, azi, costAuto])  // eslint-disable-line react-hooks/exhaustive-deps

  const fara = Object.values(set.apts).filter(t => Number(t.pret) > 0).length
  const sm = set.smart
  const exemplu = 300

  if (eroare) return <><PageHeader title="Setare prețuri" /><div style={{ padding: 20, color: C.err }}>Nu s-au putut încărca datele: {eroare} <button style={btn} onClick={load}>Reîncearcă</button></div></>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
      <PageHeader title="Setare prețuri" subtitle="Ce vrei să încasezi pe noapte → ce apare pe Booking, Airbnb și site"
        actions={<div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <a href="/preturi" style={{ ...btn, textDecoration: 'none' }}>Prețuri live (piața)</a>
          <button data-salveaza disabled={!nesalvat || salvez} onClick={() => salveaza()} style={{ ...btn, border: 'none', background: nesalvat ? 'linear-gradient(135deg,#2563EB,#1D4ED8)' : 'rgba(255,255,255,0.06)', color: nesalvat ? '#fff' : C.dim, cursor: nesalvat ? 'pointer' : 'default' }}>
            {salvez ? 'Se salvează…' : nesalvat ? '💾 Salvează modificările' : '✓ Salvat'}</button>
        </div>} />

      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1100, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
        {mesaj && <div data-mesaj style={{ position: 'sticky', top: 8, zIndex: 20, padding: '9px 12px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: /^Nu s-a/.test(mesaj) ? 'rgba(239,68,68,0.15)' : 'rgba(22,163,74,0.16)', border: `1px solid ${/^Nu s-a/.test(mesaj) ? 'rgba(248,113,113,0.4)' : 'rgba(74,222,128,0.4)'}`, color: /^Nu s-a/.test(mesaj) ? C.err : C.ok }}>{mesaj}</div>}
        {!incarcat && <div style={{ color: C.dim, fontSize: 13 }}>Se încarcă…</div>}

        {/* Update 332 (cerut direct: „cum putem reorganiza această pagină astfel încât să aibă foarte mult sens și să fie ușor de lucrat”): file */}
        <div data-stare-5sd style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 12px', borderRadius: 12, border: `1px solid ${stare5sd?.mod === 'real' ? 'rgba(74,222,128,0.35)' : C.line}`, background: stare5sd?.mod === 'real' ? 'rgba(74,222,128,0.07)' : 'rgba(255,255,255,0.02)', fontSize: 12.5, color: C.dim }}>
          <span style={{ color: C.text, fontWeight: 700 }}>{stare5sd?.mod === 'real' ? '✅ Prețurile pleacă automat spre Booking și Airbnb' : '🧪 PMS Connect e pe TEST — prețurile nu pleacă spre platforme'}</span>
          {stare5sd?.ultima && <span>· ultima trimitere {new Date(stare5sd.ultima.la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} <b style={{ color: stare5sd.ultima.ok ? C.ok : C.err }}>{stare5sd.ultima.ok ? '✓ acceptată' : '✕ eroare'}</b></span>}
          {nesalvat && <span style={{ color: C.warn, fontWeight: 600 }}>· ai modificări nesalvate — apasă „Salvează” ca să plece</span>}
          <a href="/pms-5stardesk" style={{ marginLeft: 'auto', color: C.acc, fontSize: 12 }}>Detalii →</a>
        </div>
        <div data-tab-bar style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
          {([['preturi', '🏠 Prețuri pe apartament'], ['reguli', '🧠 Reguli automate'], ['calendar', '🗓 Calendar 12 luni'], ['platforme', '⚙️ Platforme și comisioane']] as const).map(([k, t]) => (
            <button key={k} data-tab={k} onClick={() => alegeTab(k)} style={{ ...btn, whiteSpace: 'nowrap', padding: '8px 14px', fontSize: 13, borderColor: tab === k ? '#7BC8FF' : C.line, background: tab === k ? 'rgba(77,163,255,0.16)' : 'transparent', color: tab === k ? '#BFE3FF' : C.dim }}>{t}</button>
          ))}
        </div>
        {tab === 'preturi' && <>
        {/* 3 · PRET PE APARTAMENT */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🏠 Prețul pe apartament</div>
          <div style={sub}>Scrii doar cât vrei să <b>încasezi</b> pe o noapte obișnuită. „Minim” = sub atât nu coboară nicio reducere automată (gol, ultimul minut). Costul lunar vine din Cheltuieli (media ultimelor 3 luni) — îl poți corecta. {fara}/{apts.length} apartamente au preț setat.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {apts.map(a => { const t = tarif(a), p = prag(Number(t.costLunar) || 0, sm.ocupareTinta), rc = recomandat(Number(t.costLunar) || 0, sm), pret = Number(t.pret) || 0
              const st = !pret ? null : p && pret < p ? { c: C.err, t: `sub pragul de acoperire (${p} lei)` } : rc && pret < rc ? { c: C.warn, t: `acoperă costurile, profit sub ${sm.profit}%` } : p ? { c: C.ok, t: 'acoperă costurile + profit' } : null
              return (
              <div key={a.id} data-apt-tarif={a.nota || a.id} style={{ padding: '10px 12px', borderRadius: 10, border: `1px solid ${st ? st.c + '40' : C.line}`, background: 'rgba(255,255,255,0.02)', display: 'grid', gridTemplateColumns: 'minmax(120px,1.1fr) repeat(4,minmax(78px,0.7fr)) minmax(170px,1.4fr)', gap: 10, alignItems: 'end' }} className="tarif-rand">
                <div style={{ alignSelf: 'center', minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}><span style={{ fontFamily: 'monospace', color: '#7BC8FF', marginRight: 6 }}>{a.nota}</span>{scurt(a.nume)}</div>
                  {st && <div style={{ fontSize: 11, color: st.c, marginTop: 2 }}>● {st.t}</div>}
                  {!pret && a.pret_standard ? <div style={{ fontSize: 11, color: C.faint, marginTop: 2 }}>acum: preț standard {a.pret_standard} lei</div> : null}
                </div>
                <label><span style={lbl}>Vreau să încasez</span><Num data="pret" v={t.pret || null} ph={a.pret_standard ? String(a.pret_standard) : '—'} suf="lei" on={n => setApt(a.id, { pret: n ?? 0 })} /></label>
                <label><span style={lbl}>Minim</span><Num data="minim" v={set.apts[a.id]?.minim ?? null} ph={pret ? String(minimEfectiv(t, sm)) : '—'} suf="lei" on={n => setApt(a.id, { minim: n })} /></label>
                <label><span style={lbl}>Min. nopți</span><Num data="minnopti" v={set.apts[a.id]?.minNopti ?? null} ph="1" on={n => setApt(a.id, { minNopti: n })} /></label>
                <label><span style={lbl}>Cost lunar</span><Num data="cost" v={set.apts[a.id]?.costLunar ?? null} ph={costAuto[a.id] ? String(costAuto[a.id]) : '—'} on={n => setApt(a.id, { costLunar: n })} /></label>
                <div style={{ fontSize: 12, color: C.dim, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {(() => { const pc = Number(tarifCalc(a).pret) || 0; return pc ? <div data-preturi-canale style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
                    <span>Booking <b style={{ color: C.text, fontSize: 13 }}>{pretLista(pc, set.canale.booking)}</b></span><span>Airbnb <b style={{ color: C.text, fontSize: 13 }}>{pretLista(pc, set.canale.airbnb)}</b></span><span>Site <b style={{ color: C.text }}>{pretLista(pc, set.canale.site)}</b></span>
                    {!pret && <span style={{ color: C.faint }}>(din prețul standard)</span>}
                    {(() => { const bz = set.ajustari.filter(x => x.tip === 'baza' && x.sursa !== 'manual' && (x.apt === a.id || x.apt === 'toate') && x.de_la <= azi && azi <= x.pana_la).pop(); return bz ? <span data-baza-azi style={{ color: C.warn }}>· acum bază {bz.valoare} pe Booking ({bz.nume}, până {zz(bz.pana_la)})</span> : null })()}</div> : <span style={{ color: C.faint }}>Scrie prețul ca să vezi prețurile pe platforme</span> })()}
                  {rc ? <div>Recomandat: <b style={{ color: C.vio }}>{rc} lei</b>{pret !== rc && <button data-foloseste-recomandat onClick={() => setApt(a.id, { pret: rc })} style={{ ...btn, padding: '2px 8px', fontSize: 11, marginLeft: 6 }}>Folosește</button>}</div> : null}
                </div>
              </div>) })}
          </div>
        </Card>

        {/* 1 · COMANDA RAPIDA */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>⚡ Comandă rapidă</div>
          <div style={sub}>Scrie ce vrei să schimbi, pentru una sau toate locațiile — sistemul se ocupă de fiecare apartament și de fiecare zi. Vezi ce se aplică înainte de confirmare.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input data-comanda value={cmd} onChange={e => setCmd(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') aplicaComanda() }} placeholder="ex. scade prețul cu 5% azi la toate locațiile" style={{ ...inp, flex: '1 1 260px', fontSize: 14, padding: '10px 12px' }} />
            <button data-aplica-comanda disabled={!prev?.ok || salvez} onClick={aplicaComanda} style={{ ...btn, border: 'none', padding: '10px 16px', background: prev?.ok ? 'linear-gradient(135deg,#16A34A,#15803D)' : 'rgba(255,255,255,0.06)', color: prev?.ok ? '#fff' : C.dim, cursor: prev?.ok ? 'pointer' : 'default' }}>Aplică</button>
          </div>
          {prev && <div data-comanda-prev style={{ marginTop: 8, fontSize: 12.5, fontWeight: 600, color: prev.ok ? C.acc : C.warn }}>{prev.ok ? `→ ${prev.descriere}` : prev.eroare}</div>}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {COMENZI_RAPIDE.map(c => <button key={c} data-preset onClick={() => setCmd(c)} style={{ ...btn, fontSize: 11.5, padding: '5px 10px', fontWeight: 500, color: C.vio, borderColor: 'rgba(167,139,250,0.3)', background: 'rgba(167,139,250,0.07)', whiteSpace: 'normal', textAlign: 'left' }}>{c}</button>)}
          </div>
          <div style={{ fontSize: 11, color: C.faint, marginTop: 8 }}>Înțelege: scade / crește · cu X% sau X lei · „setează 400 lei” (preț fix) · azi, mâine, weekendul acesta / viitor, săptămâna aceasta / viitoare, luna aceasta / viitoare, următoarele N zile, 24.12, 24.12–26.12, 24–26 decembrie · codurile apartamentelor (ex. HD02, C64) sau toate.</div>
          {ajActive.length > 0 && <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={lbl}>Ajustări active ({ajActive.length}) — se adună peste prețul de bază și strategii</span>
            {ajActive.map(a => <div key={a.id} data-ajustare style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 9, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.02)', fontSize: 12.5, flexWrap: 'wrap' }}>
              <b style={{ color: a.valoare < 0 && a.tip !== 'fix' ? C.ok : C.warn, fontFamily: 'monospace' }}>{valTxt(a)}</b>
              <span style={{ color: C.text }}>{a.de_la === a.pana_la ? zz(a.de_la) : `${zz(a.de_la)} – ${zz(a.pana_la)}`}</span>
              <span style={{ color: C.dim }}>· {numeApt(a.apt)}</span>
              <span style={{ color: C.faint, flex: '1 1 120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.sursa === 'comanda' ? `„${a.nume}”` : `📅 ${a.nume}`}</span>
              <button data-sterge-ajustare onClick={() => stergeAj(a.id)} title="Anulează" style={{ ...btn, padding: '3px 9px', color: C.err, borderColor: 'rgba(248,113,113,0.3)' }}>✕</button>
            </div>)}
          </div>}
        </Card>

        {/* 5b · GRILA PRETURI - editare directa pe apartament si zi */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>✏️ Grilă prețuri — editează direct pe apartament și zi</div>
              <div style={sub}>Apasă pe un preț, scrie-l și Enter: se salvează imediat și devine prețul final al acelei nopți (regulile smart nu-l mai schimbă). Golești câmpul ca să revii la prețul calculat. Galben = pus de mână.</div></div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {([['net', 'Încasat'], ...CANALE.map(c => [c.k, c.nume])] as [string, string][]).map(([k, n]) => <button key={k} data-gr-canal={k} onClick={() => setGrCanal(k as any)} style={{ ...btn, padding: '4px 10px', fontSize: 12, borderColor: grCanal === k ? '#7BC8FF' : C.line, background: grCanal === k ? 'rgba(77,163,255,0.15)' : 'transparent' }}>{n}</button>)}
            </div>
          </div>
          {(() => {
            const de = plusZile(azi, grDe), zileGr = Array.from({ length: grZile }, (_, i) => plusZile(de, i))
            const canalS = grCanal === 'net' ? null : set.canale[grCanal]
            const afis = (net: number) => canalS ? pretLista(net, canalS) : Math.round(net)
            const randuri = apts.map(a => ({ a, z: calculeazaZile({ aptId: a.id, t: tarifCalc(a), set, rez, blocari: bl, azi, de, zile: grZile }) }))
            const salveazaCel = async (a: Apt, zi: string, txt: string) => {
              setGrEdit(null)
              const v = txt.trim() === '' ? null : Number(txt.replace(',', '.'))
              if (v != null && !(v > 0)) return
              const vechi = pretManual(set, a.id, zi)
              const net = v == null ? null : canalS ? netPentruLista(v, canalS) : Math.round(v)
              if (net === vechi) return
              await salveaza(setPretManual(set, a.id, zi, net), net == null ? `${a.nota || scurt(a.nume)} · ${zz(zi)}: revenit la prețul calculat ✓` : `${a.nota || scurt(a.nume)} · ${zz(zi)}: ${net} lei încasat${canalS ? ` (${v} pe ${CANALE.find(c => c.k === grCanal)?.nume})` : ''} ✓`)
            }
            const nMan = set.ajustari.filter(x => x.sursa === 'manual' && x.pana_la >= azi).length
            return <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 8px', flexWrap: 'wrap' }}>
                <button data-gr-prev disabled={grDe <= 0} onClick={() => setGrDe(d => Math.max(0, d - grZile))} style={{ ...btn, padding: '4px 10px', opacity: grDe <= 0 ? 0.4 : 1 }}>‹</button>
                <b data-gr-interval style={{ fontSize: 13, color: C.text }}>{zz(zileGr[0])} – {zz(zileGr[zileGr.length - 1])}</b>
                <button data-gr-next disabled={grDe >= 350} onClick={() => setGrDe(d => Math.min(351, d + grZile))} style={{ ...btn, padding: '4px 10px' }}>›</button>
                {grDe > 0 && <button onClick={() => setGrDe(0)} style={{ ...btn, padding: '4px 10px', fontSize: 12 }}>Azi</button>}
                <span style={{ flex: 1 }} />
                {[7, 14, 30].map(n => <button key={n} data-gr-zile={n} onClick={() => setGrZile(n)} style={{ ...btn, padding: '4px 9px', fontSize: 12, borderColor: grZile === n ? '#7BC8FF' : C.line }}>{n} zile</button>)}
              </div>
              <div style={{ overflowX: 'auto', border: `1px solid ${C.line}`, borderRadius: 10 }}>
                <table data-grila-preturi style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 12, minWidth: '100%' }}>
                  <thead><tr>
                    <th style={{ position: 'sticky', left: 0, zIndex: 2, background: '#0B1626', padding: '6px 8px', textAlign: 'left', color: C.faint, fontSize: 11 }}>Apt.</th>
                    {zileGr.map(z => { const d = ziSapt(z); return <th key={z} style={{ padding: '5px 2px', minWidth: 52, color: d === 5 || d === 6 ? C.warn : C.faint, fontSize: 10.5, fontWeight: 700, whiteSpace: 'nowrap', borderLeft: `1px solid ${C.line}` }}>{ZS[d]}<br />{zz(z)}</th> })}
                  </tr></thead>
                  <tbody>{randuri.map(({ a, z }) => (
                    <tr key={a.id} data-gr-apt={a.nota || scurt(a.nume)}>
                      <td style={{ position: 'sticky', left: 0, zIndex: 1, background: '#0B1626', padding: '4px 8px', fontWeight: 700, color: C.text, whiteSpace: 'nowrap', borderTop: `1px solid ${C.line}` }} title={scurt(a.nume)}>{a.nota || scurt(a.nume).slice(0, 12)}</td>
                      {z.map(d => { const k = a.id + '|' + d.zi, man = pretManual(set, a.id, d.zi) != null, ed = grEdit === k
                        return <td key={d.zi} data-gr-cel={`${a.nota || scurt(a.nume)}|${d.zi}`} data-manual={man ? 'da' : 'nu'} onClick={() => { if (!ed) setGrEdit(k) }}
                          title={d.stare !== 'liber' ? (d.stare === 'ocupat' ? 'Ocupat' : d.motivBlocare || 'Blocat') : d.motive.join(' · ') || 'Prețul de bază'}
                          style={{ padding: 2, textAlign: 'center', borderTop: `1px solid ${C.line}`, borderLeft: `1px solid ${C.line}`, cursor: 'pointer', background: man ? 'rgba(251,191,36,0.12)' : d.stare === 'ocupat' ? 'rgba(77,163,255,0.08)' : d.stare === 'blocat' ? 'rgba(245,158,11,0.06)' : 'transparent' }}>
                          {ed ? <input data-gr-input autoFocus type="number" inputMode="numeric" defaultValue={d.net > 0 ? afis(d.net) : ''}
                              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setGrEdit(null) } }}
                              onBlur={e => { if (grEdit === k) salveazaCel(a, d.zi, e.target.value) }}
                              style={{ width: 52, padding: '4px 2px', fontSize: 12, textAlign: 'center', borderRadius: 6, border: '1px solid #7BC8FF', background: '#0A1424', color: C.text, MozAppearance: 'textfield' as any }} />
                            : <div style={{ padding: '4px 0', fontVariantNumeric: 'tabular-nums', fontWeight: man ? 800 : 600, color: man ? C.warn : d.stare === 'liber' ? C.text : C.faint }}>
                                {d.net > 0 ? afis(d.net) : <span style={{ color: C.faint }}>—</span>}
                                {d.stare !== 'liber' && <div style={{ fontSize: 9, color: d.stare === 'ocupat' ? '#7BC8FF' : C.warn }}>{d.stare === 'ocupat' ? 'ocupat' : (d.motivBlocare || 'blocat').slice(0, 2)}</div>}
                              </div>}
                        </td> })}
                    </tr>))}</tbody>
                </table>
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11, color: C.faint, marginTop: 8 }}>
                <span>Valori: {grCanal === 'net' ? 'cât încasezi pe noapte' : `prețul afișat pe ${CANALE.find(c => c.k === grCanal)?.nume} (scrii prețul de listă, se salvează încasatul)`}</span>
                <span><b style={{ color: C.warn }}>■</b> pus de mână</span><span><b style={{ color: '#7BC8FF' }}>■</b> ocupat</span>
                {nMan > 0 && <button data-gr-sterge-toate onClick={() => salveaza({ ...set, ajustari: set.ajustari.filter(x => x.sursa !== 'manual') }, 'Prețurile puse de mână au fost șterse ✓')} style={{ ...btn, padding: '3px 9px', fontSize: 11, color: C.err, borderColor: 'rgba(248,113,113,0.3)' }}>✕ Șterge toate prețurile puse de mână ({nMan})</button>}
              </div>
            </>
          })()}
        </Card>

        </>}
        {tab === 'reguli' && <>
        {/* 5 · PERIOADE SPECIALE */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>📅 Perioade speciale (o singură dată)</div><div style={sub}>Pentru o perioadă anume: un procent, o sumă, un preț fix sau un <b>preț de bază</b> (ex. VM07 decembrie – februarie 250 lei pe Booking; zilele săptămânii, zilele cu cerere și celelalte strategii se aplică peste el), plus minim de nopți.</div></div>
            {!perForm && <button data-adauga-perioada style={btn} onClick={() => { setPerSemn(1); setPerForm({ nume: '', de_la: azi, pana_la: azi, apt: 'toate', tip: 'procent', valoare: 20, minNopti: null, sursa: 'perioada' }) }}>+ Adaugă perioadă</button>}
          </div>
          {perForm && <div data-perioada-form style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, padding: 12, borderRadius: 10, border: '1px solid rgba(167,139,250,0.35)', background: 'rgba(167,139,250,0.05)', marginBottom: 10 }}>
            <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Nume</span><input data-per-nume value={perForm.nume} onChange={e => setPerForm(f => f && { ...f, nume: e.target.value })} placeholder="ex. Revelion, Untold, Paște" style={inp} /></label>
            <label><span style={lbl}>De la (prima noapte)</span><input type="date" value={perForm.de_la} onChange={e => setPerForm(f => f && { ...f, de_la: e.target.value })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Până la (ultima noapte)</span><input type="date" value={perForm.pana_la} min={perForm.de_la} onChange={e => setPerForm(f => f && { ...f, pana_la: e.target.value })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Apartament</span><select value={perForm.apt} onChange={e => setPerForm(f => f && { ...f, apt: e.target.value })} style={inp}><option value="toate">Toate</option>{apts.map(a => <option key={a.id} value={a.id}>{a.nota} · {scurt(a.nume)}</option>)}</select></label>
            {(() => { const can = CANALE.find(c => c.k === set.trimis5sd)?.nume || 'Booking', rel = perForm.tip === 'procent' || perForm.tip === 'suma'
              const seg = (on: boolean, cul: string): React.CSSProperties => ({ ...btn, flex: '1 1 auto', padding: '7px 10px', borderColor: on ? cul : C.line, background: on ? `${cul}22` : 'rgba(255,255,255,0.03)', color: on ? '#fff' : C.dim })
              const mod = rel ? (perSemn > 0 ? 'plus' : 'minus') : perForm.tip
              const alege = (m: string) => { if (m === 'plus' || m === 'minus') { setPerSemn(m === 'plus' ? 1 : -1); if (!rel) setPerForm(f => f && { ...f, tip: 'procent', valoare: 10 }) } else setPerForm(f => f && { ...f, tip: m as Ajustare['tip'], valoare: f.tip === m ? f.valoare : 0 }) }
              const v = Math.abs(perForm.valoare || 0), mn = Number(perForm.minNopti) || 0
              const rezumat = !v ? 'Scrie valoarea.' : rel ? `Prețul calculat normal (cu weekend, zile cu cerere etc.) ${perSemn > 0 ? 'crește' : 'scade'} cu ${v}${perForm.tip === 'procent' ? '%' : ' lei / noapte'}.`
                : perForm.tip === 'fix' ? `Încasăm exact ${v} lei / noapte (după comisionul platformei; pe ${can} apare mai mult).` : `Prețul de pornire pe ${can} devine ${v} lei; weekendul, zilele cu cerere, golurile și ultimul minut se aplică peste.`
              return <>
                <div style={{ gridColumn: '1 / -1' }}><span style={lbl}>Ce face cu prețul</span>
                  <div data-per-mod style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" data-per-mod-plus aria-pressed={mod === 'plus'} onClick={() => alege('plus')} style={seg(mod === 'plus', '#F59E0B')}>＋ Crește</button>
                    <button type="button" data-per-mod-minus aria-pressed={mod === 'minus'} onClick={() => alege('minus')} style={seg(mod === 'minus', '#22C55E')}>− Scade</button>
                    <button type="button" data-per-mod-fix aria-pressed={mod === 'fix'} onClick={() => alege('fix')} style={seg(mod === 'fix', '#7C9BFF')}>= Preț exact (încasat)</button>
                    <button type="button" data-per-mod-baza aria-pressed={mod === 'baza'} onClick={() => alege('baza')} style={seg(mod === 'baza', '#A78BFA')}>Preț de pornire pe {can}</button>
                  </div></div>
                {rel && <div><span style={lbl}>În</span>
                  <div data-per-unit style={{ display: 'flex', gap: 6 }}>
                    <button type="button" data-per-unit-procent aria-pressed={perForm.tip === 'procent'} onClick={() => setPerForm(f => f && { ...f, tip: 'procent' })} style={seg(perForm.tip === 'procent', '#7C9BFF')}>%</button>
                    <button type="button" data-per-unit-lei aria-pressed={perForm.tip === 'suma'} onClick={() => setPerForm(f => f && { ...f, tip: 'suma' })} style={seg(perForm.tip === 'suma', '#7C9BFF')}>lei</button>
                  </div></div>}
                <label><span style={lbl}>{rel ? `Cu cât ${perSemn > 0 ? 'crește' : 'scade'}` : perForm.tip === 'fix' ? 'Încasat / noapte' : `Pe ${can} / noapte`}</span><Num data="per-valoare" v={perForm.valoare ? Math.abs(perForm.valoare) : null} ph="0" suf={perForm.tip === 'procent' ? '%' : 'lei'} on={n => setPerForm(f => f && { ...f, valoare: Math.abs(n ?? 0) })} /></label>
                <label><span style={{ ...lbl, color: C.text, fontWeight: 600 }}>Minim nopți în perioadă</span><Num data="per-min" v={perForm.minNopti ?? null} ph="fără minim" on={n => setPerForm(f => f && { ...f, minNopti: n && n > 0 ? Math.round(n) : null })} /></label>
                <div data-per-rezumat style={{ gridColumn: '1 / -1', fontSize: 12, color: C.dim, lineHeight: 1.45 }}>{rezumat}{mn > 1 ? <b style={{ color: C.warn }}> Minim {mn} nopți.</b> : ' Fără minim de nopți.'}</div>
              </> })()}
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
              <button style={btn} onClick={() => setPerForm(null)}>Renunță</button>
              <button data-salveaza-perioada disabled={!perForm.nume.trim() || perForm.pana_la < perForm.de_la || !(Math.abs(perForm.valoare) > 0)} onClick={async () => { const val = Math.abs(perForm.valoare) * (perForm.tip === 'procent' || perForm.tip === 'suma' ? perSemn : 1); if (await salveaza({ ...set, ajustari: [...set.ajustari, { ...perForm, valoare: val, nume: perForm.nume.trim(), id: nou(), creat_la: new Date().toISOString() }] }, 'Perioada a fost adăugată ✓')) setPerForm(null) }}
                style={{ ...btn, border: 'none', background: 'linear-gradient(135deg,#7C3AED,#6D28D9)', color: '#fff', opacity: !perForm.nume.trim() || perForm.pana_la < perForm.de_la || !(Math.abs(perForm.valoare) > 0) ? 0.5 : 1 }}>Salvează perioada</button>
            </div>
          </div>}
          {!set.ajustari.some(a => a.sursa !== 'comanda' && a.sursa !== 'manual' && a.pana_la >= azi) && !perForm && <div style={{ fontSize: 12.5, color: C.faint }}>Nicio perioadă specială. Ajustările din comenzile rapide apar sus, la „Comandă rapidă”.</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {set.ajustari.filter(a => a.sursa !== 'comanda' && a.sursa !== 'manual' && a.pana_la >= azi).sort((a, b) => a.de_la.localeCompare(b.de_la)).map(a => <div key={a.id} data-perioada style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 9, border: `1px solid ${C.line}`, fontSize: 12.5, flexWrap: 'wrap' }}>
              <b style={{ color: C.text }}>{a.nume}</b><span style={{ color: C.dim }}>{zz(a.de_la)} – {zz(a.pana_la)} · {numeApt(a.apt)}</span>
              <b style={{ color: C.warn, fontFamily: 'monospace' }}>{valTxt(a)}</b>{a.minNopti ? <span style={{ color: C.dim }}>· min {a.minNopti} nopți</span> : null}
              <button onClick={() => stergeAj(a.id)} style={{ ...btn, padding: '3px 9px', marginLeft: 'auto', color: C.err, borderColor: 'rgba(248,113,113,0.3)' }}>✕</button>
            </div>)}
          </div>
        </Card>

        {/* 4 · STRATEGII SMART */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🧠 Strategii smart</div>
          <div style={sub}>Se aplică singure pe fiecare zi, la toate apartamentele. Reducerile nu coboară niciodată sub „Minim”.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {([
              ['zileSapt', 'Preț pe zilele săptămânii', <span style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                <span>Fiecare noapte are procentul ei față de prețul de bază — crescător de duminică spre sâmbătă:</span>
                <span data-curba style={{ display: 'grid', gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: 5, maxWidth: 520 }}>
                  {[0, 1, 2, 3, 4, 5, 6].map(i => <label key={i} style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'stretch', minWidth: 0 }}>
                    <span style={{ fontSize: 10.5, color: i >= 5 ? C.warn : C.dim, textAlign: 'center', fontWeight: 700 }}>{ZILE_SAPT[i].slice(0, 2)}</span>
                    <input data-curba-zi={i} type="number" value={sm.zileSapt.procente[i]} onChange={e => setSet(s => { const pr = [...s.smart.zileSapt.procente]; pr[i] = Number(e.target.value) || 0; return { ...s, smart: { ...s.smart, zileSapt: { ...s.smart.zileSapt, procente: pr } } } })} className="curba-inp" style={{ ...inp, padding: '6px 0', textAlign: 'center', fontSize: 12.5, minWidth: 0 }} />
                    <span style={{ fontSize: 10, color: C.faint, textAlign: 'center' }}>{Math.round(300 * (1 + (sm.zileSapt.procente[i] || 0) / 100))}</span>
                  </label>)}
                </span>
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: C.faint }}>% față de bază · dedesubt: exemplu la 300 lei ·</span>
                  {([['Crescător Du→Sâ', [0, 2, 4, 6, 8, 20, 25]], ['Crescător accentuat', [0, 3, 6, 9, 12, 30, 35]], ['Doar vineri + sâmbătă', [0, 0, 0, 0, 0, 15, 15]]] as [string, number[]][]).map(([n, v]) =>
                    <button key={n} type="button" data-curba-preset onClick={() => setSet(s => ({ ...s, smart: { ...s.smart, zileSapt: { ...s.smart.zileSapt, procente: [...v] } } }))} style={{ ...btn, padding: '3px 9px', fontSize: 11, fontWeight: 500 }}>{n}</button>)}
                </span>
              </span>],
              ['departe', 'Calendar deschis tot anul — rezervări din timp', (() => { const [a, b] = fereastraDeparte(azi, sm.departe.deLa, sm.departe.luni), urm = fereastraDeparte(plusZile(azi.slice(0, 7) + '-01', 32), sm.departe.deLa, sm.departe.luni)
                const luna = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('ro-RO', { month: 'long', year: 'numeric' })
                return <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>Lunile de peste <Num data="departe-dela" w={64} v={sm.departe.deLa} on={n => setSet(s => ({ ...s, smart: { ...s.smart, departe: { ...s.smart.departe, deLa: Math.max(0, Math.min(11, n ?? 0)) } } }))} /> luni, timp de <Num data="departe-luni" w={64} v={sm.departe.luni} on={n => setSet(s => ({ ...s, smart: { ...s.smart, departe: { ...s.smart.departe, luni: Math.max(1, Math.min(12, n ?? 1)) } } }))} /> luni: preț <Num data="departe-procent" w={78} v={sm.departe.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, departe: { ...s.smart.departe, procent: n ?? 0 } } }))} /> mai mare și minim <Num data="departe-min" w={64} v={sm.departe.minNopti} on={n => setSet(s => ({ ...s, smart: { ...s.smart, departe: { ...s.smart.departe, minNopti: Math.max(1, n ?? 1) } } }))} /> nopți</span>
                  <span data-departe-acum style={{ color: C.acc, fontWeight: 600 }}>Acum: {luna(a)} – {luna(b)} · din {new Date(azi.slice(0, 7) + '-01T12:00:00').getMonth() === 11 ? 'ianuarie' : new Date(plusZile(azi.slice(0, 7) + '-01', 32) + 'T12:00:00').toLocaleDateString('ro-RO', { month: 'long' })} trece singur pe {luna(urm[0])} – {luna(urm[1])}</span>
                  <span style={{ fontSize: 11.5, color: C.faint }}>Prețurile și disponibilitatea se calculează pentru 12 luni înainte, deci calendarul rămâne mereu deschis. Minimul de nopți oprește rezervările de o singură noapte departe în viitor; golurile scurte dintre rezervări rămân rezervabile (regula „Goluri”).</span>
                </span> })()],
              ['ocupare', 'Cerere mare', <>Când luna e ocupată peste <Num w={78} v={sm.ocupare.prag} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ocupare: { ...s.smart.ocupare, prag: n ?? 0 } } }))} />, nopțile rămase cresc cu <Num w={78} v={sm.ocupare.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ocupare: { ...s.smart.ocupare, procent: n ?? 0 } } }))} /></>],
              ['ultimulMinut', 'Ultimul minut', <>Nopțile încă libere în următoarele <Num w={70} v={sm.ultimulMinut.zile} on={n => setSet(s => ({ ...s, smart: { ...s.smart, ultimulMinut: { ...s.smart.ultimulMinut, zile: n ?? 0 } } }))} /> zile scad cu <Num w={78} v={sm.ultimulMinut.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ultimulMinut: { ...s.smart.ultimulMinut, procent: n ?? 0 } } }))} /></>],
              ['gol', 'Goluri între rezervări', <>Goluri de până la <Num w={70} v={sm.gol.nopti} on={n => setSet(s => ({ ...s, smart: { ...s.smart, gol: { ...s.smart.gol, nopti: n ?? 0 } } }))} /> nopți scad cu <Num w={78} v={sm.gol.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, gol: { ...s.smart.gol, procent: n ?? 0 } } }))} />, iar minimul de nopți devine cât golul</>],
            ] as [keyof SetariTarife['smart'], string, React.ReactNode][]).map(([k, titlu, txt]) => { const r = (sm as any)[k] as { activ: boolean }; return (
              <div key={k} data-strategie={k} className="strat-rand" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, border: `1px solid ${r.activ ? 'rgba(74,222,128,0.25)' : C.line}`, background: r.activ ? 'rgba(22,163,74,0.05)' : 'transparent', opacity: r.activ ? 1 : 0.65 }}>
                <Comutator data={k} on={r.activ} set={v => setSet(s => ({ ...s, smart: { ...s.smart, [k]: { ...(s.smart as any)[k], activ: v } } }))} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{titlu}</div>
                  <div style={{ fontSize: 12.5, color: C.dim, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>{txt}</div>
                </div>
              </div>) })}
            <div style={{ padding: '10px 12px', borderRadius: 10, border: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>💰 Acoperirea cheltuielilor</div>
              <div style={{ fontSize: 12.5, color: C.dim, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                Calculez cu o ocupare realistă de <Num data="ocupare-tinta" w={78} v={sm.ocupareTinta} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ocupareTinta: Math.max(1, Math.min(100, n ?? 1)) } }))} /> și un profit dorit de <Num data="profit" w={78} v={sm.profit} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, profit: n ?? 0 } }))} />
              </div>
              <div style={{ fontSize: 11.5, color: C.faint, marginTop: 6, lineHeight: 1.5 }}>Prag de acoperire = cost lunar ÷ (30 × ocupare). Ex. 4.500 lei/lună la {sm.ocupareTinta}% → {prag(4500, sm.ocupareTinta)} lei pe noapte vândută ca să nu pierzi; recomandat (cu profit {sm.profit}%) → {recomandat(4500, sm)} lei. Folosește-l ca minim și ca reper.</div>
            </div>
          </div>
        </Card>

        {/* 5a · ZILE CU CERERE MARE (se repeta anual) */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>🔥 Zile cu cerere mare în Iași — în fiecare an</div><div style={sub}>Se repetă singure an de an (Paștele se calculează pentru fiecare an). Se adaugă peste prețul zilei din săptămână; dacă se suprapun două, contează cea mai mare.</div></div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {ZILE_IASI.some(z => !(set.zileCerere || []).some(x => x.nume === z.nume)) && <button data-adauga-iasi style={{ ...btn, color: C.warn, borderColor: 'rgba(251,191,36,0.4)' }} onClick={() => setSet(s => ({ ...s, zileCerere: [...(s.zileCerere || []), ...ZILE_IASI.filter(z => !(s.zileCerere || []).some(x => x.nume === z.nume)).map(z => ({ ...z, id: nou() }))] }))}>+ Zilele cunoscute din Iași</button>}
              {!zcForm && <button data-adauga-zi-cerere style={btn} onClick={() => setZcForm({ nume: '', tip: 'data', de: '', pana: '', procent: 30, minNopti: 2, activ: true })}>+ Zi / eveniment</button>}
            </div>
          </div>
          {zcForm && <div data-zc-form style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 10, padding: 12, borderRadius: 10, border: '1px solid rgba(251,191,36,0.35)', background: 'rgba(245,158,11,0.05)', marginBottom: 10 }}>
            <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Nume</span><input data-zc-nume value={zcForm.nume} onChange={e => setZcForm(f => f && { ...f, nume: e.target.value })} placeholder="ex. Festivitatea de absolvire, concert Sala Polivalentă" style={inp} /></label>
            <label><span style={lbl}>Prima noapte (zi.lună)</span><input data-zc-de type="date" value={zcForm.de ? `${azi.slice(0, 4)}-${zcForm.de}` : ''} onChange={e => setZcForm(f => f && { ...f, de: e.target.value.slice(5), pana: f.pana || e.target.value.slice(5) })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Ultima noapte</span><input data-zc-pana type="date" value={zcForm.pana ? `${azi.slice(0, 4)}-${zcForm.pana}` : ''} onChange={e => setZcForm(f => f && { ...f, pana: e.target.value.slice(5) })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Preț mai mare cu</span><Num data="zc-procent" v={zcForm.procent} suf="%" on={n => setZcForm(f => f && { ...f, procent: n ?? 0 })} /></label>
            <label><span style={lbl}>Min. nopți</span><Num v={zcForm.minNopti ?? null} on={n => setZcForm(f => f && { ...f, minNopti: n })} /></label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={btn} onClick={() => setZcForm(null)}>Renunță</button>
              <button data-zc-salveaza disabled={!zcForm.nume.trim() || !zcForm.de || !zcForm.pana} onClick={() => { setSet(s => ({ ...s, zileCerere: [...(s.zileCerere || []), { ...zcForm, nume: zcForm.nume.trim(), id: nou() }] })); setZcForm(null) }} style={{ ...btn, border: 'none', background: 'linear-gradient(135deg,#D97706,#B45309)', color: '#fff', opacity: !zcForm.nume.trim() || !zcForm.de || !zcForm.pana ? 0.5 : 1 }}>Adaugă</button>
              <span style={{ fontSize: 11, color: C.faint }}>Contează doar ziua și luna — se repetă în fiecare an. Apoi apasă „Salvează modificările” sus.</span>
            </div>
          </div>}
          {!(set.zileCerere || []).length && !zcForm && <div style={{ fontSize: 12.5, color: C.faint }}>Nicio zi adăugată. Apasă „Zilele cunoscute din Iași” (Revelion, Crăciun, Paște, Sf. Parascheva, 1 Decembrie, 1 Mai) și ajustează procentele, apoi adaugă evenimentele care se schimbă de la an la an (absolviri, concerte, festivaluri).</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(set.zileCerere || []).map(z => { const [a, b] = urmatoareaCerere(z, azi); return <div key={z.id} data-zi-cerere style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 9, border: `1px solid ${z.activ ? 'rgba(251,191,36,0.3)' : C.line}`, fontSize: 12.5, flexWrap: 'wrap', opacity: z.activ ? 1 : 0.55 }}>
              <Comutator on={z.activ} set={v => setSet(s => ({ ...s, zileCerere: s.zileCerere.map(x => x.id === z.id ? { ...x, activ: v } : x) }))} />
              <b style={{ color: C.text, flex: '1 1 160px' }}>{z.nume}</b>
              <span style={{ color: C.dim }}>următoarea: {a === b ? zz(a) : `${zz(a)} – ${zz(b)}`}.{b.slice(0, 4)}</span>
              <Num data="zc-proc" w={82} v={z.procent} suf="%" on={n => setSet(s => ({ ...s, zileCerere: s.zileCerere.map(x => x.id === z.id ? { ...x, procent: n ?? 0 } : x) }))} />
              <span style={{ color: C.dim, display: 'flex', alignItems: 'center', gap: 4 }}>min <Num w={56} v={z.minNopti ?? null} ph="—" on={n => setSet(s => ({ ...s, zileCerere: s.zileCerere.map(x => x.id === z.id ? { ...x, minNopti: n } : x) }))} /> nopți</span>
              <button data-sterge-zc onClick={() => setSet(s => ({ ...s, zileCerere: s.zileCerere.filter(x => x.id !== z.id) }))} style={{ ...btn, padding: '3px 9px', color: C.err, borderColor: 'rgba(248,113,113,0.3)' }}>✕</button>
            </div> })}
          </div>
        </Card>


        </>}
        {tab === 'calendar' && <>
        {/* 6 · CALENDAR PRETURI */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>🗓 Prețurile pe zile — următoarele 12 luni</div><div style={sub}>Prețul încasat pe fiecare noapte după toate regulile; dedesubt, cât apare pe Booking. Apasă pe o zi ca să vezi de ce.{nesalvat ? ' (include modificările nesalvate)' : ''}</div></div>
            <select data-apt-cal value={aptCal} onChange={e => { setAptCal(e.target.value); setZiSel(null) }} style={{ ...inp, width: 'auto', minWidth: 200 }}>{apts.map(a => <option key={a.id} value={a.id}>{a.nota} · {scurt(a.nume)}</option>)}</select>
          </div>
          {aptC && !zileCal.length && <div style={{ fontSize: 12.5, color: C.faint }}>Setează „Vreau să încasez” pentru {aptC.nota} ca să vezi calendarul.</div>}
          {zileCal.length > 0 && (() => { const d0 = new Date(azi.slice(0, 7) + '-01T12:00:00Z'); d0.setUTCMonth(d0.getUTCMonth() + lunaCal); const lk = d0.toISOString().slice(0, 7)
            const zl = zileCal.filter(d => d.zi.startsWith(lk)), libere = zl.filter(d => d.stare === 'liber'), med = libere.length ? Math.round(libere.reduce((x, d) => x + d.net, 0) / libere.length) : 0
            return <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <button data-luna-prev disabled={lunaCal <= 0} onClick={() => { setLunaCal(l => l - 1); setZiSel(null) }} style={{ ...btn, padding: '4px 10px', opacity: lunaCal <= 0 ? 0.4 : 1 }}>‹</button>
              <b data-luna-cal style={{ fontSize: 14, color: C.text, minWidth: 130, textAlign: 'center', textTransform: 'capitalize' }}>{d0.toLocaleDateString('ro-RO', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
              <button data-luna-next disabled={lunaCal >= 12} onClick={() => { setLunaCal(l => l + 1); setZiSel(null) }} style={{ ...btn, padding: '4px 10px', opacity: lunaCal >= 12 ? 0.4 : 1 }}>›</button>
              <span style={{ fontSize: 12, color: C.dim }}>{libere.length} nopți libere{med ? ` · media ${med} lei încasat` : ''}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: 4 }}>
              {ZS.slice(1).concat(ZS[0]).map(z => <div key={z} style={{ fontSize: 10.5, color: C.faint, textAlign: 'center', fontWeight: 700 }}>{z}</div>)}
              {zl.length > 0 && Array.from({ length: (ziSapt(zl[0].zi) + 6) % 7 }, (_, i) => <div key={'g' + i} />)}
              {zl.map(d => { const bk = pretLista(d.net, set.canale.booking), sel = ziSel?.zi === d.zi, schimbat = d.motive.length > 0
                const bg = d.stare === 'ocupat' ? 'rgba(77,163,255,0.10)' : d.stare === 'blocat' ? 'rgba(245,158,11,0.10)' : 'rgba(255,255,255,0.025)'
                return <button key={d.zi} data-zi-pret={d.zi} data-stare={d.stare} onClick={() => setZiSel(sel ? null : d)} style={{ padding: '5px 2px', borderRadius: 7, border: `1px solid ${sel ? '#7BC8FF' : d.stare === 'blocat' ? 'rgba(251,191,36,0.35)' : C.line}`, background: bg, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, minWidth: 0, color: C.text }}>
                  <span style={{ fontSize: 10, color: d.zi === azi ? C.ok : C.faint, fontWeight: 700 }}>{zz(d.zi)}</span>
                  {d.stare === 'ocupat' ? <span style={{ fontSize: 11, color: '#7BC8FF' }}>ocupat</span> : d.stare === 'blocat' ? <span style={{ fontSize: 11, color: C.warn }}>{(d.motivBlocare || 'blocat').slice(0, 2)}</span>
                    : <><b style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: schimbat ? (d.motive.some(m => /−|-\d|Nu coboară/.test(m)) && !d.motive.some(m => /\+/.test(m)) ? C.ok : C.warn) : C.text }}>{d.net}</b><span style={{ fontSize: 9.5, color: C.faint, fontVariantNumeric: 'tabular-nums' }}>B {bk}{d.minNopti > 1 ? <b style={{ color: C.vio, marginLeft: 3 }}>{d.minNopti}n</b> : null}</span></>}
                </button> })}
            </div>
            {ziSel && <div data-zi-detalii style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(123,200,255,0.3)', background: 'rgba(77,163,255,0.06)', fontSize: 12.5, color: C.text, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>{new Date(ziSel.zi + 'T12:00:00').toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' })} — {ziSel.stare === 'ocupat' ? 'ocupat (are rezervare)' : ziSel.stare === 'blocat' ? `blocat: ${ziSel.motivBlocare || ''}` : 'liber'}</b>
              <span>Încasat: <b>{lei(ziSel.net)}</b> · {CANALE.map(({ k, nume }) => `${nume}: ${pretLista(ziSel.net, set.canale[k])}`).join(' · ')} · min. {ziSel.minNopti} {ziSel.minNopti === 1 ? 'noapte' : 'nopți'}</span>
              <span style={{ color: C.dim }}>{ziSel.motive.length ? ziSel.motive.join(' · ') : `Prețul de bază (${lei(Number(tarifCalc(aptC!).pret))}), fără ajustări`}</span>
              {ziSel.stare === 'blocat' && <a href="/calendar" style={{ color: C.acc, fontSize: 12 }}>Vezi / eliberează în Calendar →</a>}
            </div>}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11, color: C.faint, marginTop: 8 }}>
              <span><b style={{ color: C.warn }}>■</b> mai scump decât baza</span><span><b style={{ color: C.ok }}>■</b> redus</span><span><b style={{ color: '#7BC8FF' }}>■</b> ocupat</span><span><b style={{ color: C.warn }}>⏳🔧🔒</b> blocat (ținut temporar, mentenanță, proprietar)</span><span><b style={{ color: C.vio }}>2n</b> = minim 2 nopți</span>
            </div>
          </> })()}
        </Card>

        </>}
        {tab === 'platforme' && <>
        {/* 2 · PLATFORME */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🏷 Comisioane și reduceri pe platforme</div>
          <div style={sub}>Prețul de pe platformă e pus mai mare, astfel încât după comision și reducere (Genius, promoții, oferte mobile) să încasezi exact cât vrei.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10 }}>
            {CANALE.map(({ k, nume }) => { const c = set.canale[k]; return (
              <div key={k} data-canal={k} style={{ padding: 12, borderRadius: 10, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.02)' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 8 }}>{nume}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label><span style={lbl}>Comision</span><Num data={`com-${k}`} v={c.comision} suf="%" on={n => setSet(s => ({ ...s, canale: { ...s.canale, [k]: { ...s.canale[k], comision: Math.max(0, Math.min(60, n ?? 0)) } } }))} /></label>
                  <label><span style={lbl}>Reducere afișată</span><Num data={`red-${k}`} v={c.reducere} suf="%" on={n => setSet(s => ({ ...s, canale: { ...s.canale, [k]: { ...s.canale[k], reducere: Math.max(0, Math.min(60, n ?? 0)) } } }))} /></label>
                </div>
                <div style={{ fontSize: 12, color: C.dim, marginTop: 8 }}>Ca să încasezi {exemplu} lei → pui <b style={{ color: C.acc }}>{pretLista(exemplu, c)} lei</b></div>
              </div>) })}
          </div>
        </Card>

        {/* 7 · 5STARDESK - doua tarife (Update 332) */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🔌 Trimiterea spre Booking și Airbnb (5starDesk)</div>
          <div style={sub}>Fiecare salvare de aici (și din Calendar → Prețuri) pleacă singură spre 5starDesk în câteva secunde, plus totul în fiecare noapte la 03:30. Se trimit <b>două tarife</b> pe apartament, ca oaspetele să vadă același preț pe ambele platforme, iar tu să încasezi la fel:</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 10 }}>
            {([['STD', 'booking', 'Booking'], ['ABN', 'airbnb', 'Airbnb']] as const).map(([id, k, nume]) => <div key={id} data-tarif-plan={id} style={{ padding: 12, borderRadius: 10, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.02)', fontSize: 12.5, color: C.dim }}>
              <b style={{ color: C.text }}>{nume}</b> <span style={{ fontFamily: 'monospace' }}>(tarif {id})</span><br />
              încasat {exemplu} lei → pe {nume} se trimite <b style={{ color: C.acc }}>{pretLista(exemplu, set.canale[k])} lei</b>{set.canale[k].reducere ? <> → oaspetele vede <b style={{ color: C.text }}>{Math.round(pretLista(exemplu, set.canale[k]) * (1 - set.canale[k].reducere / 100))} lei</b> după reducerea de {set.canale[k].reducere}%</> : <> → oaspetele vede <b style={{ color: C.text }}>{pretLista(exemplu, set.canale[k])} lei</b></>}
            </div>)}
          </div>
          <div style={{ fontSize: 12, color: C.warn, marginTop: 10 }}>O singură dată în 5starDesk: la Conexiune PMS extern → mapare, leagă tariful <b>Airbnb</b> de „Airbnb (ABN)” și tariful <b>Booking</b> de „Booking (STD)”. Până faci asta, Airbnb primește tot prețul de Booking. Dacă Airbnb îi arată oaspetelui și o taxă de serviciu (comision împărțit), scrie la Airbnb comisionul tău real (~3%).</div>
          <a href="/pms-5stardesk" style={{ display: 'inline-block', fontSize: 12, color: C.acc, marginTop: 8 }}>Vezi exact ce se trimite →</a>
        </Card>
        </>}
      </div>
      <style>{`.curba-inp::-webkit-inner-spin-button,.curba-inp::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}.curba-inp{-moz-appearance:textfield}
      @media (max-width: 760px){ .strat-rand{ flex-direction: column; align-items: flex-start !important; } .strat-rand > div{ width: 100%; } .tarif-rand{ grid-template-columns: 1fr 1fr !important; } .tarif-rand > div:first-child, .tarif-rand > div:last-child{ grid-column: 1 / -1; } }`}</style>
    </div>
  )
}

'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { PageHeader } from '@/components/Layout'
import { Card } from '@/components/ui'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import {
  CHEIE_TARIFE, CANALE, IMPLICIT, COMENZI_RAPIDE, parseTarife, pretLista, prag, recomandat, minimEfectiv, calculeazaZile,
  parseazaComanda, plusZile, zz, ziSapt, type SetariTarife, type TarifApt, type Ajustare, type Canal, type ZiPret,
} from '@/lib/tarife'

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

  // ── comanda rapida
  const prev = useMemo(() => cmd.trim() ? parseazaComanda(cmd, apts, azi) : null, [cmd, apts, azi])
  async function aplicaComanda() {
    if (!prev || !prev.ok) return
    const creat = new Date().toISOString()
    const noi: Ajustare[] = prev.aj.apt === 'toate' ? [{ ...prev.aj, id: nou(), creat_la: creat }] : prev.apts.map(id => ({ ...prev.aj, apt: id, id: nou(), creat_la: creat }))
    if (await salveaza({ ...set, ajustari: [...set.ajustari, ...noi] }, `Aplicat: ${prev.descriere}`)) setCmd('')
  }
  const stergeAj = (id: string) => salveaza({ ...set, ajustari: set.ajustari.filter(a => a.id !== id) }, 'Șters ✓')
  const ajActive = set.ajustari.filter(a => a.pana_la >= azi).sort((a, b) => a.de_la.localeCompare(b.de_la))
  const numeApt = (id: string) => id === 'toate' ? 'toate locațiile' : (apts.find(a => a.id === id)?.nota || scurt(apts.find(a => a.id === id)?.nume || '?'))
  const valTxt = (a: Pick<Ajustare, 'tip' | 'valoare'>) => a.tip === 'fix' ? `${a.valoare} lei fix` : `${a.valoare > 0 ? '+' : '−'}${Math.abs(a.valoare)}${a.tip === 'procent' ? '%' : ' lei'}`

  // ── calendarul de preturi
  const aptC = apts.find(a => a.id === aptCal)
  const zileCal = useMemo(() => aptC && Number(tarif(aptC).pret) > 0 ? calculeazaZile({ aptId: aptC.id, t: tarif(aptC), set, rez, blocari: bl, azi, de: azi, zile: 60 }) : [],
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
                  {pret ? <div data-preturi-canale style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{CANALE.map(({ k, nume }) => <span key={k}>{nume.split(' ')[0]} <b style={{ color: C.text }}>{pretLista(pret, set.canale[k])}</b></span>)}</div> : <span style={{ color: C.faint }}>Scrie prețul ca să vezi prețurile pe platforme</span>}
                  {rc ? <div>Recomandat: <b style={{ color: C.vio }}>{rc} lei</b>{pret !== rc && <button data-foloseste-recomandat onClick={() => setApt(a.id, { pret: rc })} style={{ ...btn, padding: '2px 8px', fontSize: 11, marginLeft: 6 }}>Folosește</button>}</div> : null}
                </div>
              </div>) })}
          </div>
        </Card>

        {/* 4 · STRATEGII SMART */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🧠 Strategii smart</div>
          <div style={sub}>Se aplică singure pe fiecare zi, la toate apartamentele. Reducerile nu coboară niciodată sub „Minim”.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {([
              ['weekend', 'Weekend mai scump', <>Nopțile de vineri și sâmbătă <Num data="weekend" w={78} v={sm.weekend.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, weekend: { ...s.smart.weekend, procent: n ?? 0 } } }))} /> mai scumpe</>],
              ['ocupare', 'Cerere mare', <>Când luna e ocupată peste <Num w={78} v={sm.ocupare.prag} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ocupare: { ...s.smart.ocupare, prag: n ?? 0 } } }))} />, nopțile rămase cresc cu <Num w={78} v={sm.ocupare.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ocupare: { ...s.smart.ocupare, procent: n ?? 0 } } }))} /></>],
              ['ultimulMinut', 'Ultimul minut', <>Nopțile încă libere în următoarele <Num w={70} v={sm.ultimulMinut.zile} on={n => setSet(s => ({ ...s, smart: { ...s.smart, ultimulMinut: { ...s.smart.ultimulMinut, zile: n ?? 0 } } }))} /> zile scad cu <Num w={78} v={sm.ultimulMinut.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, ultimulMinut: { ...s.smart.ultimulMinut, procent: n ?? 0 } } }))} /></>],
              ['gol', 'Goluri între rezervări', <>Goluri de până la <Num w={70} v={sm.gol.nopti} on={n => setSet(s => ({ ...s, smart: { ...s.smart, gol: { ...s.smart.gol, nopti: n ?? 0 } } }))} /> nopți scad cu <Num w={78} v={sm.gol.procent} suf="%" on={n => setSet(s => ({ ...s, smart: { ...s.smart, gol: { ...s.smart.gol, procent: n ?? 0 } } }))} />, iar minimul de nopți devine cât golul</>],
            ] as [keyof SetariTarife['smart'], string, React.ReactNode][]).map(([k, titlu, txt]) => { const r = (sm as any)[k] as { activ: boolean }; return (
              <div key={k} data-strategie={k} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, border: `1px solid ${r.activ ? 'rgba(74,222,128,0.25)' : C.line}`, background: r.activ ? 'rgba(22,163,74,0.05)' : 'transparent', opacity: r.activ ? 1 : 0.65 }}>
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

        {/* 5 · PERIOADE SPECIALE */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>📅 Perioade speciale</div><div style={sub}>Sărbători, evenimente, concerte, sezon: un procent, o sumă sau un preț fix, plus minim de nopți.</div></div>
            {!perForm && <button data-adauga-perioada style={btn} onClick={() => setPerForm({ nume: '', de_la: azi, pana_la: azi, apt: 'toate', tip: 'procent', valoare: 20, minNopti: null, sursa: 'perioada' })}>+ Adaugă perioadă</button>}
          </div>
          {perForm && <div data-perioada-form style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, padding: 12, borderRadius: 10, border: '1px solid rgba(167,139,250,0.35)', background: 'rgba(167,139,250,0.05)', marginBottom: 10 }}>
            <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Nume</span><input data-per-nume value={perForm.nume} onChange={e => setPerForm(f => f && { ...f, nume: e.target.value })} placeholder="ex. Revelion, Untold, Paște" style={inp} /></label>
            <label><span style={lbl}>De la (prima noapte)</span><input type="date" value={perForm.de_la} onChange={e => setPerForm(f => f && { ...f, de_la: e.target.value })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Până la (ultima noapte)</span><input type="date" value={perForm.pana_la} min={perForm.de_la} onChange={e => setPerForm(f => f && { ...f, pana_la: e.target.value })} style={{ ...inp, colorScheme: 'dark' }} /></label>
            <label><span style={lbl}>Apartament</span><select value={perForm.apt} onChange={e => setPerForm(f => f && { ...f, apt: e.target.value })} style={inp}><option value="toate">Toate</option>{apts.map(a => <option key={a.id} value={a.id}>{a.nota} · {scurt(a.nume)}</option>)}</select></label>
            <label><span style={lbl}>Cum</span><select value={perForm.tip} onChange={e => setPerForm(f => f && { ...f, tip: e.target.value as Ajustare['tip'] })} style={inp}><option value="procent">± procent</option><option value="suma">± lei</option><option value="fix">preț fix (încasat)</option></select></label>
            <label><span style={lbl}>{perForm.tip === 'fix' ? 'Preț încasat / noapte' : 'Valoare (minus = reducere)'}</span><Num data="per-valoare" v={perForm.valoare} suf={perForm.tip === 'procent' ? '%' : 'lei'} on={n => setPerForm(f => f && { ...f, valoare: n ?? 0 })} /></label>
            <label><span style={lbl}>Min. nopți (opțional)</span><Num v={perForm.minNopti ?? null} on={n => setPerForm(f => f && { ...f, minNopti: n })} /></label>
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
              <button style={btn} onClick={() => setPerForm(null)}>Renunță</button>
              <button data-salveaza-perioada disabled={!perForm.nume.trim() || perForm.pana_la < perForm.de_la || (perForm.tip === 'fix' && !(perForm.valoare > 0))} onClick={async () => { if (await salveaza({ ...set, ajustari: [...set.ajustari, { ...perForm, nume: perForm.nume.trim(), id: nou(), creat_la: new Date().toISOString() }] }, 'Perioada a fost adăugată ✓')) setPerForm(null) }}
                style={{ ...btn, border: 'none', background: 'linear-gradient(135deg,#7C3AED,#6D28D9)', color: '#fff', opacity: !perForm.nume.trim() || perForm.pana_la < perForm.de_la ? 0.5 : 1 }}>Salvează perioada</button>
            </div>
          </div>}
          {!set.ajustari.some(a => a.sursa !== 'comanda' && a.pana_la >= azi) && !perForm && <div style={{ fontSize: 12.5, color: C.faint }}>Nicio perioadă specială. Ajustările din comenzile rapide apar sus, la „Comandă rapidă”.</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {set.ajustari.filter(a => a.sursa !== 'comanda' && a.pana_la >= azi).sort((a, b) => a.de_la.localeCompare(b.de_la)).map(a => <div key={a.id} data-perioada style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 9, border: `1px solid ${C.line}`, fontSize: 12.5, flexWrap: 'wrap' }}>
              <b style={{ color: C.text }}>{a.nume}</b><span style={{ color: C.dim }}>{zz(a.de_la)} – {zz(a.pana_la)} · {numeApt(a.apt)}</span>
              <b style={{ color: C.warn, fontFamily: 'monospace' }}>{valTxt(a)}</b>{a.minNopti ? <span style={{ color: C.dim }}>· min {a.minNopti} nopți</span> : null}
              <button onClick={() => stergeAj(a.id)} style={{ ...btn, padding: '3px 9px', marginLeft: 'auto', color: C.err, borderColor: 'rgba(248,113,113,0.3)' }}>✕</button>
            </div>)}
          </div>
        </Card>

        {/* 6 · CALENDAR PRETURI */}
        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>🗓 Prețurile pe zile — următoarele 60 de zile</div><div style={sub}>Prețul încasat pe fiecare noapte după toate regulile; dedesubt, cât apare pe Booking. Apasă pe o zi ca să vezi de ce.{nesalvat ? ' (include modificările nesalvate)' : ''}</div></div>
            <select data-apt-cal value={aptCal} onChange={e => { setAptCal(e.target.value); setZiSel(null) }} style={{ ...inp, width: 'auto', minWidth: 200 }}>{apts.map(a => <option key={a.id} value={a.id}>{a.nota} · {scurt(a.nume)}</option>)}</select>
          </div>
          {aptC && !zileCal.length && <div style={{ fontSize: 12.5, color: C.faint }}>Setează „Vreau să încasez” pentru {aptC.nota} ca să vezi calendarul.</div>}
          {zileCal.length > 0 && <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,minmax(0,1fr))', gap: 4 }}>
              {ZS.slice(1).concat(ZS[0]).map(z => <div key={z} style={{ fontSize: 10.5, color: C.faint, textAlign: 'center', fontWeight: 700 }}>{z}</div>)}
              {Array.from({ length: (ziSapt(azi) + 6) % 7 }, (_, i) => <div key={'g' + i} />)}
              {zileCal.map(d => { const bk = pretLista(d.net, set.canale.booking), sel = ziSel?.zi === d.zi, schimbat = d.motive.length > 0
                const bg = d.stare === 'ocupat' ? 'rgba(77,163,255,0.10)' : d.stare === 'blocat' ? 'rgba(245,158,11,0.10)' : 'rgba(255,255,255,0.025)'
                return <button key={d.zi} data-zi-pret={d.zi} data-stare={d.stare} onClick={() => setZiSel(sel ? null : d)} style={{ padding: '5px 2px', borderRadius: 7, border: `1px solid ${sel ? '#7BC8FF' : d.stare === 'blocat' ? 'rgba(251,191,36,0.35)' : C.line}`, background: bg, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, minWidth: 0, color: C.text }}>
                  <span style={{ fontSize: 10, color: d.zi === azi ? C.ok : C.faint, fontWeight: 700 }}>{zz(d.zi)}</span>
                  {d.stare === 'ocupat' ? <span style={{ fontSize: 11, color: '#7BC8FF' }}>ocupat</span> : d.stare === 'blocat' ? <span style={{ fontSize: 11, color: C.warn }}>{(d.motivBlocare || 'blocat').slice(0, 2)}</span>
                    : <><b style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: schimbat ? (d.motive.some(m => /−|-\d|Nu coboară/.test(m)) && !d.motive.some(m => /\+/.test(m)) ? C.ok : C.warn) : C.text }}>{d.net}</b><span style={{ fontSize: 9.5, color: C.faint, fontVariantNumeric: 'tabular-nums' }}>B {bk}</span></>}
                </button> })}
            </div>
            {ziSel && <div data-zi-detalii style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(123,200,255,0.3)', background: 'rgba(77,163,255,0.06)', fontSize: 12.5, color: C.text, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>{new Date(ziSel.zi + 'T12:00:00').toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' })} — {ziSel.stare === 'ocupat' ? 'ocupat (are rezervare)' : ziSel.stare === 'blocat' ? `blocat: ${ziSel.motivBlocare || ''}` : 'liber'}</b>
              <span>Încasat: <b>{lei(ziSel.net)}</b> · {CANALE.map(({ k, nume }) => `${nume}: ${pretLista(ziSel.net, set.canale[k])}`).join(' · ')} · min. {ziSel.minNopti} {ziSel.minNopti === 1 ? 'noapte' : 'nopți'}</span>
              <span style={{ color: C.dim }}>{ziSel.motive.length ? ziSel.motive.join(' · ') : `Prețul de bază (${lei(Number(tarif(aptC!).pret))}), fără ajustări`}</span>
              {ziSel.stare === 'blocat' && <a href="/calendar" style={{ color: C.acc, fontSize: 12 }}>Vezi / eliberează în Calendar →</a>}
            </div>}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11, color: C.faint, marginTop: 8 }}>
              <span><b style={{ color: C.warn }}>■</b> mai scump decât baza</span><span><b style={{ color: C.ok }}>■</b> redus</span><span><b style={{ color: '#7BC8FF' }}>■</b> ocupat</span><span><b style={{ color: C.warn }}>⏳🔧🔒</b> blocat (ținut temporar, mentenanță, proprietar)</span>
            </div>
          </>}
        </Card>

        {/* 7 · 5STARDESK */}
        <Card style={{ padding: 16 }}>
          <div style={h2}>🔌 Trimiterea spre platforme (5starDesk PMS Connect)</div>
          <div style={sub}>5starDesk primește un singur preț pe zi pentru fiecare apartament. Alege pentru ce platformă e calculat; diferența pentru celelalte se pune o singură dată în 5starDesk, ca ajustare pe canal (ex. Airbnb {(() => { const b = pretLista(1000, set.canale.booking), a = pretLista(1000, set.canale.airbnb); const d = Math.round((a / b - 1) * 100); return `${d > 0 ? '+' : ''}${d}%` })()} față de Booking).</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {CANALE.map(({ k, nume }) => <button key={k} data-trimis={k} onClick={() => setSet(s => ({ ...s, trimis5sd: k as Canal }))} style={{ ...btn, borderColor: set.trimis5sd === k ? '#7BC8FF' : C.line, background: set.trimis5sd === k ? 'rgba(77,163,255,0.15)' : 'transparent' }}>{nume}</button>)}
            <a href="/pms-5stardesk" style={{ fontSize: 12, color: C.acc, marginLeft: 4 }}>Vezi ce s-ar trimite →</a>
          </div>
          <div style={{ fontSize: 12, color: C.warn, marginTop: 10 }}>PMS Connect e încă în test: nimic nu pleacă spre Booking / Airbnb până la activare (când primim tokenul de la 5starDesk). Până atunci prețurile de aici sunt reperul pe care îl pui manual în 5starDesk; site-ul le poate folosi când îl legăm.</div>
        </Card>
      </div>
      <style>{`@media (max-width: 760px){ .tarif-rand{ grid-template-columns: 1fr 1fr !important; } .tarif-rand > div:first-child, .tarif-rand > div:last-child{ grid-column: 1 / -1; } }`}</style>
    </div>
  )
}

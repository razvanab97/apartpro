'use client'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { PageHeader } from '@/components/Layout'
import { Card } from '@/components/ui'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import { CHEIE_TARIFE, parseTarife, tarifEfectiv, type SetariTarife } from '@/lib/tarife'
import { aplicaRezervare5sd, noteazaInJurnal, CHEIE_MOD, completari, codPlatforma, canalDin, NUME_CAMP, type Aplicare } from '@/lib/pms5sdAplica'
import { roomTypes, allocation, rates, restrictions, cerere, compara, scurt, plusZile, apartamenteActive, CHEIE_JURNAL, CHEIE_EXCLUSE, CHEIE_TRIMITERI, parseExcluse, type Rezervare5sd } from '@/lib/pms5sd'

// 5starDesk PMS Connect - pagina de TEST (vezi lib/pms5sd.ts). Nu trimite nimic si nu scrie nicio rezervare: arata ce am
// trimite (camere, disponibilitate, preturi) si ce am primit de la 5starDesk, comparat cu ce avem deja din sincronizarea actuala.

const C = { text: '#E6EEF9', dim: 'rgba(159,215,255,0.55)', line: 'rgba(159,215,255,0.14)', ok: '#4ADE80', warn: '#FBBF24', err: '#F87171', acc: '#7DD3FC' }
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const zz = (iso: string) => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : ''
const ZS = ['Du', 'Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ']
const URL_NOSTRU = 'https://apartpro.work/api/pms-5stardesk'
const ET: Record<string, [string, string]> = {
  exista: ['✓ Există deja', C.ok], exista_diferit: ['⚠ Diferă', C.warn], lipseste: ['＋ Ar fi creată', C.acc],
  anulata_ok: ['✓ Anulare', C.ok], anulata_dar_activa: ['⚠ Anulare neaplicată', C.warn], camera_necunoscuta: ['✕ Cameră nemapată', C.err],
}

export default function Pms5sdTest() {
  const [stare, setStare] = useState<{ token_configurat: boolean; url_5sd_configurat: boolean; mod?: 'test' | 'real' } | null>(null)
  // din test în real (Update 325): comutatorul modului + aplicarea unei rezervări din jurnal
  const [modConf, setModConf] = useState(false), [aplic, setAplic] = useState(''), [tot, setTot] = useState<'' | 'ruleaza' | string>('')
  const [apts, setApts] = useState<any[]>([]), [rez, setRez] = useState<any[]>([]), [bl, setBl] = useState<any[]>([]), [jur, setJur] = useState<any[]>([])
  const [tarife, setTarife] = useState<SetariTarife | null>(null), [zile, setZile] = useState(30), [copiat, setCopiat] = useState(''), [incarcat, setIncarcat] = useState(false)
  const [excluse, setExcluse] = useState<string[]>([])
  // trimitere de test pe UN apartament (Update 322)
  const [tAPT, setTApt] = useState(''), [tConf, setTConf] = useState(false), [tRun, setTRun] = useState(false), [tRez, setTRez] = useState<any>(null), [trimiteri, setTrimiteri] = useState<any[]>([])
  const [tCe, setTCe] = useState({ disp: true, preturi: false, restrictii: false })
  const azi = aziRo()

  async function load() {
    const [s, a, r, b, j, tf, ex, tr] = await Promise.all([
      fetch('/api/pms-5stardesk', { cache: 'no-store' }).then(x => x.json()).catch(() => null),
      supabase.from('apartamente').select('id,nume,status,pret_standard,capacitate_max').order('nume'),
      supabase.from('rezervari').select('id,apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata,observatii,nume_client,email_client,cod_rezervare_platforma,telefon_client,nr_persoane').gte('data_checkout', plusZile(azi, -120)),
      supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_JURNAL).maybeSingle(),
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle(),
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_EXCLUSE).maybeSingle(),
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_TRIMITERI).maybeSingle(),
    ])
    try { const v = JSON.parse(tr.data?.valoare || '[]'); setTrimiteri(Array.isArray(v) ? v : []) } catch { setTrimiteri([]) }
    setExcluse(parseExcluse(ex.data?.valoare))
    setStare(s); setApts(a.data || []); setRez(r.data || []); setBl(blocariDinSetari(b.data) as any)  // blocari proprietari + mentenante active
    try { const v = JSON.parse(j.data?.valoare || '[]'); setJur(Array.isArray(v) ? v : []) } catch { setJur([]) }
    setTarife(parseTarife(tf.data?.valoare)); setIncarcat(true)
  }
  useEffect(() => { load() }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const toateActive = useMemo(() => apartamenteActive(apts), [apts])
  const active = useMemo(() => apartamenteActive(apts, excluse), [apts, excluse])
  const rt = useMemo(() => roomTypes(apts, excluse), [apts, excluse])
  const disp = useMemo(() => allocation(apts, rez, bl, azi, 365, excluse), [apts, rez, bl, azi, excluse])
  const pr = useMemo(() => rates(apts, azi, 365, tarife ? { set: tarife, rez, blocari: bl, azi } : undefined, excluse), [apts, azi, tarife, rez, bl, excluse])
  // Update 324: fără preț în Setare prețuri -> prețul standard ca bază, cu strategiile smart
  const tEf = (id: string) => tarife ? tarifEfectiv(tarife, id, apts.find(a => a.id === id)?.pret_standard) : null
  const rs = useMemo(() => restrictions(apts, azi, 365, tarife ? { set: tarife, rez, blocari: bl, azi } : undefined, excluse), [apts, azi, tarife, rez, bl, excluse])
  // exclude / include un apartament la 5starDesk (se salveaza imediat; la urmatorul „Preia camere” 5starDesk nu il mai vede)
  async function comutaExclus(id: string) {
    const nou = excluse.includes(id) ? excluse.filter(x => x !== id) : [...excluse, id]
    const vechi = excluse; setExcluse(nou)
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_EXCLUSE, valoare: JSON.stringify(nou) }, { onConflict: 'cheie' })
    if (error) { setExcluse(vechi); alert('Nu s-a salvat: ' + error.message) }
  }
  const copiaza = async (t: string, k: string) => { try { await navigator.clipboard.writeText(t); setCopiat(k); setTimeout(() => setCopiat(''), 1600) } catch {} }
  const json = (o: any) => JSON.stringify(o, null, 2)
  async function trimiteTest() {
    if (!tAPT || !tConf) return
    setTRun(true); setTRez(null)
    try { const r = await fetch('/api/pms-5stardesk/trimite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aptId: tAPT, confirmat: true, ce: tCe }) }); setTRez(await r.json()) }
    catch (e: any) { setTRez({ ok: false, eroare: e.message }) }
    setTRun(false); setTConf(false); load()
  }
  async function schimbaMod(m: 'test' | 'real') {
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_MOD, valoare: m }, { onConflict: 'cheie' })
    if (error) { alert('Nu s-a putut salva: ' + error.message); return }
    setModConf(false); load()
  }
  // trimiterea automată de acum, pentru toate apartamentele (Update 327) - aceeași ca după o schimbare, dar cu tot
  async function trimiteTot() {
    setTot('ruleaza')
    try {
      const r = await fetch('/api/pms-5stardesk/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ce: { disp: true, preturi: true, restrictii: true }, sursa: 'buton' }) }).then(x => x.json())
      setTot(r.sarit ? r.sarit : r.eroare ? '✕ ' + r.eroare : (r.ok ? '✓ ' : '✕ ') + (r.rezultate || []).map((z: any) => `${z.metoda}: ${z.status}`).join(' · '))
    } catch (e: any) { setTot('✕ ' + String(e?.message || e)) }
    load()
  }
  async function aplicaDinJurnal(j: any) {
    const k = j.la + j.r.reservationId; if (aplic) return
    setAplic(k)
    let a: Aplicare
    try { a = await aplicaRezervare5sd(j.r) } catch (e: any) { a = { stare: 'eroare', detaliu: String(e?.message || e), la: new Date().toISOString() } }
    await noteazaInJurnal(CHEIE_JURNAL, j.la, j.r.reservationId, a).catch(() => false)
    setAplic(''); load()
  }
  async function golesteJurnal() { await supabase.from('setari').upsert({ cheie: CHEIE_JURNAL, valoare: '[]' }, { onConflict: 'cheie' }); load() }

  const zileGrila = Array.from({ length: zile }, (_, i) => plusZile(azi, i))
  const btn: React.CSSProperties = { padding: '6px 11px', borderRadius: 8, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.04)', color: C.text, fontSize: 12, fontWeight: 600, cursor: 'pointer' }
  const h2: React.CSSProperties = { fontSize: 14, fontWeight: 700, color: C.text, margin: '0 0 4px' }
  const sub: React.CSSProperties = { fontSize: 12, color: C.dim, margin: '0 0 12px', lineHeight: 1.5 }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
      <PageHeader title="5starDesk PMS Connect — TEST" subtitle="În paralel cu sincronizarea actuală · trimite doar la „Trimite test” (un apartament) · nu creează rezervări"
        actions={<a href="/sync" style={{ ...btn, textDecoration: 'none' }}>← Sync 5starDesk</a>} />
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1100, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>

        <Card style={{ padding: 16 }}>
          <div data-pms-stare style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 10 }}>
            <span style={{ padding: '4px 10px', borderRadius: 20, background: 'rgba(251,191,36,0.14)', border: '1px solid rgba(251,191,36,0.4)', color: C.warn, fontSize: 12, fontWeight: 700 }}>MOD TEST</span>
            <span style={{ fontSize: 12.5, color: stare?.token_configurat ? C.ok : C.err }}>{!stare ? '…' : stare.token_configurat ? '✓ Token configurat (FIVESTAR_PMS_TOKEN)' : '✕ Token lipsă — adaugă FIVESTAR_PMS_TOKEN în Vercel'}</span>
            <span style={{ fontSize: 12.5, color: stare?.url_5sd_configurat ? C.ok : C.dim }}>{stare?.url_5sd_configurat ? '✓ URL 5starDesk configurat' : '○ URL 5starDesk (FIVESTAR_PMS_URL) — nu e nevoie în test'}</span>
          </div>
          <div style={{ fontSize: 12.5, color: C.text, lineHeight: 1.6 }}>
            URL-ul nostru pentru 5starDesk (GetRooms + rezervări): <code data-pms-url style={{ color: C.acc, userSelect: 'all' }}>{URL_NOSTRU}</code>{' '}
            <button style={btn} onClick={() => copiaza(URL_NOSTRU, 'url')}>{copiat === 'url' ? '✓ Copiat' : 'Copiază'}</button>
          </div>
          <ol style={{ fontSize: 12, color: C.dim, lineHeight: 1.7, margin: '10px 0 0', paddingLeft: 18 }}>
            <li>Ceri de la 5starDesk activarea PMS Connect → primești tokenul (și URL-ul lor).</li>
            <li>Pui tokenul în Vercel → Settings → Environment Variables: <b>FIVESTAR_PMS_TOKEN</b> (și <b>FIVESTAR_PMS_URL</b>), apoi Redeploy.</li>
            <li>Le dai URL-ul de mai sus; ei apelează GetRooms și leagă fiecare apartament de camera lui din 5starDesk.</li>
            <li>Rezervările de pe Booking / Airbnb încep să apară mai jos, în „Rezervări primite” — <b>doar ca test</b>, comparate cu ce aduce deja sincronizarea actuală.</li>
          </ol>
        </Card>

        {/* trimitere de test pe un singur apartament (Update 322) */}
        <Card style={{ padding: 16, border: '1px solid rgba(251,191,36,0.35)' }}>
          <div style={h2}>🚀 Trimite test — un singur apartament</div>
          <div style={sub}>Trimite la 5starDesk, DOAR pentru apartamentul ales, disponibilitatea, prețurile și minimul de nopți pe 365 de zile (exact ce vezi mai jos). Merge mai departe pe Booking / Airbnb. Celelalte apartamente nu se ating. Verifică apoi în 5starDesk → Calendar disponibilitate.</div>
          {!stare?.url_5sd_configurat ? <div data-trimite-lipsa style={{ fontSize: 12.5, color: C.warn }}>Lipsește FIVESTAR_PMS_URL în Vercel (https://www.5stardesk.ro/pms/cm/iau_pms_extern.php), apoi Redeploy.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select data-trimite-apt value={tAPT} onChange={e => { const id = e.target.value, areT = !!(tEf(id) || tarife?.ajustari.some(x => x.sursa === 'manual' && x.apt === id)); setTApt(id); setTConf(false); setTRez(null); setTCe({ disp: true, preturi: areT, restrictii: !!tEf(id) }) }} style={{ padding: '7px 10px', borderRadius: 8, background: '#0A1424', color: C.text, border: `1px solid ${C.line}`, fontSize: 13, width: 'auto', minWidth: 220, maxWidth: '100%' }}>
                  <option value="">Alege apartamentul…</option>
                  {active.map(a => <option key={a.id} value={a.id}>{scurt(a.nume)}</option>)}
                </select>
              </div>
              {/* ce se trimite: comutatoare (Update 323: bifele native erau deformate de stilul global al câmpurilor) */}
              {tAPT && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: C.dim, marginRight: 2 }}>Ce trimit:</span>
                {([['disp', 'Disponibilitate'], ['preturi', 'Prețuri'], ['restrictii', 'Minim de nopți']] as const).map(([k, l]) => (
                  <button key={k} type="button" data-trimite-ce={k} data-pornit={tCe[k] ? 'da' : 'nu'} aria-pressed={tCe[k]} onClick={() => { setTCe(c => ({ ...c, [k]: !c[k] })); setTConf(false) }}
                    style={{ ...btn, padding: '5px 11px', display: 'inline-flex', alignItems: 'center', gap: 6, borderColor: tCe[k] ? 'rgba(74,222,128,0.55)' : C.line, background: tCe[k] ? 'rgba(74,222,128,0.12)' : 'transparent', color: tCe[k] ? C.ok : C.dim }}>
                    <span style={{ width: 14, height: 14, borderRadius: 4, border: `1.5px solid ${tCe[k] ? C.ok : C.dim}`, background: tCe[k] ? C.ok : 'transparent', color: '#04210F', fontSize: 10, lineHeight: '12px', textAlign: 'center', fontWeight: 900 }}>{tCe[k] ? '✓' : ''}</span>{l}
                  </button>))}
                {tAPT && !tConf && (tCe.disp || tCe.preturi || tCe.restrictii) && <button data-trimite-pas1 style={{ ...btn, borderColor: 'rgba(251,191,36,0.5)', color: C.warn }} onClick={() => setTConf(true)}>Trimite test…</button>}
              </div>}
              {tAPT && tConf && (() => { const a = active.find(x => x.id === tAPT), m = disp[tAPT] || {}, lib = Object.values(m).filter(v => v.AvailableRooms > 0).length, e = pr.find(x => x.RoomTypeId === tAPT)?.Entry || []
                return <div data-trimite-confirmare style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.35)', fontSize: 12.5, color: C.text, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <b>Trimit la 5starDesk pentru {a ? scurt(a.nume) : '?'}:</b>
                  <span>• disponibilitate: {tCe.disp ? `${lib} nopți libere / ${365 - lib} ocupate sau blocate (365 de zile)` : 'nu'}</span>
                  <span>• prețuri: {!tCe.preturi ? 'nu' : e.length ? `${e.length} zile, azi ${e.find(x => x.Date === azi)?.Rate || e[0].Rate} RON${tEf(tAPT)?.standard ? ' — din prețul standard, cu strategiile smart (apartamentul nu are preț în Setare prețuri)' : ''}` : 'fără preț — nu se trimit'}</span>
                  <span>• minim de nopți: {!tCe.restrictii ? 'nu' : tEf(tAPT) ? 'pe toate zilele, din Setare prețuri' : 'fără preț — nu se trimite'}</span>
                  <span style={{ color: C.warn }}>Apare pe Booking / Airbnb în câteva minute. Sigur trimit?</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button data-trimite-da disabled={tRun} onClick={trimiteTest} style={{ ...btn, border: 'none', background: 'linear-gradient(135deg,#D97706,#B45309)', color: '#fff', fontWeight: 700 }}>{tRun ? 'Se trimite…' : 'Da, trimite acum'}</button>
                    <button disabled={tRun} onClick={() => setTConf(false)} style={btn}>Renunță</button>
                  </div>
                </div> })()}
              {tRez && <div data-trimite-rezultat style={{ padding: '10px 12px', borderRadius: 10, border: `1px solid ${tRez.ok ? 'rgba(74,222,128,0.4)' : 'rgba(248,113,113,0.4)'}`, background: tRez.ok ? 'rgba(74,222,128,0.07)' : 'rgba(248,113,113,0.07)', fontSize: 12.5, color: C.text, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <b style={{ color: tRez.ok ? C.ok : C.err }}>{tRez.ok ? `✓ Trimis pentru ${tRez.apt} — 5starDesk a răspuns OK` : `✕ ${tRez.eroare || 'Nu a mers tot — vezi mai jos'}`}</b>
                {(tRez.rezultate || []).map((x: any, i: number) => <span key={i} style={{ color: x.ok ? C.text : C.err }}>{x.ok ? '✓' : '✕'} {x.metoda}: {x.status} · <span style={{ color: C.dim }}>{x.detaliu}</span></span>)}
              </div>}
              {trimiteri.length > 0 && <div style={{ fontSize: 11.5, color: C.dim }}>Ultimele trimiteri: {trimiteri.slice(0, 5).map((t: any) => `${new Date(t.la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} ${t.nota} ${t.ok ? '✓' : '✕'}`).join(' · ')}</div>}
            </div>)}
        </Card>

        <Card style={{ padding: 16 }}>
          <div style={h2}>1 · Camere (GetRooms) — ce vede 5starDesk la mapare</div>
          <div style={sub}>Fiecare apartament activ = o cameră cu un singur plan tarifar „Standard”. Id-ul e id-ul apartamentului din apartpro. „Exclude” scoate apartamentul de la 5starDesk (mapare, disponibilitate, prețuri).</div>
          <div style={{ overflowX: 'auto' }}>
            <table data-pms-camere style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead><tr style={{ color: C.dim, textAlign: 'left' }}><th style={{ padding: 6 }}>Apartament</th><th style={{ padding: 6 }}>Id (RoomTypeId)</th><th style={{ padding: 6 }}>Plan</th><th style={{ padding: 6 }}>Pers. max</th><th style={{ padding: 6 }}>La 5starDesk</th></tr></thead>
              <tbody>{toateActive.map(a => { const ex = excluse.includes(a.id); return <tr key={a.id} data-pms-camera={scurt(a.nume)} data-exclus={ex ? 'da' : 'nu'} style={{ borderTop: `1px solid ${C.line}`, color: ex ? C.dim : C.text, opacity: ex ? 0.6 : 1 }}><td style={{ padding: 6, fontWeight: 600, textDecoration: ex ? 'line-through' : undefined }}>{scurt(a.nume)}</td><td style={{ padding: 6, fontFamily: 'monospace', fontSize: 11, color: C.dim }}>{a.id}</td><td style={{ padding: 6 }}>{ex ? '—' : 'STD · Standard'}</td><td style={{ padding: 6 }}>{a.capacitate_max || '—'}</td>
                <td style={{ padding: 6 }}><button data-pms-exclude onClick={() => comutaExclus(a.id)} style={{ ...btn, padding: '3px 9px', fontSize: 11.5, color: ex ? C.acc : C.err }}>{ex ? '↺ Include' : '✕ Exclude'}</button></td></tr> })}</tbody>
            </table>
          </div>
          {incarcat && <div style={{ fontSize: 11.5, color: C.dim, marginTop: 8 }}>{rt.length} apartamente trimise la 5starDesk{excluse.length ? ` · ${toateActive.length - rt.length} excluse` : ''}{apts.length > toateActive.length ? ` · ${apts.length - toateActive.length} inactive nu se trimit` : ''}</div>}
        </Card>

        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div><div style={h2}>2 · Disponibilitate (set_disp) — {stare?.mod === 'real' ? 'ce pleacă automat spre 5starDesk' : 'previzualizare, NU se trimite'}</div>
              <div style={sub}>Calculată din rezervările din apartpro + blocările proprietarilor: verde = liber (1), roșu = ocupat (0). Pe 365 de zile.</div></div>
            <div style={{ display: 'flex', gap: 6 }}>
              {[14, 30, 60].map(z => <button key={z} style={{ ...btn, ...(zile === z ? { borderColor: C.acc, color: C.acc } : {}) }} onClick={() => setZile(z)}>{z} zile</button>)}
              <button data-pms-copiaza-disp style={btn} onClick={() => copiaza(json(cerere('set_disp', '***', { Allocation: disp })), 'disp')}>{copiat === 'disp' ? '✓ Copiat' : 'Copiază JSON'}</button>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table data-pms-disp style={{ borderCollapse: 'separate', borderSpacing: 2, fontSize: 10.5 }}>
              <thead><tr><th style={{ minWidth: 120 }} />{zileGrila.map(z => { const d = new Date(z + 'T12:00:00Z').getUTCDay(); return <th key={z} style={{ color: d === 0 || d === 6 ? C.warn : C.dim, fontWeight: 600, padding: '0 1px', whiteSpace: 'nowrap' }}>{ZS[d]}<br />{z.slice(8, 10)}</th> })}<th style={{ color: C.dim, paddingLeft: 8, whiteSpace: 'nowrap' }}>libere / 365</th></tr></thead>
              <tbody>{active.map(a => { const m = disp[a.id] || {}; const lib = Object.values(m).filter(v => v.AvailableRooms > 0).length; return (
                <tr key={a.id}><td style={{ color: C.text, fontWeight: 600, whiteSpace: 'nowrap', paddingRight: 8 }}>{scurt(a.nume)}</td>
                  {zileGrila.map(z => <td key={z} data-zi={z} title={`${scurt(a.nume)} · ${zz(z)} · ${m[z]?.AvailableRooms ? 'liber' : 'ocupat'}`} style={{ width: 18, height: 18, borderRadius: 4, background: m[z]?.AvailableRooms ? 'rgba(74,222,128,0.35)' : 'rgba(248,113,113,0.45)' }} />)}
                  <td style={{ color: C.dim, paddingLeft: 8, fontVariantNumeric: 'tabular-nums' }}>{lib}</td></tr>) })}</tbody>
            </table>
          </div>
        </Card>

        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>3 · Prețuri (set_prices) — {stare?.mod === 'real' ? 'ce pleacă automat spre 5starDesk' : 'previzualizare, NU se trimite'}</div>
              <div style={sub}>Din <a href="/tarife" style={{ color: C.acc }}>Setare prețuri</a>: prețul de listă pentru {tarife ? ({ booking: 'Booking', airbnb: 'Airbnb', site: 'site' } as const)[tarife.trimis5sd] : 'Booking'}, pe zile, cu strategiile smart și comenzile rapide. Apartamentele fără preț setat pornesc de la prețul standard (Apartamente → Preț RON/n), cu aceleași strategii.</div></div>
            <button style={{ ...btn, alignSelf: 'flex-start' }} onClick={() => copiaza(json(cerere('set_prices', '***', { Rates: pr })), 'pr')}>{copiat === 'pr' ? '✓ Copiat' : 'Copiază JSON'}</button>
          </div>
          <div data-pms-preturi style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {active.map(a => { const e = pr.find(x => x.RoomTypeId === a.id)?.Entry || [], azi0 = e.find(x => x.Date === azi)?.Rate, vals = e.map(x => +x.Rate)
              return <span key={a.id} style={{ fontSize: 12, padding: '5px 9px', borderRadius: 8, border: `1px solid ${C.line}`, color: e.length ? C.text : C.dim }}>{scurt(a.nume)}: {e.length ? <><b>{azi0 || e[0].Rate} RON</b> azi pe Booking{(() => { const ab = pr.find(x => x.RoomTypeId === a.id && x.RatePlanId === 'ABN')?.Entry || []; const v = ab.find(x => x.Date === azi)?.Rate || ab[0]?.Rate; return v ? <> · <b>{v}</b> pe Airbnb</> : null })()}{Math.min(...vals) !== Math.max(...vals) ? <span style={{ color: C.dim }}> · {Math.min(...vals)}–{Math.max(...vals)}</span> : null}{tEf(a.id)?.standard ? <span style={{ color: C.dim }}> (bază: standard)</span> : null}</> : 'fără preț — nu s-ar trimite'}</span> })}
          </div>
        </Card>

        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>3b · Minim de nopți (set_restrictions · MinStay) — {stare?.mod === 'real' ? 'ce pleacă automat spre 5starDesk' : 'previzualizare, NU se trimite'}</div>
              <div style={sub}>Din <a href="/tarife" style={{ color: C.acc }}>Setare prețuri</a> (minimul pe apartament, „Calendar deschis tot anul”, zilele cu cerere mare, regula golurilor). Se trimit doar zilele cu minim peste 1 noapte.</div></div>
            <button data-pms-copiaza-restr style={{ ...btn, alignSelf: 'flex-start' }} onClick={() => copiaza(json(cerere('set_restrictions', '***', { Rules: rs })), 'rs')}>{copiat === 'rs' ? '✓ Copiat' : 'Copiază JSON'}</button>
          </div>
          <div data-pms-restrictii style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {active.map(a => { const m = rs[a.id]?.STD || {}, zileR = Object.keys(m).sort(), max = zileR.reduce((x, z) => Math.max(x, m[z].MinStay), 0)
              return <span key={a.id} style={{ fontSize: 12, padding: '5px 9px', borderRadius: 8, border: `1px solid ${C.line}`, color: zileR.length ? C.text : C.dim }}>{scurt(a.nume)}: {zileR.length ? <><b>{zileR.length} zile</b> cu minim {max > 2 ? `2–${max}` : max} nopți <span style={{ color: C.dim }}>· de la {zz(zileR[0])}</span></> : tEf(a.id) ? 'fără minim (1 noapte)' : 'fără preț'}</span> })}
          </div>
        </Card>

        <Card style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div><div style={h2}>4 · Rezervări primite de la 5starDesk</div>
              <div style={sub}>{stare?.mod === 'real'
                ? <>Mod <b style={{ color: C.ok }}>REAL</b>: fiecare rezervare primită intră singură în apartpro (anulările se aplică și ele). Sincronizarea de noapte o recunoaște după ID și nu o dublează. Spre 5starDesk pleacă singure, pentru toate apartamentele: disponibilitatea la orice rezervare / blocare făcută în apartpro, prețurile și minimul de nopți la orice schimbare în Setare prețuri, plus totul în fiecare noapte la 03:30.</>
                : <>Mod <b>TEST</b>: rezervările primite NU intră singure în apartpro — fiecare e comparată cu ce există deja; o poți crea cu butonul ei.</>}</div></div>
            <div style={{ display: 'flex', gap: 6, alignSelf: 'flex-start' }}>
              <button style={btn} onClick={load}>↻ Reîncarcă</button>
              {jur.length > 0 && <button style={{ ...btn, color: C.err }} onClick={golesteJurnal}>Golește</button>}
            </div>
          </div>
          <div data-pms-mod={stare?.mod || 'test'} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '4px 0 10px', padding: '9px 11px', borderRadius: 10, border: `1px solid ${stare?.mod === 'real' ? C.ok + '55' : C.line}`, background: stare?.mod === 'real' ? C.ok + '12' : 'transparent' }}>
            <span style={{ fontSize: 12.5, color: C.text }}>{stare?.mod === 'real' ? '✅ REAL: rezervările intră automat, disponibilitatea și prețurile pleacă automat' : '🧪 Rezervările de la 5starDesk rămân doar aici (test)'}</span>
            {stare?.mod === 'real' && !modConf && <button data-trimite-tot disabled={tot === 'ruleaza'} style={{ ...btn, marginLeft: 'auto' }} onClick={trimiteTot}>{tot === 'ruleaza' ? 'Se trimite…' : '🚀 Trimite acum tot spre 5starDesk'}</button>}
            {!modConf
              ? <button data-mod-schimba style={{ ...btn, marginLeft: stare?.mod === 'real' ? 0 : 'auto', color: stare?.mod === 'real' ? C.dim : C.ok, borderColor: stare?.mod === 'real' ? C.line : C.ok + '66' }} onClick={() => setModConf(true)}>{stare?.mod === 'real' ? 'Înapoi la test' : 'Trec pe REAL…'}</button>
              : <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginLeft: 'auto' }}>
                  <span style={{ fontSize: 11.5, color: C.warn }}>{stare?.mod === 'real' ? 'Rezervările noi vor rămâne doar în jurnal și nu mai trimit nimic automat spre 5starDesk.' : 'De acum, rezervările primite intră singure în apartpro, iar disponibilitatea, prețurile și minimul de nopți pleacă singure spre 5starDesk pentru toate apartamentele. Sigur?'}</span>
                  <button data-mod-da style={{ ...btn, color: stare?.mod === 'real' ? C.text : C.ok, borderColor: C.ok + '66' }} onClick={() => schimbaMod(stare?.mod === 'real' ? 'test' : 'real')}>Da</button>
                  <button style={btn} onClick={() => setModConf(false)}>Nu</button>
                </span>}
          </div>
          {tot && tot !== 'ruleaza' && <div data-trimite-tot-rez style={{ fontSize: 12, margin: '-4px 0 10px', color: tot.startsWith('✓') ? C.ok : tot.startsWith('✕') ? C.err : C.dim }}>{tot}</div>}
          <div data-pms-jurnal style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {incarcat && !jur.length && <div style={{ fontSize: 12.5, color: C.dim }}>Nimic primit încă. După activare, aici apar apelurile GetRooms și rezervările.</div>}
            {jur.map((j, i) => {
              const la = new Date(j.la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
              if (j.tip !== 'reservation' || !j.r) return <div key={i} style={{ fontSize: 12, color: j.tip === 'refuzat' || j.tip === 'reservation_invalida' ? C.err : C.dim, padding: '6px 10px', borderRadius: 8, border: `1px solid ${C.line}` }}>{la} · {j.tip}{j.detaliu ? ' — ' + j.detaliu : ''}</div>
              const r = j.r as Rezervare5sd, c = compara(r, rez, apts), [et, col] = ET[c.stare]
              const apt = apts.find(a => a.id === r.roomTypeId)
              const ultima = i === jur.findIndex(x => x?.r?.reservationId === r.reservationId)
              // ce are 5starDesk și lipsește din rezervarea din apartpro (Update 326)
              const randAp = c.stare === 'exista' && c.rezervare_id ? rez.find(x => x.id === c.rezervare_id) : null
              const lipsa = randAp ? Object.keys(completari(randAp, r)).map(k => NUME_CAMP[k] || k) : []
              const m = (re: RegExp) => (r.comentariu.match(re) || [])[1]
              const cod = codPlatforma(r), canal = canalDin(r)
              const detalii: [string, string][] = ([
                ['ID 5starDesk', r.reservationId], ['Hotel', r.hotelId], ['Trimisă de 5starDesk la', r.submit], ['Canal (din detalii)', canal === 'booking' ? 'Booking.com' : canal === 'airbnb' ? 'Airbnb' : 'direct / necunoscut'],
                ['Nr. rezervare platformă', cod || '—'], ['Apartament', apt ? `${apt.nume}` : `necunoscut (${r.roomTypeId})`], ['Rate plan', r.ratePlanId || '— (gol)'],
                ['Check-in → check-out', `${r.checkin} → ${r.checkout}`], ['Oaspete', r.nume || '—'], ['Email', r.email || '—'], ['Telefon', r.telefon || '— (netrimis)'],
                ['Persoane', `${r.oaspeti}${r.copii ? ` (din care ${r.copii} copii)` : ''}`], ['Total', `${r.total} ${r.moneda}`], ['Status', r.status],
                ['Plată', /payment_on_booking/i.test(r.comentariu) ? 'încasată de Booking.com' : m(/Payments?:\s*([^\n]{0,60}?)(?:Price details|$)/i) || '—'],
                ['Tarif', /nerambursabil/i.test(r.comentariu) ? 'Nerambursabil' : /flexibil|refundable/i.test(r.comentariu) ? 'Flexibil' : '—'],
                ['TVA inclus', m(/TVA:\s*([\d.,]+\s*[A-Z]{3})/) || '—'], ['Taxă de oraș', m(/tax[ăa] de ora[șş]:\s*([\d.,]+\s*[A-Z]{3})/i) || '—'],
                ['Promoție', m(/Promotional prices:\s*[\d-]+:\s*([^:]+?):/) || '—'],
              ] as [string, string][])
              return (
                <div key={i} data-pms-rez style={{ padding: '8px 11px', borderRadius: 10, border: `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 13, color: C.text }}>
                    <b>{r.status === 'Cancelled' ? '✕ ' : ''}{r.nume || '—'} · {apt ? scurt(apt.nume) : '?'} · {zz(r.checkin)} – {zz(r.checkout)}</b>
                    <span style={{ color: col, fontWeight: 700, fontSize: 12 }}>{et}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: C.dim }}>#{r.reservationId} · {r.status} · {r.total ? `${r.total.toLocaleString('ro-RO')} ${r.moneda} · ` : ''}{r.oaspeti} pers.{r.copii ? ` (${r.copii} copii)` : ''} · primită {la}</div>
                  <div style={{ fontSize: 11.5, color: col }}>{c.detaliu}</div>
                  {j.aplicat && <div data-aplicat={j.aplicat.stare} style={{ fontSize: 11.5, color: j.aplicat.stare === 'eroare' ? C.err : C.ok }}>{j.aplicat.stare === 'eroare' ? '✕ ' : '✓ '}{j.aplicat.detaliu} · {new Date(j.aplicat.la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>}
                  {(['lipseste', 'anulata_dar_activa', 'exista_diferit'] as const).includes(c.stare as any) && ultima && (
                    <div><button data-pms-aplica={c.stare} disabled={!!aplic} style={{ ...btn, color: c.stare === 'anulata_dar_activa' ? C.warn : C.acc, borderColor: (c.stare === 'anulata_dar_activa' ? C.warn : C.acc) + '66', opacity: aplic ? 0.6 : 1 }} onClick={() => aplicaDinJurnal(j)}>
                      {aplic === j.la + r.reservationId ? 'Se aplică…' : c.stare === 'lipseste' ? '＋ Creează în apartpro' : c.stare === 'anulata_dar_activa' ? '✕ Anulează în apartpro' : '↻ Actualizează în apartpro'}</button></div>)}
                  {lipsa.length > 0 && ultima && !j.aplicat && <div data-pms-lipsa style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11.5, color: C.warn }}>
                    Lipsesc în apartpro: {lipsa.join(', ')}
                    <button data-pms-aplica="completeaza" disabled={!!aplic} style={{ ...btn, color: C.acc, borderColor: C.acc + '66', opacity: aplic ? 0.6 : 1 }} onClick={() => aplicaDinJurnal(j)}>{aplic === j.la + r.reservationId ? 'Se aplică…' : '＋ Completează din 5starDesk'}</button></div>}
                  <details data-pms-detalii style={{ fontSize: 11.5, color: C.dim }}>
                    <summary style={{ cursor: 'pointer', color: C.acc, fontWeight: 600 }}>📄 Tot ce a trimis 5starDesk</summary>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px,max-content) minmax(0,1fr)', gap: '3px 12px', margin: '8px 0' }}>
                      {detalii.map(([k, v]) => <Fragment key={k}><span style={{ color: C.dim }}>{k}</span><span style={{ color: C.text, overflowWrap: 'anywhere' }}>{v}</span></Fragment>)}
                    </div>
                    {r.comentariu && <><div style={{ color: C.dim, margin: '6px 0 2px' }}>Comentariu / detalii complete:</div><div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.comentariu}</div></>}
                    {j.brut && <><div style={{ color: C.dim, margin: '8px 0 2px' }}>Mesajul brut (JSON, fără token):</div><pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 10.5, background: 'rgba(0,0,0,0.25)', padding: 8, borderRadius: 8 }}>{JSON.stringify(j.brut, null, 2)}</pre></>}
                  </details>
                </div>)
            })}
          </div>
        </Card>
      </div>
    </div>
  )
}

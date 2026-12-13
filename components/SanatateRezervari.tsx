'use client'
import { textTermen, ACUM_RO } from '@/lib/avansOra'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { laLei } from '@/lib/moneda'
import { deIncasatAzi, problemeRezervari, restDupaAvans, avansuriDeIncasat, patchPlata, type Problema, type RandSanatate } from '@/lib/sanatateRezervari'
import { useFirmeUmbrela } from '@/lib/firmeUmbrela'
import RezervareEditor from '@/components/RezervareEditor'

// Dashboard → „Sănătatea rezervărilor” (cerut direct): ce e de încasat azi (sosesc azi / cazați, inclusiv cei care au dat
// doar avansul și au de plătit restul) + problemele rezervărilor curente și viitoare: suprapuneri / dubluri, rezervări fără
// apartament (nu apar în calendar - ex. venită prin PMS și scoasă din apartament), fără sumă, check-out înaintea check-in-ului.
// Doar citire; „ignoră” ține minte (setari sanatate_ignorate) ce e voit, ca lista să rămână curată. Clic = deschide rezervarea.

const CHEIE_IGN = 'sanatate_ignorate'
// ce s-a apăsat (încasat / plată parțială / termen mutat / anulată) + valorile de dinainte, ca „anulează” să le pună înapoi exact
type IncasateMem = Record<string, { r: RandSanatate; text: string; vechi: Record<string, any> }>
let MEM_INCASATE: IncasateMem = {}
const SEL = 'id,apartament_id,data_checkin,data_checkout,status_rezervare,valoare_bruta,suma_incasata,avans,moneda,canal,status_plata,camera_semnalata,observatii,nume_client,apartament:apartamente(nota,nume)'
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const zz = (d: string) => d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '?'
const bani = (n: number, m?: string | null) => `${Math.round(n * 100) / 100 === Math.round(n) ? Math.round(n).toLocaleString('ro-RO') : n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${m && m.toUpperCase() !== 'RON' ? m.toUpperCase() : 'lei'}`
const apt = (r: RandSanatate) => r.apartament?.nota || r.apartament?.nume || 'fără apartament'
const C = { card: 'rgba(14,26,46,0.72)', bord: 'rgba(159,215,255,0.12)', sub: 'rgba(159,215,255,0.55)', text: '#EAF4FF', galben: '#FCD34D', rosu: '#FCA5A5', verde: '#4ADE80', albastru: '#93C5FD' }

export default function SanatateRezervari() {
  const [rows, setRows] = useState<RandSanatate[] | null>(null)
  const [ign, setIgn] = useState<string[]>([])
  const [totalLei, setTotalLei] = useState<number | null>(null)
  const [eroare, setEroare] = useState('')
  const [deschisa, setDeschisa] = useState<string | null>(null)
  const [toate, setToate] = useState(false)
  const [azi, setAzi] = useState(aziRo())
  const firme = useFirmeUmbrela(rows?.length)

  const incarca = useCallback(async () => {
    const z = aziRo(); setAzi(z); setEroare('')
    const toateR: RandSanatate[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('rezervari').select(SEL).neq('status_rezervare', 'anulata').gte('data_checkout', z).range(from, from + 999)
      if (error) { setEroare(error.message); return }
      toateR.push(...((data || []) as any[])); if ((data || []).length < 1000) break
    }
    // avansul de primit (avans_cerut / avans_termen): citit separat, ca fără migrarea lor restul panoului să meargă la fel
    const { data: ex, error: eEx } = await supabase.from('rezervari').select('id,avans_cerut,avans_termen,culoare').neq('status_rezervare', 'anulata').gte('data_checkout', z).gt('avans_cerut', 0).limit(1000)
    if (!eEx) { const m = new Map((ex || []).map((x: any) => [x.id, x])); for (const r of toateR) { const x: any = m.get(r.id); if (x) Object.assign(r, { avans_cerut: x.avans_cerut, avans_termen: x.avans_termen, culoare: x.culoare }) } }
    // Update 390: ora termenului (coloana avans_termen_ora) - separat, ca fără migrare restul să meargă la fel
    const { data: ore, error: eOre } = await supabase.from('rezervari').select('id,avans_termen_ora').gte('data_checkout', z).gt('avans_cerut', 0).not('avans_termen_ora', 'is', null).limit(1000)
    if (!eOre) { const m = new Map((ore || []).map((x: { id: string; avans_termen_ora: string | null }) => [x.id, x.avans_termen_ora])); for (const r of toateR) (r as RandSanatate & { avans_termen_ora?: string | null }).avans_termen_ora = m.get(r.id) || null }
    const { data: s } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_IGN).maybeSingle()
    try { const v = JSON.parse(s?.valoare || '[]'); setIgn(Array.isArray(v) ? v : []) } catch { setIgn([]) }
    setRows(toateR)
    // totalul de încasat în lei (rezervările în valută la cursul BNR)
    const lei = await laLei(deIncasatAzi(toateR, z).map(x => x.r)).catch(() => null)
    setTotalLei(lei ? lei.reduce((t, r) => t + Math.max(0, restDupaAvans(r)), 0) : null)
  }, [])
  useEffect(() => {
    void incarca()
    const f = () => { void incarca() }
    window.addEventListener('rezervari:modificate', f)
    return () => window.removeEventListener('rezervari:modificate', f)
  }, [incarca])

  async function ignora(cheie: string, da: boolean) {
    const nou = da ? [...new Set([...ign, cheie])] : ign.filter(x => x !== cheie)
    setIgn(nou)
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_IGN, valoare: JSON.stringify(nou.slice(-500)) }, { onConflict: 'cheie' })
    if (error) { setEroare('Nu am putut salva: ' + error.message); setIgn(ign) }
  }

  // „✓ Încasat” (cerut direct: „să putem bifa aici dacă s-a încasat și să se seteze și în calendar și în rezervare și dacă
  // are o culoare de încasare, să se transforme în standard”): plata = achitat, încasatul efectiv = totalul (dacă era gol),
  // iar galbenul „De plată” din calendar redevine culoarea normală (roșul „Mutată” rămâne). „Anulează” pune înapoi exact ce era.
  // ținute și în memoria modulului: Dashboard-ul se reîncarcă la „rezervari:modificate” și remontează panoul
  const [incasate, setIncasateS] = useState<IncasateMem>(() => MEM_INCASATE)
  const setIncasate = (f: (m: IncasateMem) => IncasateMem) => { MEM_INCASATE = f(MEM_INCASATE); setIncasateS(MEM_INCASATE) }
  const [lucrez, setLucrez] = useState<string | null>(null)
  const [partial, setPartial] = useState<{ id: string; suma: string } | null>(null)
  const [nuPlatit, setNuPlatit] = useState<{ id: string; termen: string; ora?: string; anulez?: boolean } | null>(null)
  // o singură cale pentru toate acțiunile: citește rândul, calculează modificarea, ține minte ce era, scrie, anunță calendarul
  async function aplica(r: RandSanatate, calc: (v: any) => Record<string, any>, text: (v: any, p: Record<string, any>) => string) {
    if (lucrez) return
    setLucrez(r.id); setEroare('')
    const { data: v, error: e0 } = await supabase.from('rezervari').select('*').eq('id', r.id).maybeSingle()
    if (e0 || !v) { setLucrez(null); setEroare('Nu am putut citi rezervarea: ' + (e0?.message || 'nu există')); return }
    const patch = calc(v), vechi: Record<string, any> = {}
    for (const k of Object.keys(patch)) vechi[k] = v[k] ?? null
    const { error } = await supabase.from('rezervari').update(patch).setHeader('x-sursa', 'dashboard').eq('id', r.id)
    setLucrez(null)
    if (error) { setEroare('Nu am putut salva: ' + error.message); return }
    setPartial(null); setNuPlatit(null)
    setIncasate(m => ({ ...m, [r.id]: { r, text: text(v, patch), vechi } }))
    window.dispatchEvent(new CustomEvent('rezervari:modificate'))
  }
  const textPlata = (suma: number) => (v: any, p: Record<string, any>) => p.status_plata === 'achitat'
    ? `✓ Încasat ${bani(suma, v.moneda)} · achitat integral${v.culoare === 'galben' ? ' · culoarea din calendar e acum normală' : ''}`
    : `✓ Primit ${bani(suma, v.moneda)} · rest de plată ${bani(Math.max(0, (Number(v.valoare_bruta) || Number(v.suma_incasata) || 0) - Number(p.avans)), v.moneda)}`
  // „✓ Încasat” (cerut direct: „să putem bifa aici dacă s-a încasat și să se seteze și în calendar și în rezervare și dacă
  // are o culoare de încasare, să se transforme în standard”): tot restul -> Achitat
  const marcheazaIncasat = (r: RandSanatate) => aplica(r, v => patchPlata(v, (Number(v.valoare_bruta) || Number(v.suma_incasata) || 0) - (Number(v.avans) || 0), azi),
    (v, p) => textPlata((Number(v.valoare_bruta) || Number(v.suma_incasata) || 0) - (Number(v.avans) || 0))(v, p))
  const platesteSuma = (r: RandSanatate, suma: number) => aplica(r, v => patchPlata(v, suma, azi), textPlata(suma))
  const mutaTermen = (r: RandSanatate, t: string, ora?: string) => aplica(r, () => ({ avans_termen: t, ...(ora !== undefined ? { avans_termen_ora: ora || null } : {}) }), () => `Termenul avansului mutat pe ${zz(t)}.${t.slice(0, 4)}${ora ? `, ${ora}` : ''}`)
  // Update 390: ora termenului, pusă direct din listă (Asistentul amintește cu o oră înainte)
  const puneOra = (r: RandSanatate, ora: string) => aplica(r, () => ({ avans_termen_ora: ora || null }), () => ora ? `Termen la ${ora} — Asistentul îți amintește cu o oră înainte` : 'Ora termenului scoasă')
  const [oraEdit, setOraEdit] = useState<{ id: string; ora: string } | null>(null)
  const anuleazaRez = (r: RandSanatate) => aplica(r, () => ({ status_rezervare: 'anulata' }), () => 'Rezervare anulată (avansul nu a fost plătit) · locul din calendar s-a eliberat')
  async function anuleazaIncasat(id: string) {
    const x = incasate[id]; if (!x || lucrez) return
    setLucrez(id); setEroare('')
    const { error } = await supabase.from('rezervari').update(x.vechi).setHeader('x-sursa', 'dashboard').eq('id', id)
    setLucrez(null)
    if (error) { setEroare('Nu am putut anula: ' + error.message); return }
    setIncasate(m => { const n = { ...m }; delete n[id]; return n })
    window.dispatchEvent(new CustomEvent('rezervari:modificate'))
  }
  const sumaPartiala = (r: RandSanatate) => { const n = Number(String(partial?.suma || '').replace(/\s/g, '').replace(',', '.')); return n > 0 ? Math.round(n * 100) / 100 : 0 }
  const btn = (culoare: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 7, border: `1px solid ${culoare}73`, background: `${culoare}1a`, color: culoare, fontSize: 12, fontWeight: 700, cursor: lucrez ? 'wait' : 'pointer', alignSelf: 'center' })
  const inp: React.CSSProperties = { width: 92, padding: '4px 7px', borderRadius: 7, border: '1px solid rgba(159,215,255,0.25)', background: 'rgba(5,12,24,0.6)', color: C.text, fontSize: 12.5, colorScheme: 'dark' }
  // „Parțial”: câmpul cu suma primită + OK; restul rămâne de plată
  const zonaPartial = (r: RandSanatate, max: number) => partial?.id === r.id ? (
    <span data-sanatate-partial-zona style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <input data-sanatate-partial-suma autoFocus inputMode="decimal" placeholder={`max ${Math.round(max)}`} value={partial.suma} onChange={e => setPartial({ id: r.id, suma: e.target.value })}
        onKeyDown={e => { if (e.key === 'Enter' && sumaPartiala(r) > 0) void platesteSuma(r, sumaPartiala(r)); if (e.key === 'Escape') setPartial(null) }} style={inp} />
      <span style={{ fontSize: 11.5, color: C.sub }}>{String(r.moneda || 'RON').toUpperCase() === 'RON' ? 'lei' : String(r.moneda).toUpperCase()}</span>
      <button type="button" data-sanatate-partial-ok disabled={!!lucrez || !(sumaPartiala(r) > 0)} onClick={() => void platesteSuma(r, sumaPartiala(r))} style={{ ...btn(C.verde), opacity: sumaPartiala(r) > 0 ? 1 : 0.5 }}>Salvează</button>
      <button type="button" onClick={() => setPartial(null)} style={{ background: 'none', border: 0, padding: 0, color: C.sub, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>renunță</button>
      {sumaPartiala(r) > 0 && <span style={{ fontSize: 11.5, color: C.galben, width: '100%', textAlign: 'right' }}>rămân de plată {bani(Math.max(0, max - sumaPartiala(r)), r.moneda)}</span>}
    </span>
  ) : (
    <button type="button" data-sanatate-partial={r.id} disabled={!!lucrez} onClick={() => { setNuPlatit(null); setPartial({ id: r.id, suma: '' }) }} title="A plătit doar o parte - scrie cât; restul rămâne de plată" style={btn(C.albastru)}>Parțial</button>
  )

  if (!rows && !eroare) return null
  const incasari = rows ? deIncasatAzi(rows, azi) : []
  const avansuri = rows ? avansuriDeIncasat(rows, azi) : []
  const probleme = rows ? problemeRezervari(rows, azi, ign) : []
  const nIgnorate = rows ? problemeRezervari(rows, azi).length - probleme.length : 0
  const vizibile = toate ? probleme : probleme.slice(0, 6)
  const totalRon = incasari.every(x => String(x.r.moneda || 'RON').toUpperCase() === 'RON') ? incasari.reduce((t, x) => t + x.rest, 0) : totalLei

  const nume = (r: RandSanatate) => (
    <button type="button" data-sanatate-deschide={r.id} onClick={() => setDeschisa(r.id)}
      style={{ background: 'none', border: 0, padding: 0, color: C.text, fontWeight: 600, cursor: 'pointer', font: 'inherit', textDecoration: 'underline', textDecorationColor: 'rgba(159,215,255,0.3)', textUnderlineOffset: 3, textAlign: 'left' }}>
      {r.nume_client || '—'}
    </button>
  )
  const nota = (r: RandSanatate) => <span style={{ fontFamily: 'monospace', fontSize: 11, fontWeight: 700, color: '#7BC8FF', background: 'rgba(77,163,255,0.14)', padding: '1px 6px', borderRadius: 4, flexShrink: 0 }}>{apt(r)}</span>
  const firma = (r: RandSanatate) => firme[r.id] ? <span style={{ color: C.albastru, fontSize: 11.5 }}> · 🏢 {firme[r.id]}</span> : null
  const descriere = (p: Problema) => p.tip === 'suprapunere'
    ? <>{nota(p.a)} <b style={{ color: p.dublura ? C.rosu : C.galben }}>{p.dublura ? 'Posibilă dublură' : 'Suprapunere'}</b>: {nume(p.a)} ({zz(p.a.data_checkin)} → {zz(p.a.data_checkout)}) × {nume(p.b)} ({zz(p.b.data_checkin)} → {zz(p.b.data_checkout)})</>
    : p.tip === 'fara_apartament'
      ? <>{nume(p.r)} ({zz(p.r.data_checkin)} → {zz(p.r.data_checkout)}) — <b style={{ color: C.rosu }}>{p.dinPms ? 'venită prin PMS, fără apartament' : 'fără apartament'}</b>, nu apare în calendar</>
      : p.tip === 'fara_suma'
        ? <>{nota(p.r)} {nume(p.r)} ({zz(p.r.data_checkin)} → {zz(p.r.data_checkout)}) — <b style={{ color: C.galben }}>fără sumă</b></>
        : <>{nota(p.r)} {nume(p.r)} — <b style={{ color: C.rosu }}>check-out ({zz(p.r.data_checkout)}) înaintea check-in-ului ({zz(p.r.data_checkin)})</b></>

  return (
    <div data-sanatate style={{ background: C.card, border: `1px solid ${C.bord}`, borderRadius: 14, padding: '14px 16px', marginBottom: 16, color: C.text, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <span style={{ fontSize: 15, fontWeight: 800 }}>🩺 Sănătatea rezervărilor</span>
        <span data-sanatate-rezumat style={{ marginLeft: 'auto', fontSize: 12, color: probleme.length ? C.galben : C.verde, fontWeight: 600 }}>
          {probleme.length ? `${probleme.length} ${probleme.length === 1 ? 'problemă' : 'probleme'}` : '✓ fără probleme'}
        </span>
      </div>
      {eroare && <div style={{ color: C.rosu, fontSize: 12, marginBottom: 8 }}>⚠ {eroare}</div>}

      {/* de încasat azi */}
      <div data-sanatate-incasari style={{ marginBottom: probleme.length || avansuri.length ? 12 : 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: C.sub, marginBottom: 6 }}>
          💰 De încasat azi{incasari.length ? ` · ${incasari.length} ${incasari.length === 1 ? 'rezervare' : 'rezervări'}${totalRon != null ? ` · ${bani(totalRon)}` : ''}` : ''}
        </div>
        {!incasari.length
          ? <div style={{ fontSize: 12.5, color: C.sub }}>Nimic de încasat azi de la cei care sosesc sau sunt cazați.</div>
          : <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {incasari.map(x => (
              <div key={x.r.id} data-sanatate-incasare style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', padding: '7px 10px', borderRadius: 9, background: x.avans > 0 ? 'rgba(251,191,36,0.07)' : 'rgba(255,255,255,0.03)', border: `1px solid ${x.avans > 0 ? 'rgba(251,191,36,0.28)' : 'rgba(255,255,255,0.06)'}` }}>
                {nota(x.r)}
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{nume(x.r)}{firma(x.r)}</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {Number(x.r.avans_cerut) > x.avans && <span data-sanatate-avans-de-platit style={{ fontSize: 11.5, color: x.r.avans_termen && x.r.avans_termen < azi ? C.rosu : C.galben }}>avans de plătit {bani(Number(x.r.avans_cerut) - x.avans, x.r.moneda)}{x.r.avans_termen ? ` (termen ${zz(x.r.avans_termen)})` : ''} ·</span>}
                  {x.avans > 0 && <span style={{ fontSize: 11.5, color: C.galben }}>avans {bani(x.avans, x.r.moneda)} încasat · rest</span>}
                  <b style={{ fontFamily: 'monospace', fontSize: 13.5 }}>{bani(x.rest, x.r.moneda)}</b>
                  <span style={{ fontSize: 11, color: C.sub }}>{x.sosesteAzi ? 'sosește azi' : 'cazat'}</span>
                  {zonaPartial(x.r, x.rest)}
                  <button type="button" data-sanatate-incasat={x.r.id} disabled={!!lucrez} onClick={() => void marcheazaIncasat(x.r)}
                    title="Marchează plata ca încasată (Achitat) — se vede și în calendar și în rezervare; galbenul „De plată” redevine normal"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 7, border: '1px solid rgba(74,222,128,0.45)', background: 'rgba(74,222,128,0.1)', color: C.verde, fontSize: 12, fontWeight: 700, cursor: lucrez ? 'wait' : 'pointer', opacity: lucrez && lucrez !== x.r.id ? 0.5 : 1, alignSelf: 'center' }}>
                    {lucrez === x.r.id ? '…' : '☐ Încasat'}
                  </button>
                </span>
              </div>
            ))}
          </div>}
        {Object.keys(incasate).length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
            {Object.entries(incasate).map(([id, x]) => (
              <div key={id} data-sanatate-incasata={id} style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', padding: '5px 10px', borderRadius: 9, background: 'rgba(74,222,128,0.06)', border: '1px solid rgba(74,222,128,0.22)', fontSize: 12.5 }}>
                {nota(x.r)}<span style={{ minWidth: 0, overflowWrap: 'anywhere', color: C.sub }}>{x.r.nume_client || '—'} · {x.text}</span>
                <button type="button" data-sanatate-anuleaza-incasat={id} disabled={!!lucrez} onClick={() => void anuleazaIncasat(id)}
                  style={{ marginLeft: 'auto', background: 'none', border: 0, padding: 0, color: C.albastru, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>anulează</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* avansuri de primit (termen trecut / azi / mâine) - confirmare manuală: primit, parțial sau nu a plătit */}
      {avansuri.length > 0 && (
        <div data-sanatate-avansuri style={{ marginBottom: probleme.length ? 12 : 0 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: C.sub, marginBottom: 6 }}>
            ⏳ Avans de primit · {avansuri.length} {avansuri.length === 1 ? 'rezervare' : 'rezervări'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {avansuri.map(x => (
              <div key={x.r.id} data-sanatate-avans={x.r.id} data-stare={x.stare} style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', padding: '7px 10px', borderRadius: 9, background: x.stare === 'depasit' ? 'rgba(248,113,113,0.07)' : 'rgba(251,191,36,0.06)', border: `1px solid ${x.stare === 'depasit' ? 'rgba(248,113,113,0.3)' : 'rgba(251,191,36,0.25)'}` }}>
                {nota(x.r)}
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{nume(x.r)}{firma(x.r)} <span style={{ fontSize: 11.5, color: C.sub }}>· sosește {zz(x.r.data_checkin)}</span></span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {Number(x.r.avans) > 0 && <span style={{ fontSize: 11.5, color: C.sub }}>primit {bani(Number(x.r.avans), x.r.moneda)} · mai are</span>}
                  <b style={{ fontFamily: 'monospace', fontSize: 13.5 }}>{bani(x.lipsa, x.r.moneda)}</b>
                  {(() => { const ora = (x.r as RandSanatate & { avans_termen_ora?: string | null }).avans_termen_ora || null, t = textTermen(x.termen, ora, azi, ACUM_RO().ora)
                    return oraEdit?.id === x.r.id ? (
                      <span data-sanatate-ora-zona style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        <input data-sanatate-avans-ora type="time" autoFocus value={oraEdit.ora} onChange={e => setOraEdit({ id: x.r.id, ora: e.target.value })} style={{ ...inp, width: 100 }} />
                        <button type="button" data-sanatate-ora-salveaza disabled={!!lucrez} onClick={() => { void puneOra(x.r, oraEdit.ora); setOraEdit(null) }} style={btn(C.galben)}>OK</button>
                        <button type="button" onClick={() => setOraEdit(null)} style={{ background: 'none', border: 0, padding: 0, color: C.sub, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>renunță</button>
                      </span>
                    ) : (
                      <button type="button" data-sanatate-avans-termen onClick={() => setOraEdit({ id: x.r.id, ora: ora || '' })} title={ora ? 'Schimbă ora termenului' : 'Pune ora termenului — Asistentul îți amintește cu o oră înainte'}
                        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 11, fontWeight: 600, color: t.stare === 'depasit' ? C.rosu : C.galben, textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>
                        {t.text}{!ora && x.stare !== 'depasit' ? ' · 🕒 ora' : ''}
                      </button>
                    ) })()}
                  {nuPlatit?.id !== x.r.id && <>
                    <button type="button" data-sanatate-avans-primit={x.r.id} disabled={!!lucrez} onClick={() => void platesteSuma(x.r, x.lipsa)} title="Avansul a intrat - se trece în rezervare (Avans încasat), restul rămâne de plată" style={{ ...btn(C.verde), opacity: lucrez && lucrez !== x.r.id ? 0.5 : 1 }}>{lucrez === x.r.id ? '…' : '✓ Primit'}</button>
                    {zonaPartial(x.r, x.lipsa)}
                    {partial?.id !== x.r.id && <button type="button" data-sanatate-avans-nu={x.r.id} disabled={!!lucrez} onClick={() => { setPartial(null); setNuPlatit({ id: x.r.id, termen: '' }) }} style={btn(C.rosu)}>✗ Nu a plătit</button>}
                  </>}
                </span>
                {nuPlatit?.id === x.r.id && (
                  <div data-sanatate-nu-zona style={{ width: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', fontSize: 12 }}>
                    {!nuPlatit.anulez ? <>
                      <span style={{ color: C.sub }}>Mută termenul pe</span>
                      <input data-sanatate-termen-nou type="date" min={azi} value={nuPlatit.termen} onChange={e => setNuPlatit({ ...nuPlatit, termen: e.target.value })} style={{ ...inp, width: 140 }} />
                      <input data-sanatate-termen-nou-ora type="time" value={nuPlatit.ora || ''} onChange={e => setNuPlatit({ ...nuPlatit, ora: e.target.value })} title="Ora (opțional)" style={{ ...inp, width: 100 }} />
                      <button type="button" data-sanatate-muta-termen disabled={!!lucrez || !nuPlatit.termen} onClick={() => void mutaTermen(x.r, nuPlatit.termen, nuPlatit.ora || '')} style={{ ...btn(C.galben), opacity: nuPlatit.termen ? 1 : 0.5 }}>Mută</button>
                      <span style={{ color: C.sub }}>sau</span>
                      <button type="button" data-sanatate-anuleaza-rez onClick={() => setNuPlatit({ ...nuPlatit, anulez: true })} style={btn(C.rosu)}>Anulează rezervarea…</button>
                    </> : <>
                      <span style={{ color: C.rosu }}>Anulezi rezervarea lui <b>{x.r.nume_client || '—'}</b> ({zz(x.r.data_checkin)} → {zz(x.r.data_checkout)})? Locul din calendar se eliberează.</span>
                      <button type="button" data-sanatate-anuleaza-da disabled={!!lucrez} onClick={() => void anuleazaRez(x.r)} style={{ ...btn(C.rosu), background: 'rgba(248,113,113,0.25)' }}>Da, anulează</button>
                    </>}
                    <button type="button" onClick={() => setNuPlatit(null)} style={{ background: 'none', border: 0, padding: 0, color: C.sub, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>renunță</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* probleme */}
      {probleme.length > 0 && (
        <div data-sanatate-probleme>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: C.sub, marginBottom: 6 }}>⚠ De verificat</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {vizibile.map(p => (
              <div key={p.cheie} data-sanatate-problema={p.tip} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '7px 10px', borderRadius: 9, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <span style={{ flex: 1, minWidth: 0, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{descriere(p)}</span>
                <button type="button" data-sanatate-ignora={p.cheie} onClick={() => void ignora(p.cheie, true)} title="E în regulă așa — nu mai arăta"
                  style={{ flexShrink: 0, background: 'none', border: 0, padding: 0, color: C.sub, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>ignoră</button>
              </div>
            ))}
          </div>
          {probleme.length > 6 && <button type="button" onClick={() => setToate(v => !v)} style={{ marginTop: 6, background: 'none', border: 0, padding: 0, color: C.albastru, fontSize: 12, cursor: 'pointer' }}>{toate ? 'Arată mai puține' : `Arată toate (${probleme.length})`}</button>}
        </div>
      )}
      {nIgnorate > 0 && (
        <div style={{ marginTop: 8, fontSize: 11.5, color: C.sub }}>
          {nIgnorate} {nIgnorate === 1 ? 'ignorată' : 'ignorate'} · <button type="button" data-sanatate-reafiseaza onClick={async () => { const vechi = ign; setIgn([]); const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_IGN, valoare: '[]' }, { onConflict: 'cheie' }); if (error) { setIgn(vechi); setEroare(error.message) } }}
            style={{ background: 'none', border: 0, padding: 0, color: C.albastru, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>arată-le din nou</button>
        </div>
      )}
      {deschisa && <RezervareEditor rezervareId={deschisa} onClose={() => setDeschisa(null)} onSaved={() => { void incarca() }} />}
    </div>
  )
}

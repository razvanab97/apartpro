'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { laLei } from '@/lib/moneda'
import { deIncasatAzi, problemeRezervari, restDupaAvans, type Problema, type RandSanatate } from '@/lib/sanatateRezervari'
import { useFirmeUmbrela } from '@/lib/firmeUmbrela'
import RezervareEditor from '@/components/RezervareEditor'

// Dashboard → „Sănătatea rezervărilor” (cerut direct): ce e de încasat azi (sosesc azi / cazați, inclusiv cei care au dat
// doar avansul și au de plătit restul) + problemele rezervărilor curente și viitoare: suprapuneri / dubluri, rezervări fără
// apartament (nu apar în calendar - ex. venită prin PMS și scoasă din apartament), fără sumă, check-out înaintea check-in-ului.
// Doar citire; „ignoră” ține minte (setari sanatate_ignorate) ce e voit, ca lista să rămână curată. Clic = deschide rezervarea.

const CHEIE_IGN = 'sanatate_ignorate'
type IncasateMem = Record<string, { r: RandSanatate; rest: number; vechi: { status_plata: any; suma_incasata: any; culoare: any } }>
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
  async function marcheazaIncasat(r: RandSanatate, rest: number) {
    if (lucrez) return
    setLucrez(r.id); setEroare('')
    const { data: v, error: e0 } = await supabase.from('rezervari').select('*').eq('id', r.id).maybeSingle()
    if (e0 || !v) { setLucrez(null); setEroare('Nu am putut citi rezervarea: ' + (e0?.message || 'nu există')); return }
    const vechi = { status_plata: v.status_plata ?? null, suma_incasata: v.suma_incasata ?? null, culoare: v.culoare ?? null }
    const patch: Record<string, any> = { status_plata: 'achitat' }
    if (!(Number(v.suma_incasata) > 0) && Number(v.valoare_bruta) > 0) patch.suma_incasata = Number(v.valoare_bruta)
    if (v.culoare === 'galben') patch.culoare = null
    const { error } = await supabase.from('rezervari').update(patch).setHeader('x-sursa', 'dashboard').eq('id', r.id)
    setLucrez(null)
    if (error) { setEroare('Nu am putut marca încasarea: ' + error.message); return }
    setIncasate(m => ({ ...m, [r.id]: { r, rest, vechi } }))
    window.dispatchEvent(new CustomEvent('rezervari:modificate'))
  }
  async function anuleazaIncasat(id: string) {
    const x = incasate[id]; if (!x || lucrez) return
    setLucrez(id); setEroare('')
    const patch: Record<string, any> = { status_plata: x.vechi.status_plata, suma_incasata: x.vechi.suma_incasata }
    if (x.vechi.culoare === 'galben') patch.culoare = 'galben'
    const { error } = await supabase.from('rezervari').update(patch).setHeader('x-sursa', 'dashboard').eq('id', id)
    setLucrez(null)
    if (error) { setEroare('Nu am putut anula: ' + error.message); return }
    setIncasate(m => { const n = { ...m }; delete n[id]; return n })
    window.dispatchEvent(new CustomEvent('rezervari:modificate'))
  }

  if (!rows && !eroare) return null
  const incasari = rows ? deIncasatAzi(rows, azi) : []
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
      <div data-sanatate-incasari style={{ marginBottom: probleme.length ? 12 : 0 }}>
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
                  {x.avans > 0 && <span style={{ fontSize: 11.5, color: C.galben }}>avans {bani(x.avans, x.r.moneda)} încasat · rest</span>}
                  <b style={{ fontFamily: 'monospace', fontSize: 13.5 }}>{bani(x.rest, x.r.moneda)}</b>
                  <span style={{ fontSize: 11, color: C.sub }}>{x.sosesteAzi ? 'sosește azi' : 'cazat'}</span>
                  <button type="button" data-sanatate-incasat={x.r.id} disabled={!!lucrez} onClick={() => void marcheazaIncasat(x.r, x.rest)}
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
                <span style={{ color: C.verde, fontWeight: 700 }}>✓ Încasat</span>
                {nota(x.r)}<span style={{ minWidth: 0, overflowWrap: 'anywhere', color: C.sub }}>{x.r.nume_client || '—'} · {bani(x.rest, x.r.moneda)}{x.vechi.culoare === 'galben' ? ' · culoarea din calendar e acum normală' : ''}</span>
                <button type="button" data-sanatate-anuleaza-incasat={id} disabled={!!lucrez} onClick={() => void anuleazaIncasat(id)}
                  style={{ marginLeft: 'auto', background: 'none', border: 0, padding: 0, color: C.albastru, fontSize: 11.5, textDecoration: 'underline', cursor: 'pointer' }}>anulează</button>
              </div>
            ))}
          </div>
        )}
      </div>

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

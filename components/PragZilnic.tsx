'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { laLei, cursAzi } from '@/lib/moneda'
import { CHEIE_PRAG, citesteConfig, venitPeZi, type ConfigPrag } from '@/lib/pragZilnic'
import { verificaPeriodic } from '@/lib/verificarePeriodica'

// Bara „pragul de azi” din antetul Asistentului (cerut direct: „pe zi, în partea de sus, o baghetă care se încarcă pe parcurs
// ce ajungem la limita de 1300 și, dacă o depășim, să depășească cursorul cu verde, să se vadă și cu cât, dar mic,
// minimalist”). Venitul nopții de azi din rezervări (lib/pragZilnic); clic = detalii pe apartament + ținta (se schimbă lunar).
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const lei = (n: number) => Math.round(n).toLocaleString('ro-RO')

export default function PragZilnic() {
  const [cfg, setCfg] = useState<ConfigPrag | null>(null)
  const [v, setV] = useState<ReturnType<typeof venitPeZi> | null>(null)
  const [deschis, setDeschis] = useState(false)
  const [tintaEdit, setTintaEdit] = useState('')
  const [salvez, setSalvez] = useState(false)
  const [eroare, setEroare] = useState('')

  const incarca = useCallback(async () => {
    const zi = aziRo()
    const [{ data: s }, { data: apts }, { data: rz, error }] = await Promise.all([
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_PRAG).maybeSingle(),
      supabase.from('apartamente').select('id,nota'),
      supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,valoare_bruta,suma_incasata,moneda,status_rezervare,camera_semnalata')
        .neq('status_rezervare', 'anulata').lte('data_checkin', zi).gte('data_checkout', zi).limit(1000),
    ])
    if (error) { setEroare(error.message); return }
    const c = citesteConfig(s?.valoare)
    const cod: Record<string, string> = {}
    for (const a of apts || []) cod[a.id] = String(a.nota || '')
    const monede = [...new Set(c.fixe.map(f => String(f.moneda || 'RON').toUpperCase()).filter(m => m !== 'RON'))]
    const cursFix: Record<string, number> = { RON: 1 }
    for (const m of monede) cursFix[m] = await cursAzi(m).catch(() => 0)
    const rows = await laLei((rz || []) as any[])
    setCfg(c); setV(venitPeZi(rows, cod, c, zi, cursFix)); setEroare('')
  }, [])
  useEffect(() => {
    void incarca()
    const f = () => { void incarca() }
    window.addEventListener('rezervari:modificate', f)
    const opreste = verificaPeriodic(incarca, 5 * 60000)
    return () => { window.removeEventListener('rezervari:modificate', f); opreste() }
  }, [incarca])

  async function salveazaTinta() {
    const n = Math.round(Number(String(tintaEdit).replace(/\./g, '').replace(',', '.')))
    if (!cfg || !(n > 0)) { setEroare('Scrie o sumă în lei'); return }
    setSalvez(true); setEroare('')
    const nou = { ...cfg, tinta: n }
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_PRAG, valoare: JSON.stringify(nou) }, { onConflict: 'cheie' })
    setSalvez(false)
    if (error) { setEroare(error.message); return }
    setTintaEdit(''); void incarca()
  }

  if (!cfg || !v) return eroare ? <div data-prag-zi style={{ padding: '4px 14px', fontSize: 10.5, color: '#FCA5A5' }}>Prag azi: {eroare}</div> : null
  const peste = v.total > cfg.tinta
  // scara = max(venit, țintă): sub țintă bara albastră se umple; peste, ținta devine un reper, iar surplusul e verde
  const scara = Math.max(v.total, cfg.tinta) || 1
  const pAlb = Math.min(v.total, cfg.tinta) / scara * 100, pVerde = peste ? (v.total - cfg.tinta) / scara * 100 : 0, pReper = cfg.tinta / scara * 100

  return (
    <div data-prag-zi style={{ borderBottom: '1px solid rgba(124,155,255,0.12)', background: 'rgba(10,19,34,0.9)' }}>
      <button type="button" data-prag-zi-bara onClick={() => setDeschis(d => !d)} aria-expanded={deschis}
        title={`Venitul nopții de azi (apartamentele noastre) față de pragul de ${lei(cfg.tinta)} lei/zi · clic pentru detalii`}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '5px 14px', background: 'none', border: 0, cursor: 'pointer', color: 'rgba(214,228,244,0.7)', fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
        <span style={{ flexShrink: 0, letterSpacing: '.04em' }}>Azi</span>
        <span style={{ position: 'relative', flex: 1, height: 4, borderRadius: 4, background: 'rgba(159,215,255,0.12)', overflow: 'hidden' }}>
          <span data-prag-zi-plin style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pAlb}%`, background: peste ? '#4DA3FF' : 'linear-gradient(90deg,#2563EB,#4DA3FF)', borderRadius: 4, transition: 'width .4s' }} />
          {peste && <span data-prag-zi-verde style={{ position: 'absolute', left: `${pReper}%`, top: 0, bottom: 0, width: `${pVerde}%`, background: '#22C55E', transition: 'width .4s' }} />}
          {peste && <span style={{ position: 'absolute', left: `calc(${pReper}% - 1px)`, top: 0, bottom: 0, width: 2, background: '#0A1322' }} />}
        </span>
        <span data-prag-zi-text style={{ flexShrink: 0, color: peste ? '#4ADE80' : 'rgba(214,228,244,0.8)' }}>
          {lei(v.total)} / {lei(cfg.tinta)}{peste ? <b style={{ marginLeft: 4 }}>+{lei(v.peste)}</b> : null}
        </span>
      </button>
      {deschis && (
        <div data-prag-zi-detalii style={{ padding: '0 14px 8px', fontSize: 11, color: 'rgba(214,228,244,0.7)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px 10px', fontVariantNumeric: 'tabular-nums' }}>
            {v.lista.length ? v.lista.map(x => <span key={x.cod}><b style={{ color: '#7BC8FF', fontFamily: 'monospace' }}>{x.cod}</b> {lei(x.suma)}</span>) : <span>nicio noapte vândută azi</span>}
          </div>
          <div style={{ color: 'rgba(214,228,244,0.5)', lineHeight: 1.45 }}>
            {peste ? `Peste prag cu ${lei(v.peste)} lei.` : `Mai sunt ${lei(-v.peste)} lei până la prag.`} Valoarea brută a nopții de azi, doar apartamentele noastre ({cfg.apartamente.join(', ')}){cfg.fixe.length ? `; venit fix: ${cfg.fixe.map(f => `${f.apt} ${f.suma} ${f.moneda}/lună`).join(', ')}` : ''}.
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>Prag pe zi</span>
            <input data-prag-zi-tinta inputMode="numeric" value={tintaEdit} placeholder={String(cfg.tinta)} onChange={e => setTintaEdit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void salveazaTinta() }}
              style={{ width: 70, padding: '3px 6px', borderRadius: 6, border: '1px solid rgba(159,215,255,0.2)', background: 'rgba(5,12,24,0.6)', color: '#EAF4FF', fontSize: 11.5 }} />
            <span>lei</span>
            {tintaEdit && <button type="button" data-prag-zi-salveaza disabled={salvez} onClick={() => void salveazaTinta()}
              style={{ padding: '3px 9px', borderRadius: 6, border: '1px solid rgba(74,222,128,0.4)', background: 'rgba(74,222,128,0.1)', color: '#4ADE80', fontSize: 11, cursor: 'pointer' }}>{salvez ? '…' : 'Salvează'}</button>}
            {eroare && <span style={{ color: '#FCA5A5' }}>{eroare}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

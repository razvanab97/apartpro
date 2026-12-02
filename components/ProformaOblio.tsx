'use client'
import { useEffect, useState } from 'react'
import { ExternalLink, FileText, Loader2, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'

// Factura PROFORMĂ prin Oblio, în tabul Factură al rezervării (cerut direct: „să avem și factura proforma, înainte de
// factură, acolo unde vrem să facem, prin Oblio — să putem selecta firma”). Firma emitentă, seria de proforme și cota de
// TVA vin din contul Oblio (prin ContaFlow); ultima firmă aleasă se ține minte. Clientul = firma rezervării (🏢, factură
// pe firmă) sau oaspetele. Proforma nu e fiscală: nu ajunge în SPV și nu schimbă „Facturare”.

type Firma = { cif: string; nume: string; serii: string[]; tva: { nume: string; procent: number; implicit: boolean }[] }
type Proforma = { serie: string; numar: string; link: string | null; firma: string; data: string; suma: number; client?: string; la: string }
const CHEIE_FIRMA = 'proforma_firma_aleasa'
const azi = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const lei = (n: number) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const zz = (d: string) => d ? d.split('-').reverse().join('.') : ''
const lbl: React.CSSProperties = { fontSize: 11.5, fontWeight: 600, color: 'rgba(186,214,255,0.65)', marginBottom: 5, display: 'block' }

export default function ProformaOblio({ rezervareId, activ, client, numeClient, suma, sumaText, nesalvat }: {
  rezervareId?: string; activ: boolean; client: { pj?: boolean; firma?: string; cui?: string } & Record<string, any>; numeClient: string
  suma: number | ''; sumaText: string; nesalvat: boolean
}) {
  const [firme, setFirme] = useState<Firma[] | null>(null)
  const [eroareFirme, setEroareFirme] = useState('')
  const [cif, setCif] = useState(''), [serie, setSerie] = useState(''), [tva, setTva] = useState(''), [data, setData] = useState(azi())
  const [lista, setLista] = useState<Proforma[]>([])
  const [etapa, setEtapa] = useState<'idle' | 'confirm' | 'trimit'>('idle')
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({})

  useEffect(() => {
    if (!activ || firme) return
    fetch('/api/proforma-oblio', { cache: 'no-store' }).then(r => r.json()).then(o => {
      if (!Array.isArray(o?.firme)) { setEroareFirme(o?.error || 'Nu am putut citi firmele din Oblio'); return }
      setFirme(o.firme)
      let ales = ''; try { ales = localStorage.getItem(CHEIE_FIRMA) || '' } catch {}
      const f = o.firme.find((x: Firma) => x.cif === ales && x.serii.length) || o.firme.find((x: Firma) => x.serii.length) || o.firme[0]
      if (f) alegeFirma(f)
    }).catch(() => setEroareFirme('Nu am putut citi firmele din Oblio'))
  }, [activ, firme])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!activ || !rezervareId) { setLista([]); return }
    supabase.from('setari').select('valoare').eq('cheie', `proforme_${rezervareId}`).maybeSingle().then(({ data }) => {
      try { const v = JSON.parse(data?.valoare || '[]'); setLista(Array.isArray(v) ? v : []) } catch { setLista([]) }
    })
  }, [activ, rezervareId])

  function alegeFirma(f: Firma) {
    setCif(f.cif); setSerie(f.serii[0] || ''); const t0 = f.tva.find(x => x.implicit) || f.tva[0]; setTva(t0 ? `${t0.nume}|${t0.procent}` : ''); setEtapa('idle'); setMsg({})
    try { localStorage.setItem(CHEIE_FIRMA, f.cif) } catch {}
  }
  const f = firme?.find(x => x.cif === cif)
  const catreCine = client.pj && client.firma ? `${client.firma}${client.cui ? ` (CUI ${client.cui})` : ''}` : numeClient || '—'
  const motiv = !rezervareId ? 'Salvează întâi rezervarea' : nesalvat ? 'Se salvează modificările…' : !f ? '' : !f.serii.length ? `${f.nume} nu are serie de proforme în Oblio — creeaz-o în Oblio (Setări → Serii documente → Proformă)` : ''

  async function emite() {
    setEtapa('trimit'); setMsg({})
    try {
      const r = await fetch('/api/proforma-oblio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rezervareId, cif, serie, tva, dataEmitere: data, client, suma: Number(suma) > 0 ? Number(suma) : null }) })
      const o = await r.json().catch(() => ({}))
      if (!r.ok || !o.numar) { setMsg({ err: o.error || 'Emiterea proformei a eșuat' }); setEtapa('idle'); return }
      setLista(l => [...l, o]); setEtapa('idle')
      setMsg({ ok: `✓ Proforma ${o.serie} ${o.numar} emisă pe ${o.firma}${o.avertisment ? ` — ${o.avertisment}` : ''}` })
    } catch (e) { setMsg({ err: e instanceof Error ? e.message : 'Emiterea proformei a eșuat' }); setEtapa('idle') }
  }

  return (
    <div data-proforma>
      {lista.length > 0 && (
        <div data-proforme-emise style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {lista.map((p, i) => (
            <div key={i} className="rz-invoice">
              <FileText size={16} style={{ color: '#7BC8FF', flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>Proformă {p.serie} {p.numar}</div>
                <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)' }}>{p.firma} · {zz(p.data)} · {lei(Number(p.suma) || 0)} lei{p.client ? ` · ${p.client}` : ''}</div>
              </div>
              {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="rz-btn" style={{ marginLeft: 'auto' }}>PDF <ExternalLink size={12} /></a>}
            </div>
          ))}
        </div>
      )}
      {eroareFirme ? <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> {eroareFirme}</div>
        : !firme ? <div style={{ fontSize: 12, color: 'rgba(186,214,255,0.6)' }}><Loader2 size={12} className="rz-spin" /> Se încarcă firmele din Oblio…</div>
        : <>
          <div className="rz-grid rz-2" style={{ marginBottom: 8 }}>
            <div>
              <span style={lbl}>Firma care emite</span>
              <select data-proforma-firma value={cif} onChange={e => { const x = firme.find(y => y.cif === e.target.value); if (x) alegeFirma(x) }}>
                {firme.map(x => <option key={x.cif} value={x.cif}>{x.nume}{x.serii.length ? '' : ' (fără serie de proforme)'}</option>)}
              </select>
            </div>
            <div><span style={lbl}>Data proformei</span><input data-proforma-data type="date" value={data} onChange={e => { setData(e.target.value); setEtapa('idle') }} /></div>
            {f && f.serii.length > 1 && <div><span style={lbl}>Serie</span><select data-proforma-serie value={serie} onChange={e => setSerie(e.target.value)}>{f.serii.map(s => <option key={s} value={s}>{s}</option>)}</select></div>}
            {f && f.tva.length > 0 && <div><span style={lbl}>TVA</span><select data-proforma-tva value={tva} onChange={e => setTva(e.target.value)}>{f.tva.map(t => <option key={`${t.nume}|${t.procent}`} value={`${t.nume}|${t.procent}`}>{t.nume} ({t.procent}%)</option>)}</select></div>}
          </div>
          {etapa === 'confirm' && f ? (
            <div className="rz-confirm" data-proforma-confirm>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                Emiți proforma <b>{serie}</b> pe <b>{f.nume}</b> pentru <b>{catreCine}</b>: <b>{sumaText}</b>, din {zz(data)}{tva ? `, TVA ${tva.replace('|', ' ')}%` : ''}.
                <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)', marginTop: 4 }}>Proforma nu e factură fiscală: nu ajunge în SPV, iar factura o emiți după, ca de obicei.</div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button type="button" className="rz-btn" onClick={() => setEtapa('idle')}>Renunță</button>
                <button type="button" data-proforma-da className="rz-btn rz-btn-go" onClick={() => void emite()}>Da, emite proforma</button>
              </div>
            </div>
          ) : (
            <button type="button" data-proforma-emite className="rz-btn" style={{ width: '100%', justifyContent: 'center', padding: '10px 12px' }}
              disabled={!!motiv || !f || etapa === 'trimit'} onClick={() => { setMsg({}); setEtapa('confirm') }}>
              {etapa === 'trimit' ? <><Loader2 size={14} className="rz-spin" /> Se emite…</> : <><FileText size={14} /> Emite proformă{f ? ` (${f.nume}${serie ? ' · ' + serie : ''})` : ''}</>}
            </button>
          )}
          {motiv && <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)', marginTop: 6 }}>{motiv}</div>}
          {!motiv && etapa === 'idle' && <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.5)', marginTop: 6 }}>Pentru: {catreCine} · {sumaText}</div>}
        </>}
      {msg.err && <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> {msg.err}</div>}
      {msg.ok && <div className="rz-msg" data-proforma-ok>{msg.ok}</div>}
    </div>
  )
}

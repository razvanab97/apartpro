'use client'
import { useEffect, useState } from 'react'
import { ExternalLink, FileText, Loader2, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'

// Factura PROFORMĂ prin Oblio, în tabul Factură al rezervării (cerut direct: „să avem și factura proforma, înainte de
// factură, acolo unde vrem să facem, prin Oblio — să putem selecta firma”). Firma emitentă, seria de proforme și cota de
// TVA vin din contul Oblio (prin ContaFlow); ultima firmă aleasă se ține minte. Clientul = firma rezervării (🏢, factură
// pe firmă) sau oaspetele. Proforma nu e fiscală: nu ajunge în SPV și nu schimbă „Facturare”.

type Firma = { cif: string; nume: string; serii: string[]; seriiFactura?: string[]; tva: { nume: string; procent: number; implicit: boolean }[] }
type Proforma = { serie: string; numar: string; link: string | null; firma: string; cif?: string; data: string; suma: number; client?: string; la: string
  platita_la?: string | null; factura?: { serie: string; numar: string; link: string | null; data?: string } | null }
const CHEIE_FIRMA = 'proforma_firma_aleasa'
const azi = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const lei = (n: number) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const zz = (d: string) => d ? d.split('-').reverse().join('.') : ''
const lbl: React.CSSProperties = { fontSize: 11.5, fontWeight: 600, color: 'rgba(186,214,255,0.65)', marginBottom: 5, display: 'block' }

export default function ProformaOblio({ rezervareId, activ, client, numeClient, suma, sumaText, nesalvat, facturaRh, onFacturata }: {
  rezervareId?: string; activ: boolean; client: { pj?: boolean; firma?: string; cui?: string } & Record<string, any>; numeClient: string
  suma: number | ''; sumaText: string; nesalvat: boolean
  facturaRh?: string | null          // factura RH a rezervării (dacă există, proforma nu se mai transformă în factură)
  onFacturata?: () => void           // fereastra rezervării trece pe „Facturată” (și în „original”, ca salvarea automată să nu rescrie)
}) {
  const [firme, setFirme] = useState<Firma[] | null>(null)
  const [eroareFirme, setEroareFirme] = useState('')
  const [cif, setCif] = useState(''), [serie, setSerie] = useState(''), [tva, setTva] = useState(''), [data, setData] = useState(azi())
  const [lista, setLista] = useState<Proforma[]>([])
  // restrânsă implicit (cerut direct: „zona de proformă să se restrângă și doar când apăsăm să se extindă”); proformele
  // deja emise rămân la vedere (plătită / Transformă în factură)
  const [extins, setExtins] = useState(false)
  const [etapa, setEtapa] = useState<'idle' | 'confirm' | 'trimit'>('idle')
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({})
  // „Transformă în factură” pe proforma i: seria de facturi + data, cu confirmare
  const [conv, setConv] = useState<{ i: number; serie: string; data: string; trimit?: boolean } | null>(null)
  const [platSalvez, setPlatSalvez] = useState<number | null>(null)
  // ultima factură a firmei (orice serie) - nu se poate factura cu o dată mai veche (cerut direct)
  const [ultimaF, setUltimaF] = useState<{ cif: string; stare: 'incarc' | 'ok' | 'eroare'; data?: string; numar?: string } | null>(null)
  function deschideConv(i: number, cif: string | undefined, serie: string) {
    setMsg({}); setConv({ i, serie, data: azi() })
    if (!cif) { setUltimaF(null); return }
    setUltimaF({ cif, stare: 'incarc' })
    fetch(`/api/proforma-oblio?ultima=${encodeURIComponent(cif)}`, { cache: 'no-store' }).then(r => r.json().then(o => ({ ok: r.ok, o }))).then(({ ok, o }) => {
      if (!ok || o.error) { setUltimaF({ cif, stare: 'eroare' }); return }
      const u = o.ultima
      setUltimaF({ cif, stare: 'ok', data: u?.data, numar: u?.numar })
      if (u?.data) setConv(c => c && c.data < u.data ? { ...c, data: u.data > azi() ? azi() : u.data } : c)
    }).catch(() => setUltimaF({ cif, stare: 'eroare' }))
  }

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

  async function peProforma(i: number, corp: Record<string, any>) {
    const r = await fetch('/api/proforma-oblio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rezervareId, index: i, ...corp }) })
    const o = await r.json().catch(() => ({}))
    if (Array.isArray(o.lista)) setLista(o.lista)
    return { ok: r.ok && Array.isArray(o.lista), o }
  }
  async function platita(i: number, da: boolean) {
    setPlatSalvez(i); setMsg({})
    const { ok, o } = await peProforma(i, { actiune: 'platita', platita: da }).catch(() => ({ ok: false, o: {} as any }))
    if (!ok) setMsg({ err: o.error || 'Nu am putut salva' })
    setPlatSalvez(null)
  }
  async function transforma() {
    if (!conv) return
    setConv({ ...conv, trimit: true }); setMsg({})
    const { ok, o } = await peProforma(conv.i, { actiune: 'factura', serieFactura: conv.serie, dataEmitere: conv.data }).catch(e => ({ ok: false, o: { error: e instanceof Error ? e.message : '' } as any }))
    if (!ok) {
      // refuz pentru dată: ContaFlow întoarce și ultima factură a firmei -> se actualizează pe loc
      if (o.ultima?.data && ultimaF) setUltimaF({ ...ultimaF, stare: 'ok', data: o.ultima.data, numar: o.ultima.numar })
      setMsg({ err: o.error || 'Emiterea facturii a eșuat' }); setConv({ ...conv, trimit: false }); return
    }
    const fa = o.factura || o.lista?.[conv.i]?.factura
    setConv(null); onFacturata?.()
    setMsg({ ok: `✓ Factura ${fa?.serie || ''} ${fa?.numar || ''} emisă din proformă${o.avertisment ? ` — ${o.avertisment}` : ''}` })
  }
  const facturaDinProforma = lista.find(p => p.factura?.numar)?.factura

  return (
    <div data-proforma>
      {lista.length > 0 && (
        <div data-proforme-emise style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {lista.map((p, i) => {
            const fp = firme?.find(x => x.cif === p.cif), seriiF = fp?.seriiFactura || []
            const poateFactura = !p.factura?.numar && !facturaDinProforma && !facturaRh
            return (
              <div key={i} data-proforma-emisa={i} className="rz-invoice" style={{ flexWrap: 'wrap', rowGap: 8 }}>
                <FileText size={16} style={{ color: '#7BC8FF', flexShrink: 0 }} />
                <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                  <div style={{ fontWeight: 700 }}>Proformă {p.serie} {p.numar}
                    {p.platita_la && <span data-proforma-platita style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, color: '#4ADE80' }}>✓ plătită {zz(p.platita_la.slice(0, 10))}</span>}
                  </div>
                  <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)' }}>{p.firma} · {zz(p.data)} · {lei(Number(p.suma) || 0)} lei{p.client ? ` · ${p.client}` : ''}</div>
                  {p.factura?.numar && <div data-proforma-factura style={{ fontSize: 12, fontWeight: 700, color: '#4ADE80', marginTop: 3 }}>→ Factura {p.factura.serie} {p.factura.numar}{p.factura.data ? ` din ${zz(p.factura.data)}` : ''}
                    {p.factura.link && <a href={p.factura.link} target="_blank" rel="noopener noreferrer" style={{ marginLeft: 8, color: '#7BC8FF', fontWeight: 600 }}>PDF factură <ExternalLink size={11} /></a>}</div>}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginLeft: 'auto' }}>
                  {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="rz-btn">PDF <ExternalLink size={12} /></a>}
                  <button type="button" data-proforma-plata={i} className="rz-btn" disabled={platSalvez === i} onClick={() => void platita(i, !p.platita_la)}>
                    {platSalvez === i ? <Loader2 size={12} className="rz-spin" /> : p.platita_la ? 'Nu e plătită' : '✓ Plătită'}
                  </button>
                  {poateFactura && <button type="button" data-proforma-transforma={i} className="rz-btn rz-btn-go" disabled={!fp || !seriiF.length || nesalvat}
                    title={!fp ? 'Se încarcă firmele din Oblio…' : !seriiF.length ? `${p.firma} nu are serie de facturi în Oblio` : 'Emite factura fiscală pe baza acestei proforme'}
                    onClick={() => deschideConv(i, p.cif, seriiF[0])}>Transformă în factură</button>}
                </div>
                {conv?.i === i && fp && (() => {
                  const u = ultimaF?.cif === p.cif ? ultimaF : null, prea = !!u?.data && conv.data < u.data, imposibil = !!u?.data && u.data > azi()
                  return (
                  <div data-proforma-conv className="rz-confirm" style={{ flexBasis: '100%' }}>
                    <div data-proforma-ultima style={{ fontSize: 12, marginBottom: 8, color: u?.stare === 'eroare' ? '#FCD34D' : 'rgba(186,214,255,0.7)' }}>
                      {!u || u.stare === 'incarc' ? <><Loader2 size={11} className="rz-spin" /> Se verifică ultima factură a firmei {p.firma}…</>
                        : u.stare === 'eroare' ? <>Ultima factură a firmei nu s-a putut citi acum — data e verificată oricum la emitere.</>
                        : u.data ? <>Ultima factură {p.firma}: <b style={{ color: '#EAF4FF' }}>{u.numar}</b> din <b style={{ color: '#EAF4FF' }}>{zz(u.data)}</b> · nu se poate factura cu o dată mai veche</>
                        : <>{p.firma} nu are încă nicio factură în Oblio.</>}
                    </div>
                    <div className="rz-grid rz-2" style={{ marginBottom: 8 }}>
                      {seriiF.length > 1 && <div><span style={lbl}>Seria facturii</span><select data-proforma-conv-serie value={conv.serie} onChange={e => setConv({ ...conv, serie: e.target.value })}>{seriiF.map(s => <option key={s} value={s}>{s}</option>)}</select></div>}
                      <div><span style={lbl}>Data facturii</span><input data-proforma-conv-data type="date" min={u?.data && !imposibil ? u.data : undefined} max={azi()} value={conv.data} onChange={e => setConv({ ...conv, data: e.target.value })} /></div>
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                      Emiți factura <b>{conv.serie}</b> pe <b>{p.firma}</b>, din {zz(conv.data)}, pe baza proformei <b>{p.serie} {p.numar}</b> ({lei(Number(p.suma) || 0)} lei).
                      <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)', marginTop: 4 }}>Factura e document fiscal: Oblio preia clientul și sumele din proformă, iar trimiterea în SPV (e-Factura) urmează setările firmei în Oblio. Rezervarea trece pe „Facturată”; o stornare se face din Oblio.</div>
                    </div>
                    {prea && <div data-proforma-conv-prea className="rz-msg rz-msg-err" style={{ marginTop: 8 }}><AlertTriangle size={13} /> {imposibil
                      ? `Ultima factură a firmei e din ${zz(u!.data!)}, după azi — nu se poate factura azi pe ${p.firma}.`
                      : `Interzis: data e înaintea ultimei facturi a firmei (${zz(u!.data!)}) — alege această dată sau una ulterioară.`}</div>}
                    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                      <button type="button" className="rz-btn" disabled={conv.trimit} onClick={() => setConv(null)}>Renunță</button>
                      <button type="button" data-proforma-conv-da className="rz-btn rz-btn-go" disabled={conv.trimit || !conv.data || conv.data > azi() || prea || u?.stare === 'incarc'} onClick={() => void transforma()}>
                        {conv.trimit ? <><Loader2 size={14} className="rz-spin" /> Se emite…</> : 'Da, emite factura'}
                      </button>
                    </div>
                  </div>
                  ) })()}
              </div>
            )
          })}
          {!facturaDinProforma && facturaRh && <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.55)' }}>Rezervarea are deja factura {facturaRh} — proformele nu se mai transformă în factură.</div>}
        </div>
      )}
      {!extins ? (
        <button type="button" data-proforma-extinde className="rz-btn" aria-expanded={false} onClick={() => setExtins(true)}
          style={{ width: '100%', justifyContent: 'space-between', padding: '9px 12px', color: 'rgba(186,214,255,0.75)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileText size={14} /> {lista.length ? 'Emite altă proformă' : 'Emite proformă'}</span>
          <span aria-hidden style={{ fontSize: 11 }}>▾</span>
        </button>
      ) : <>
      <button type="button" data-proforma-restrange aria-expanded onClick={() => { setExtins(false); setEtapa('idle') }} disabled={etapa === 'trimit'}
        style={{ background: 'none', border: 0, padding: 0, marginBottom: 8, color: 'rgba(186,214,255,0.6)', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline' }}>▴ Restrânge</button>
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
      </>}
      {msg.err && <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> {msg.err}</div>}
      {msg.ok && <div className="rz-msg" data-proforma-ok>{msg.ok}</div>}
    </div>
  )
}

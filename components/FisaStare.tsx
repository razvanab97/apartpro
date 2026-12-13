'use client'
import { Fragment, useEffect, useState } from 'react'
import { linkFisa, valideazaFisa, type Fisa } from '@/lib/fisaCazare'
import { prezeturi, candText, ramas, accesBlocat, acumMs } from '@/lib/accesProgramat'

// Fișa de cazare în apartpro (fila WhatsApp a rezervării): completată / necompletată, linkul personal și butonul de
// urgență „acces fără fișă” - discret, cu confirmare (cerut direct: „buton de urgență, dar nu foarte evident, astfel
// încât să nu profite oaspeții”). Oaspetele nu are niciun buton de ocolire: pe pagina lui e doar WhatsApp-ul nostru.

type Stare = { acces_de_la?: string | null; checkin?: string | null; oprit?: boolean; valabil?: boolean; dateAct?: boolean; precompletata?: boolean; completata_la?: string | null; date?: any; fara_fisa?: boolean; fara_fisa_la?: string | null }
const ora = (s?: string | null) => s ? new Date(s).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }) : ''
const SCOP: Record<string, string> = { turism: 'Turism', afaceri: 'Afaceri', altul: 'Altul' }
const CAMP: Record<string, string> = { nume: 'numele', prenume: 'prenumele', cnp: 'CNP-ul', tara_domiciliu: 'țara', localitate: 'localitatea', adresa: 'adresa' }
const lipsaFisa = (d: Fisa) => Object.keys(valideazaFisa({ ...d, acord: true, scop: d.scop || 'turism' })).map(k => CAMP[k] || k)

// areGhid: locația are ghid de check-in (doar acolo există date de acces în link de programat); onAcces: ora de activare -> mesajele
// onScurta (Update 383): datele din act sunt complete -> oaspetele primește fișa scurtă (mesajele spun „doar verificați și confirmați”)
export default function FisaStare({ rezId, activ, areGhid, onAcces, onScurta }: { rezId?: string; activ: boolean; areGhid?: boolean; onAcces?: (la: string | null) => void; onScurta?: (da: boolean) => void }) {
  const [s, setS] = useState<Stare | null>(null)
  const [vezi, setVezi] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [copiat, setCopiat] = useState(false)
  const [err, setErr] = useState('')
  const [prog, setProg] = useState(false)       // panoul de programare deschis
  const [manual, setManual] = useState('')      // ora aleasă de mână (datetime-local)
  const [, setTic] = useState(0)                // „peste … ” se actualizează
  useEffect(() => { if (!s?.acces_de_la) return; const id = setInterval(() => setTic(x => x + 1), 30_000); return () => clearInterval(id) }, [s?.acces_de_la])
  useEffect(() => { onAcces?.(s?.acces_de_la || null) }, [s?.acces_de_la])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onScurta?.(!!s?.precompletata && !s?.completata_la) }, [s?.precompletata, s?.completata_la])   // eslint-disable-line react-hooks/exhaustive-deps

  const incarca = () => { if (rezId) fetch(`/api/fisa-admin/${rezId}`, { cache: 'no-store' }).then(r => r.json()).then(d => d?.ok && setS(d)).catch(() => {}) }
  useEffect(() => { if (activ && rezId) incarca() }, [activ, rezId])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!rezId || !s || s.oprit) return null

  async function urgenta(da: boolean) {
    setErr('')
    const r = await fetch(`/api/fisa-admin/${rezId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urgenta: da }) }).then(x => x.json()).catch(() => null)
    if (!r?.ok) { setErr(r?.eroare || 'Nu am putut salva'); return }
    setConfirm(false); incarca()
  }
  // Update 380 (cerut direct: „să putem selecta - doar la cele pe care le luăm personal - o oră de la care oaspetele are acces
  // în link”): până la ora setată, linkul arată pagina de așteptare (rezervarea + în cât timp apar datele de acces)
  async function programeaza(la: string | null) {
    setErr('')
    const r = await fetch(`/api/fisa-admin/${rezId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acces_de_la: la }) }).then(x => x.json()).catch(() => null)
    if (!r?.ok) { setErr(r?.eroare || 'Nu am putut salva ora'); return }
    setProg(false); setManual(''); setS(x => x && { ...x, acces_de_la: r.acces_de_la })
  }
  const link = linkFisa(rezId), d = s.date || {}
  const [icon, titlu, sub, culoare] = s.completata_la ? ['✅', 'Fișă de cazare completată', ora(s.completata_la), '#4ADE80']
    : s.precompletata ? ['🪪', 'Fișă scurtă — datele din buletin sunt salvate', 'oaspetele doar verifică, confirmă și alege scopul șederii, apoi vede datele de acces', '#7BC8FF']
    // Update 383: date din act salvate, dar incomplete -> oaspetele ar completa fișa întreagă; spunem ce lipsește
    : d.precompletata ? ['🪪', 'Date din buletin incomplete — oaspetele primește fișa întreagă', `lipsește: ${lipsaFisa(d).join(', ') || '—'} · completează în fila Rezervare → Date de identificare și primește fișa scurtă`, '#FCD34D']
    : s.dateAct ? ['🪪', 'Fără fișă — avem datele din buletin', 'rezervare directă: oaspetele vede direct datele de acces', '#7BC8FF']
    : s.fara_fisa ? ['🔓', 'Acces fără fișă (urgență)', ora(s.fara_fisa_la), '#FCD34D']
    : ['⏳', 'Fișa de cazare necompletată', 'oaspetele vede datele de acces după ce o completează', '#FCA5A5']

  return (
    <div data-fisa-stare style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '11px 14px', borderRadius: 12, border: `1px solid ${culoare}40`, background: `${culoare}0d`, marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 18 }} aria-hidden>{icon}</span>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: culoare }}>{titlu}</div>
          <div style={{ fontSize: 12, color: 'rgba(234,244,255,.6)' }}>{sub}</div>
        </div>
        {(s.completata_la || s.precompletata) && <button type="button" className="rz-btn" data-fisa-vezi onClick={() => setVezi(v => !v)}>{vezi ? 'Ascunde' : 'Vezi fișa'}</button>}
        <button type="button" className="rz-btn" title={link} onClick={async () => { try { await navigator.clipboard.writeText(link); setCopiat(true); setTimeout(() => setCopiat(false), 1500) } catch { /* */ } }}>{copiat ? '✓ Copiat' : 'Copiază linkul'}</button>
      </div>
      {/* Update 381 (cerut direct: „să apară aici, separat, linkul cu detaliile de acces al rezervării, ca să nu-l mai căutăm”):
          linkul personal al rezervării (fișa + datele de acces), la vedere - se poate selecta, copia sau deschide */}
      <div data-fisa-link-url style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 9, border: '1px solid rgba(255,255,255,.1)', background: 'rgba(0,0,0,.25)', fontSize: 12.5 }}>
        <span aria-hidden>🔗</span>
        <span title="Linkul rezervării: fișa de cazare + datele de acces" style={{ flex: 1, minWidth: 0, fontFamily: 'ui-monospace,Menlo,monospace', color: '#9FD7FF', overflowWrap: 'anywhere', userSelect: 'all' }}>{link}</span>
        <a href={link} target="_blank" rel="noreferrer" className="rz-btn" data-fisa-link-deschide title="Deschide linkul ca oaspete (se notează și în istoric)" style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none', whiteSpace: 'nowrap' }}>Deschide ↗</a>
      </div>
      {vezi && (s.completata_la || s.precompletata) && (
        <div data-fisa-date style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: 13, padding: '8px 2px 2px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          {[['Nume', `${d.nume || ''} ${d.prenume || ''}`], ['Domiciliu', [d.adresa, d.localitate, d.tara_domiciliu].filter(Boolean).join(', ')], ['CNP / act', d.cnp], ['Scop', s.completata_la ? SCOP[d.scop] || d.scop : 'de confirmat de oaspete'], ...(d.nevoi ? [['Mai are nevoie', d.nevoi]] : []),
            ['Factură', d.pj && d.firma ? `pe firmă: ${d.firma.denumire || ''} · CUI ${d.firma.cui || ''}${d.firma.localitate ? ` · ${d.firma.localitate}` : ''}` : 'persoană fizică'],
            ...(d.din_act ? [['Din poza actului', [d.din_act.tip_act === 'pasaport' ? 'Pașaport' : 'Buletin', [d.din_act.serie, d.din_act.numar].filter(Boolean).join(' '), d.din_act.tara, d.din_act.data_nasterii && `născut(ă) ${d.din_act.data_nasterii.split('-').reverse().join('.')}`].filter(Boolean).join(' · ')]] : [])]
            .map(([k, v]) => <Fragment key={k}><span style={{ color: 'rgba(234,244,255,.55)' }}>{k}</span><span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{v || '—'}</span></Fragment>)}
        </div>
      )}
      {/* istoricul linkului de check-in: în fila Istoric a rezervării (Update 377) */}
      {areGhid && (() => {
        const deLa = s.acces_de_la || null, blocat = accesBlocat(deLa)
        return (
          <div data-acces-prog style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,.08)', fontSize: 12.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span data-acces-prog-stare style={{ flex: '1 1 220px', minWidth: 0, color: blocat ? '#FCD34D' : 'rgba(234,244,255,.6)' }}>
                {blocat ? <>🕒 Datele de acces apar în link la <b style={{ color: '#fff' }}>{candText(deLa!)}</b> (peste {ramas(Date.parse(deLa!) - acumMs())}) — până atunci oaspetele vede rezervarea și cât mai are de așteptat</>
                  : deLa ? <>🕒 Datele de acces sunt active din {candText(deLa)}</>
                  : <>🕒 Datele de acces apar în link imediat după fișă</>}
              </span>
              <button type="button" className="rz-btn" data-acces-prog-btn onClick={() => setProg(v => !v)}>{prog ? 'Închide' : blocat ? 'Schimbă ora' : 'Programează ora…'}</button>
              {deLa && <button type="button" className="rz-btn" data-acces-prog-sterge onClick={() => programeaza(null)}>{blocat ? 'Activează acum' : 'Scoate'}</button>}
            </div>
            {prog && (
              <div data-acces-prog-panou style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {prezeturi(new Date(), s.checkin).map(p => (
                  <button key={p.k} type="button" className="rz-btn" data-acces-prezet={p.k} onClick={() => programeaza(p.la)} title={candText(p.la)}>
                    {p.text} <span style={{ opacity: .6, fontWeight: 500 }}>· {candText(p.la)}</span>
                  </button>
                ))}
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <input type="datetime-local" data-acces-manual value={manual} onChange={e => setManual(e.target.value)} style={{ width: 'auto', padding: '6px 8px' }} />
                  <button type="button" className="rz-btn" data-acces-manual-ok disabled={!manual} onClick={() => manual && programeaza(new Date(manual).toISOString())}>Setează</button>
                </span>
              </div>
            )}
            {err && <span data-acces-prog-eroare style={{ color: '#FCA5A5' }}>{err}</span>}
          </div>
        )
      })()}
      {/* urgența: un link mic, gri, cu confirmare - nu un buton la vedere */}
      {!s.completata_la && (!s.dateAct || s.precompletata) && (
        <div style={{ fontSize: 11.5, color: 'rgba(234,244,255,.4)' }}>
          {s.fara_fisa
            ? <button type="button" data-fisa-urgenta-off onClick={() => urgenta(false)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>cere din nou fișa</button>
            : !confirm
              ? <button type="button" data-fisa-urgenta onClick={() => setConfirm(true)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>acces fără fișă…</button>
              : <span>Oaspetele va vedea datele de acces fără să completeze fișa. <button type="button" data-fisa-urgenta-da onClick={() => urgenta(true)} style={{ background: 'none', border: 0, padding: 0, color: '#FCD34D', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Da, deblochează</button> · <button type="button" onClick={() => setConfirm(false)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Renunță</button></span>}
          {err && <span style={{ color: '#FCA5A5', marginLeft: 8 }}>{err}</span>}
        </div>
      )}
    </div>
  )
}

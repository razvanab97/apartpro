'use client'
import { Fragment, useEffect, useState } from 'react'
import { linkFisa } from '@/lib/fisaCazare'

// Fișa de cazare în apartpro (fila WhatsApp a rezervării): completată / necompletată, linkul personal și butonul de
// urgență „acces fără fișă” - discret, cu confirmare (cerut direct: „buton de urgență, dar nu foarte evident, astfel
// încât să nu profite oaspeții”). Oaspetele nu are niciun buton de ocolire: pe pagina lui e doar WhatsApp-ul nostru.

type Stare = { oprit?: boolean; valabil?: boolean; dateAct?: boolean; precompletata?: boolean; completata_la?: string | null; date?: any; fara_fisa?: boolean; fara_fisa_la?: string | null }
const ora = (s?: string | null) => s ? new Date(s).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }) : ''
const SCOP: Record<string, string> = { turism: 'Turism', afaceri: 'Afaceri', altul: 'Altul' }

export default function FisaStare({ rezId, activ }: { rezId?: string; activ: boolean }) {
  const [s, setS] = useState<Stare | null>(null)
  const [vezi, setVezi] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [copiat, setCopiat] = useState(false)
  const [err, setErr] = useState('')

  const incarca = () => { if (rezId) fetch(`/api/fisa-admin/${rezId}`, { cache: 'no-store' }).then(r => r.json()).then(d => d?.ok && setS(d)).catch(() => {}) }
  useEffect(() => { if (activ && rezId) incarca() }, [activ, rezId])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!rezId || !s || s.oprit) return null

  async function urgenta(da: boolean) {
    setErr('')
    const r = await fetch(`/api/fisa-admin/${rezId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urgenta: da }) }).then(x => x.json()).catch(() => null)
    if (!r?.ok) { setErr(r?.eroare || 'Nu am putut salva'); return }
    setConfirm(false); incarca()
  }
  const link = linkFisa(rezId), d = s.date || {}
  const [icon, titlu, sub, culoare] = s.completata_la ? ['✅', 'Fișă de cazare completată', ora(s.completata_la), '#4ADE80']
    : s.precompletata ? ['🪪', 'Fișă scurtă — datele din buletin sunt salvate', 'oaspetele confirmă doar scopul (și ce mai are nevoie), apoi vede datele de acces', '#7BC8FF']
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
      {vezi && (s.completata_la || s.precompletata) && (
        <div data-fisa-date style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', fontSize: 13, padding: '8px 2px 2px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          {[['Nume', `${d.nume || ''} ${d.prenume || ''}`], ['Domiciliu', [d.adresa, d.localitate, d.tara_domiciliu].filter(Boolean).join(', ')], ['CNP / act', d.cnp], ['Scop', s.completata_la ? SCOP[d.scop] || d.scop : 'de confirmat de oaspete'], ...(d.nevoi ? [['Mai are nevoie', d.nevoi]] : []),
            ['Factură', d.pj && d.firma ? `pe firmă: ${d.firma.denumire || ''} · CUI ${d.firma.cui || ''}${d.firma.localitate ? ` · ${d.firma.localitate}` : ''}` : 'persoană fizică'],
            ...(d.din_act ? [['Din poza actului', [d.din_act.tip_act === 'pasaport' ? 'Pașaport' : 'Buletin', [d.din_act.serie, d.din_act.numar].filter(Boolean).join(' '), d.din_act.tara, d.din_act.data_nasterii && `născut(ă) ${d.din_act.data_nasterii.split('-').reverse().join('.')}`].filter(Boolean).join(' · ')]] : [])]
            .map(([k, v]) => <Fragment key={k}><span style={{ color: 'rgba(234,244,255,.55)' }}>{k}</span><span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{v || '—'}</span></Fragment>)}
        </div>
      )}
      {/* istoricul linkului de check-in: în fila Istoric a rezervării (Update 377) */}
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

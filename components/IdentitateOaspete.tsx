'use client'
import { useMemo, useState } from 'react'
import { identitateRezervare, nastereDinCnp, type Fisa, type IdentitateManuala } from '@/lib/fisaCazare'

// „Date de identificare” în fila Rezervare (Update 379 + 382, cerut direct: „să văd numele clientului și toate detaliile
// despre el, mai ales când sunt completate pe bază de buletin, dar și când nu sunt completate să apară secțiunile de adresă
// și CNP, ca dacă le știm noi din privat să le adăugăm”). Câmpurile sunt mereu la vedere: completate din fișă / buletin,
// altfel goale. „Salvează datele” le scrie în fișa de cazare a rezervării (aceeași ca buletinul scanat).
type FisaRez = { completata_la?: string | null; date?: Fisa | null } | null
const zz = (d: string) => d ? d.split('-').reverse().join('.') : ''

function initial(fisa: FisaRez, numeClient: string, observatii: string): IdentitateManuala {
  const d = fisa?.date
  if (d) {
    const pas = d.din_act?.tip_act === 'pasaport'
    return { prenume: d.prenume || '', nume: d.nume || '', tip_act: pas ? 'pasaport' : 'buletin', cnp: d.cnp || '', serie: pas ? '' : d.din_act?.serie || '', numar: pas ? '' : d.din_act?.numar || '',
      tara_domiciliu: d.tara_domiciliu || '', localitate: d.localitate || '', adresa: d.adresa || '' }
  }
  const parti = String(numeClient || '').trim().split(/\s+/).filter(Boolean)
  const cnp = /CNP:\s*(\d{13})/i.exec(observatii || '')?.[1] || '', pas = /Pa[șs]aport:\s*([A-Z0-9]{5,})/i.exec(observatii || '')?.[1] || ''
  return { prenume: parti.length > 1 ? parti.slice(0, -1).join(' ') : '', nume: parti[parti.length - 1] || '', tip_act: pas && !cnp ? 'pasaport' : 'buletin', cnp: cnp || pas,
    serie: '', numar: '', tara_domiciliu: pas && !cnp ? '' : 'România', localitate: '', adresa: '' }
}

export default function IdentitateOaspete({ rezId, numeClient, observatii, fisa, cand, onSalvat }: {
  rezId: string; numeClient: string; observatii: string; fisa: FisaRez; cand: (la: string) => string; onSalvat: (date: Fisa) => void
}) {
  const start = useMemo(() => initial(fisa, numeClient, observatii), [fisa, numeClient, observatii])
  // ciorna: ce scrie omul; null = încă nimic modificat (câmpurile urmează datele încărcate)
  const [ciorna, setCiorna] = useState<IdentitateManuala | null>(null)
  const [stare, setStare] = useState<{ salvez?: boolean; ok?: boolean; eroare?: string }>({})
  const v = ciorna || start
  const modificat = !!ciorna && JSON.stringify(ciorna) !== JSON.stringify(start)
  const set = (p: Partial<IdentitateManuala>) => { setStare({}); setCiorna({ ...v, ...p }) }
  const idt = identitateRezervare({ fisa, observatii, cand })
  const pas = v.tip_act === 'pasaport'
  const nastere = !pas ? nastereDinCnp(v.cnp) : ''
  const cnpRau = !pas && v.cnp.replace(/\D/g, '').length > 0 && !nastere

  async function salveaza() {
    setStare({ salvez: true })
    const r = await fetch(`/api/fisa-admin/${rezId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identitate: v }) }).then(x => x.json()).catch(() => null)
    if (!r?.ok) { setStare({ eroare: r?.eroare || 'Nu am putut salva datele' }); return }
    setCiorna(null); setStare({ ok: true }); onSalvat(r.date)
  }

  const camp = (k: keyof IdentitateManuala, eticheta: string, o: { ph?: string; mono?: boolean; mare?: boolean; max?: number } = {}) => (
    <div style={o.mare ? { gridColumn: '1 / -1' } : undefined}>
      <div className="rz-lbl" style={{ marginBottom: 6 }}>{eticheta}</div>
      <input data-id-camp={k} value={String(v[k] || '')} maxLength={o.max} placeholder={o.ph} className={o.mono ? 'rz-mono' : undefined} onChange={e => set({ [k]: e.target.value } as Partial<IdentitateManuala>)} />
    </div>
  )

  return (
    <div data-identitate data-identitate-ton={idt.ton} style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
      <div data-identitate-sursa style={{ color: { bun: '#4ADE80', atentie: '#FCD34D', neutru: 'rgba(234,244,255,.55)' }[idt.ton], fontWeight: 600 }}>🪪 {idt.sursa}</div>
      <div className="rz-grid rz-2">
        {camp('prenume', 'Prenume', { ph: 'ex. Ion' })}
        {camp('nume', 'Nume', { ph: 'ex. Popescu' })}
      </div>
      <div style={{ display: 'flex', gap: 6 }} role="radiogroup" aria-label="Tipul actului">
        {(['buletin', 'pasaport'] as const).map(t => (
          <button key={t} type="button" role="radio" aria-checked={v.tip_act === t} data-id-act={t} className="rz-btn" onClick={() => set({ tip_act: t })}
            style={v.tip_act === t ? { borderColor: '#4DA3FF', background: 'rgba(77,163,255,.16)', color: '#fff' } : { opacity: .7 }}>{t === 'buletin' ? '🪪 Buletin / CI' : '🛂 Pașaport'}</button>
        ))}
      </div>
      <div className="rz-grid rz-2">
        <div>
          <div className="rz-lbl" style={{ marginBottom: 6 }}>{pas ? 'Nr. pașaport' : 'CNP'}</div>
          <input data-id-camp="cnp" value={v.cnp} inputMode={pas ? 'text' : 'numeric'} maxLength={pas ? 14 : 13} placeholder={pas ? 'ex. YA1234567' : '13 cifre'} className="rz-mono"
            onChange={e => set({ cnp: pas ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, '') })} style={cnpRau && v.cnp.length >= 13 ? { borderColor: 'rgba(248,113,113,.6)' } : undefined} />
          <div style={{ fontSize: 11.5, marginTop: 4, color: cnpRau && v.cnp.length >= 13 ? '#FCA5A5' : 'rgba(234,244,255,.45)' }} data-id-nastere>
            {pas ? 'la străini: numărul pașaportului ține loc de CNP' : nastere ? `născut(ă) ${zz(nastere)}` : cnpRau && v.cnp.length >= 13 ? 'CNP invalid — verifică cifrele' : ' '}
          </div>
        </div>
        {!pas ? (
          <div style={{ display: 'grid', gridTemplateColumns: '80px minmax(0,1fr)', gap: 8 }}>
            <div><div className="rz-lbl" style={{ marginBottom: 6 }}>Serie</div><input data-id-camp="serie" value={v.serie} maxLength={4} placeholder="XZ" className="rz-mono" onChange={e => set({ serie: e.target.value.toUpperCase() })} /></div>
            <div><div className="rz-lbl" style={{ marginBottom: 6 }}>Număr</div><input data-id-camp="numar" value={v.numar} maxLength={10} placeholder="123456" className="rz-mono" onChange={e => set({ numar: e.target.value.toUpperCase() })} /></div>
          </div>
        ) : <div />}
      </div>
      <div className="rz-grid rz-2">
        {camp('tara_domiciliu', 'Țara de domiciliu', { ph: 'România' })}
        {camp('localitate', 'Localitate (și județ)', { ph: 'ex. Iași, jud. Iași' })}
        {camp('adresa', 'Adresa (strada, nr., bloc, ap.)', { ph: 'ex. Str. Exemplu nr. 1, bl. A, ap. 2', mare: true, max: 200 })}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minHeight: 34 }}>
        {(modificat || stare.salvez) && <button type="button" className="rz-btn rz-btn-go" data-id-salveaza disabled={stare.salvez || (cnpRau && !pas)} onClick={() => void salveaza()}>{stare.salvez ? 'Se salvează…' : '💾 Salvează datele'}</button>}
        {modificat && !stare.salvez && <button type="button" className="rz-btn" data-id-renunta onClick={() => { setCiorna(null); setStare({}) }}>Renunță</button>}
        {stare.ok && !modificat && <span data-id-ok style={{ color: '#4ADE80', fontWeight: 600 }}>✓ Datele sunt salvate în fișa de cazare</span>}
        {stare.eroare && <span data-id-eroare style={{ color: '#FCA5A5' }}>{stare.eroare}</span>}
        {!modificat && !stare.ok && !stare.eroare && <span style={{ fontSize: 11.5, color: 'rgba(234,244,255,.4)' }}>Le poți completa sau corecta aici; se salvează în fișa de cazare a rezervării. Cu toate datele completate, oaspetele confirmă doar scopul șederii.</span>}
      </div>
    </div>
  )
}

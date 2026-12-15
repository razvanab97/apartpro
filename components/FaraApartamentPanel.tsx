'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { ultimulApartament, eLiber } from '@/lib/faraApartament'

// Calendar → „Rezervări fără apartament” (Update 389, raportat direct: două rezervări „pierdute” - scoase de pe orice
// apartament, deci invizibile în calendar, care are un rând pe apartament). Rezervările neanulate fără apartament, de acum
// 30 de zile încolo, cu apartamentul pe care au stat ultima dată (din istoric), apartamentele libere pe datele lor și
// „Pune pe …” dintr-un click sau „Deschide” (fereastra rezervării). Nu apare deloc când nu există.
type Apt = { id: string; nota?: string | null; nume: string }
type Ocupata = { id: string; apartament_id: string | null; data_checkin: string; data_checkout: string; status_rezervare: string | null; camera_semnalata: string | null }
type Rez = { id: string; nume_client: string | null; data_checkin: string; data_checkout: string; canal: string | null; valoare_bruta: number | null; suma_incasata: number | null; moneda: string | null }
const LUNI = ['ian', 'feb', 'mar', 'apr', 'mai', 'iun', 'iul', 'aug', 'sep', 'oct', 'nov', 'dec']
const fmtZi = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${LUNI[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}` }
const cand = (la: string) => new Date(la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' })
const nopti = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const ziMinus = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' }) }

// semnal: crește la fiecare reîncărcare a calendarului (ex. după salvarea din fereastra rezervării) -> lista se recitește
export default function FaraApartamentPanel({ apts, onAlocat, onDeschide, semnal = 0 }: { apts: Apt[]; onAlocat: () => void; onDeschide: (id: string) => void; semnal?: number }) {
  const [lista, setLista] = useState<Rez[]>([])
  const [ultim, setUltim] = useState<Record<string, { aptId: string; scoasaLa: string } | null>>({})
  const [ocupate, setOcupate] = useState<Ocupata[]>([])
  const [prop, setProp] = useState<Record<string, string | null>>({})
  const [alegere, setAlegere] = useState<Record<string, string>>({})
  const [deschis, setDeschis] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [mesaj, setMesaj] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('rezervari').select('id,nume_client,data_checkin,data_checkout,canal,valoare_bruta,suma_incasata,moneda')
      .is('apartament_id', null).or('status_rezervare.neq.anulata,status_rezervare.is.null').gte('data_checkout', ziMinus(30)).order('data_checkin').limit(100)
    const l = (data || []) as Rez[]
    setLista(l)
    if (!l.length) return
    const min = l[0].data_checkin, max = l.reduce((m, x) => x.data_checkout > m ? x.data_checkout : m, l[0].data_checkout)
    const [{ data: ist }, { data: oc }, { data: ap }] = await Promise.all([
      supabase.from('rezervari_istoric').select('rezervare_id,la,modificari').in('rezervare_id', l.map(x => x.id)).limit(2000),
      supabase.from('rezervari').select('id,apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata').neq('status_rezervare', 'anulata').lte('data_checkin', max).gte('data_checkout', min).limit(3000),
      supabase.from('apartamente').select('id,proprietar_id'),
    ])
    const u: Record<string, { aptId: string; scoasaLa: string } | null> = {}
    for (const r of l) u[r.id] = ultimulApartament(((ist || []) as { rezervare_id: string; la: string; modificari: Record<string, unknown> | null }[]).filter(x => x.rezervare_id === r.id))
    setUltim(u); setOcupate((oc || []) as Ocupata[])
    setProp(Object.fromEntries(((ap || []) as { id: string; proprietar_id: string | null }[]).map(a => [a.id, a.proprietar_id || null])))
  }, [])
  useEffect(() => {
    const t = setTimeout(() => { void load() }, 0)
    const re = () => { void load() }
    window.addEventListener('rezervari:modificate', re)
    return () => { clearTimeout(t); window.removeEventListener('rezervari:modificate', re) }
  }, [load])
  useEffect(() => { if (!semnal) return; const t = setTimeout(() => { void load() }, 0); return () => clearTimeout(t) }, [semnal, load])

  async function aloca(r: Rez, aptId: string) {
    setBusy(r.id); setMesaj(null)
    const { error } = await supabase.from('rezervari').update({ apartament_id: aptId, proprietar_id: prop[aptId] || null }).setHeader('x-sursa', 'calendar').eq('id', r.id)
    setBusy(null)
    const a = apts.find(x => x.id === aptId)
    if (error) { setMesaj(`Eroare: ${error.message}`); return }
    setMesaj(`✓ ${r.nume_client || 'Rezervarea'} e din nou în calendar, pe ${a?.nota || a?.nume}`)
    await load(); onAlocat()
  }

  if (!lista.length) return null
  const et = (a?: Apt) => a ? (a.nota ? `${a.nota} · ${a.nume}` : a.nume) : 'alt apartament'
  const sel: React.CSSProperties = { background: 'rgba(20,38,65,0.9)', border: '1px solid rgba(100,160,255,0.25)', borderRadius: 7, color: 'rgba(214,228,244,0.9)', fontSize: 12, padding: '5px 8px', outline: 'none', width: 220, maxWidth: '100%', flexShrink: 1 }
  const btn = (activ: boolean, culoare: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 7, border: 'none', background: activ ? culoare : 'rgba(255,255,255,0.06)', color: activ ? '#1A0606' : 'rgba(214,228,244,0.5)', fontSize: 11, fontWeight: 700, cursor: activ ? 'pointer' : 'default', whiteSpace: 'nowrap' })

  return (
    <div data-fara-apartament style={{ borderBottom: '1px solid rgba(248,113,113,0.3)', background: 'rgba(248,113,113,0.06)', flexShrink: 0 }}>
      <button onClick={() => setDeschis(d => !d)} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 20px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#FCA5A5' }}>⏸ Rezervări fără apartament (în așteptare)</span>
        <span data-fara-apartament-nr style={{ fontSize: 11, fontWeight: 700, color: '#F87171', background: 'rgba(248,113,113,0.14)', padding: '1px 8px', borderRadius: 10 }}>{lista.length} — nu apar în calendar</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'rgba(159,215,255,0.45)' }}>{deschis ? '▲ ascunde' : '▼ arată'}</span>
      </button>
      {deschis && (
        <div style={{ padding: '0 20px 12px', maxHeight: 360, overflowY: 'auto' }}>
          <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.5)', marginBottom: 8 }}>Rezervări puse „⏸ În așteptare” (fără apartament) sau scoase de pe apartament din greșeală. Alege un apartament liber și „Pune pe …” ca să apară în calendar.</div>
          {mesaj && <div data-fara-apartament-mesaj style={{ fontSize: 12, color: mesaj.startsWith('✓') ? '#4ADE80' : '#F87171', marginBottom: 8 }}>{mesaj}</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {lista.map(r => {
              const u = ultim[r.id], aptU = u ? apts.find(a => a.id === u.aptId) : undefined
              const libere = apts.filter(a => eLiber(a.id, r, ocupate))
              const uLiber = !!aptU && libere.some(a => a.id === aptU.id)
              const ales = alegere[r.id] ?? (uLiber ? aptU!.id : '')
              const suma = Number(r.valoare_bruta) || Number(r.suma_incasata) || 0
              return (
                <div key={r.id} data-fara-apartament-rand={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '7px 10px', borderRadius: 8, background: 'rgba(14,27,43,0.6)', border: '1px solid rgba(248,113,113,0.25)' }}>
                  <div style={{ minWidth: 200, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#E8F4FF' }}>{r.nume_client || '(fără nume)'}</div>
                    <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.55)' }}>
                      {fmtZi(r.data_checkin)} → {fmtZi(r.data_checkout)} · {nopti(r.data_checkin, r.data_checkout)}n{suma ? <> · <b style={{ color: '#4ADE80' }}>{Math.round(suma).toLocaleString('ro-RO')} {r.moneda || 'RON'}</b></> : null} · {r.canal || '—'}
                    </div>
                    <div data-fara-apartament-ultim style={{ fontSize: 11, color: '#FCD34D' }}>{u ? `era pe ${et(aptU)} — scoasă de pe el ${cand(u.scoasaLa)}` : 'fără apartament din istoric'}</div>
                  </div>
                  <select value={ales} onChange={e => setAlegere(x => ({ ...x, [r.id]: e.target.value }))} style={sel} data-fara-apartament-alege>
                    <option value="">{libere.length ? `— alege (${libere.length} libere) —` : '— niciun apartament liber —'}</option>
                    {libere.map(a => <option key={a.id} value={a.id}>{et(a)}{a.id === aptU?.id ? ' (unde era)' : ''}</option>)}
                  </select>
                  <button type="button" data-fara-apartament-pune disabled={!ales || busy === r.id} onClick={() => ales && aloca(r, ales)} style={btn(!!ales, '#4ADE80')}>
                    {busy === r.id ? 'Se mută…' : ales ? `Pune pe ${apts.find(a => a.id === ales)?.nota || 'apartament'}` : 'Pune pe…'}
                  </button>
                  <button type="button" data-fara-apartament-deschide onClick={() => onDeschide(r.id)} style={btn(true, '#7BC8FF')}>Deschide</button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

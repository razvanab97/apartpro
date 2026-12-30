'use client'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import { liberPeNopti, nopti as noptiLista, variante, type Varianta } from '@/lib/combinatii'
const LUNI_C = ['ian', 'feb', 'mar', 'apr', 'mai', 'iun', 'iul', 'aug', 'sep', 'oct', 'nov', 'dec']
const ziScurta = (iso: string) => `${+iso.slice(8, 10)} ${LUNI_C[+iso.slice(5, 7) - 1]}`
import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { trimiteCerere, pretTotal } from '@/lib/rezervareDinCalculator'
import { supabase } from '@/lib/supabase'
import { Modal, FormGroup, FormRow } from '@/components/ui'
import { Calculator, X, ArrowLeftRight } from 'lucide-react'
import { format } from 'date-fns'
import { ro } from 'date-fns/locale'


type Moneda = 'RON' | 'EUR' | 'USD' | 'GBP'
type Rates = { EUR: number; USD: number; GBP: number }
const MONEDE: Moneda[] = ['RON', 'EUR', 'USD', 'GBP']

function toRON(amount: number, moneda: Moneda, rates: Rates | null): number {
  if (moneda === 'RON' || !rates) return amount
  return amount * rates[moneda]
}

function fromRON(amountRON: number, moneda: Moneda, rates: Rates | null): number {
  if (moneda === 'RON' || !rates) return amountRON
  return amountRON / rates[moneda]
}

function nightsBetween(a: string, b: string): number {
  if (!a || !b) return 0
  const n = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000)
  return n > 0 ? n : 0
}

// selectorul de perioada e acum in components/RangeCalendar.tsx (exportat si de aici, pentru importurile vechi)
import { RangeCalendar } from '@/components/RangeCalendar'
export { RangeCalendar }

export default function PriceCalc() {
  const [open, setOpen] = useState(false)
  const [checkin, setCheckin] = useState('')
  const [checkout, setCheckout] = useState('')
  const [noptiInput, setNoptiInput] = useState('')
  const [mode, setMode] = useState<'perNoapte' | 'total'>('perNoapte')
  const [pretInput, setPretInput] = useState('')
  const [moneda, setMoneda] = useState<Moneda>('RON')
  const [rates, setRates] = useState<Rates | null>(null)
  const [cursDate, setCursDate] = useState<string | null>(null)
  const [apts, setApts] = useState<{ id: string; nota: string; nume: string }[]>([])
  const [disponibile, setDisponibile] = useState<{ id: string; nota: string; nume: string }[] | null>(null)
  const [checkingDisp, setCheckingDisp] = useState(false)
  const [combinate, setCombinate] = useState<Varianta[]>([])
  const router = useRouter(), pathname = usePathname()

  useEffect(() => {
    fetch('/api/curs-bnr')
      .then(r => r.json())
      .then(data => { if (data?.rates) { setRates(data.rates); setCursDate(data.date ?? null) } })
      .catch(() => {})
    Promise.resolve(supabase.from('apartamente').select('id,nota,nume').eq('status', 'activ').order('nota'))
      .then(({ data }) => setApts(data || []))
      .catch(() => {})
  }, [])

  // Aceeasi verificare de disponibilitate (interval de rezervari care se suprapune) ca la
  // Preturi live -> Calendar, cerut direct — recomanda ce apartamente sunt libere pentru
  // datele alese, fara sa astepti sa deschizi separat Calendarul.
  useEffect(() => {
    if (!checkin || !checkout || apts.length === 0) { setDisponibile(null); setCombinate([]); return }
    let cancelled = false
    setCheckingDisp(true)
    // + blocările proprietarilor și mentenanța (Update 320); din rezervări și datele, pentru variantele combinate
    Promise.all([
      supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,camera_semnalata')
        .lt('data_checkin', checkout).gt('data_checkout', checkin)
        .neq('status_rezervare', 'anulata')
        .in('apartament_id', apts.map(a => a.id)),
      supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
    ])
      .then(([{ data }, { data: bl }]) => {
        if (cancelled) return
        const rez = ((data || []) as any[]).filter(r => r.camera_semnalata !== 'NEALOCAT')
        const zile = noptiLista(checkin, checkout)
        const liber = liberPeNopti(apts, rez, blocariDinSetari(bl as any), zile)
        setDisponibile(apts.filter(a => liber[a.id].every(Boolean)))
        setCombinate(variante(apts, liber, zile))
        setCheckingDisp(false)
      })
      .catch(() => { if (!cancelled) setCheckingDisp(false) })
    return () => { cancelled = true }
  }, [checkin, checkout, apts])

  // Update 394: apartament liber pe toată perioada -> Calendar, panoul „Rezervare nouă” completat (apartament, date, preț total)
  function rezervaPe(aptId: string) {
    if (!checkin || !checkout) return
    trimiteCerere({ aptId, checkin, checkout, pret: pretTotal(total), moneda })
    setOpen(false)
    if (pathname !== '/calendar') router.push('/calendar')
  }

  // Update 396: varianta combinată -> Calendar, „Rezervare nouă” combinată (apartamentele, zilele mutării, totalul împărțit pe nopți)
  function rezervaCombinat(v: Varianta) {
    if (!checkin || !checkout || v.segmente.length < 2) return
    trimiteCerere({ aptId: v.segmente[0].apt.id, checkin, checkout, pret: pretTotal(total), moneda, mutari: v.segmente.slice(1).map(sg => ({ aptId: sg.apt.id, de: sg.de })) })
    setOpen(false)
    if (pathname !== '/calendar') router.push('/calendar')
  }

  function onPickRange(a: string, b: string) {
    setCheckin(a); setCheckout(b)
    if (a && b) setNoptiInput(String(nightsBetween(a, b)))
  }

  const nopti = Number(noptiInput) || 0
  const pretVal = Number(pretInput) || 0
  const pretPerNoapte = mode === 'perNoapte' ? pretVal : (nopti > 0 ? pretVal / nopti : 0)
  const total = mode === 'perNoapte' ? pretVal * nopti : pretVal
  const rezultatPrincipal = mode === 'perNoapte' ? total : pretPerNoapte
  const rezultatRON = toRON(rezultatPrincipal, moneda, rates)
  const alteMonede = MONEDE.filter(m => m !== moneda)

  return (
    <>
      <div className="flot-calc" style={{ position: 'fixed', bottom: 88, right: 24, zIndex: 998 }}>
        <button
          onClick={() => setOpen(o => !o)}
          title="Calculator preț"
          style={{
            width: 40, height: 40, borderRadius: '50%',
            background: open ? 'rgba(14,27,43,0.9)' : 'rgba(77,163,255,0.9)',
            border: '2px solid rgba(159,215,255,0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', color: '#FFFFFF',
            boxShadow: '0 4px 20px rgba(77,163,255,0.4)',
            transition: 'all 0.2s',
          }}
        >
          {open ? <X size={16} /> : <Calculator size={16} />}
        </button>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Calculator preț" subtitle="Alege perioada în calendar" width="420px">
        <div style={{
          display: 'flex', gap: 8, marginBottom: 16,
        }}>
          <div style={{ flex: 1, padding: '8px 12px', borderRadius: 10, background: 'rgba(14,27,43,0.58)', border: '1px solid rgba(159,215,255,0.15)' }}>
            <div style={{ fontSize: 10, color: 'rgba(159,215,255,0.45)', marginBottom: 2 }}>Check-in</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: checkin ? '#FFFFFF' : 'rgba(159,215,255,0.3)' }}>
              {checkin ? format(new Date(checkin), 'd MMM yyyy', { locale: ro }) : 'Alege data'}
            </div>
          </div>
          <div style={{ flex: 1, padding: '8px 12px', borderRadius: 10, background: 'rgba(14,27,43,0.58)', border: '1px solid rgba(159,215,255,0.15)' }}>
            <div style={{ fontSize: 10, color: 'rgba(159,215,255,0.45)', marginBottom: 2 }}>Check-out</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: checkout ? '#FFFFFF' : 'rgba(159,215,255,0.3)' }}>
              {checkout ? format(new Date(checkout), 'd MMM yyyy', { locale: ro }) : 'Alege data'}
            </div>
          </div>
        </div>

        <RangeCalendar checkin={checkin} checkout={checkout} onPick={onPickRange} />

        {checkin && checkout && (
          <div style={{
            marginTop: 14, padding: '12px 14px', borderRadius: 10,
            background: disponibile?.length === 0 ? 'rgba(248,113,113,0.06)' : 'rgba(74,222,128,0.06)',
            border: `1px solid ${disponibile?.length === 0 ? 'rgba(248,113,113,0.25)' : 'rgba(74,222,128,0.2)'}`,
          }}>
            <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.5)', marginBottom: disponibile && disponibile.length > 0 ? 8 : 0 }}>
              {checkingDisp || !disponibile
                ? 'Verific disponibilitatea…'
                : disponibile.length > 0
                  ? `🟢 Disponibile pentru aceste date (${disponibile.length})`
                  : '🔴 Nicio locație liberă pentru aceste date'}
              {!checkingDisp && !!disponibile?.length && <span style={{ color: 'rgba(159,215,255,0.4)' }}> · apasă pe un apartament ca să faci rezervarea</span>}
            </div>
            {!checkingDisp && disponibile && disponibile.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {disponibile.map(a => (
                  <button key={a.id} type="button" data-calc-rezerva={a.id} title={`Rezervare nouă pe ${a.nume}, ${ziScurta(checkin)} → ${ziScurta(checkout)}`} onClick={() => rezervaPe(a.id)} style={{
                    fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit',
                    background: 'rgba(74,222,128,0.12)', border: '1px solid rgba(74,222,128,0.3)', color: '#4ADE80',
                  }}>{a.nota || a.nume} <span style={{ opacity: 0.75 }}>＋</span></button>
                ))}
              </div>
            )}
            {!checkingDisp && combinate.length > 0 && (
              <div data-variante-combinate style={{ marginTop: disponibile && disponibile.length > 0 ? 12 : 8, paddingTop: 10, borderTop: '1px dashed rgba(159,215,255,0.15)' }}>
                <div style={{ fontSize: 11, color: 'rgba(196,181,253,0.85)', marginBottom: 6 }}>🔀 Variante combinate ({combinate[0].mutari === 1 ? 'o mutare' : 'două mutări'})</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {combinate.map((v, i) => (
                    <button key={i} type="button" data-varianta-combinata title="Rezervare combinată pe aceste apartamente" onClick={() => rezervaCombinat(v)} style={{ textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', width: '100%', padding: '7px 9px', borderRadius: 8, background: 'rgba(167,139,250,0.07)', border: '1px solid rgba(167,139,250,0.22)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        {v.segmente.map((sg, k) => (
                          <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {k > 0 && <span style={{ color: 'rgba(196,181,253,0.7)', fontSize: 12 }}>→</span>}
                            <span title={sg.apt.nume} style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: 'rgba(167,139,250,0.15)', border: '1px solid rgba(167,139,250,0.35)', color: '#C4B5FD' }}>{sg.apt.nota || sg.apt.nume}</span>
                            <span style={{ fontSize: 11, color: 'rgba(214,228,244,0.8)' }}>{ziScurta(sg.de)}–{ziScurta(sg.pana)} · {sg.nopti}n</span>
                          </span>
                        ))}
                      </div>
                      {v.flexibil && <div style={{ fontSize: 10.5, color: 'rgba(159,215,255,0.5)', marginTop: 3 }}>mutarea se poate face oricând între {ziScurta(v.flexibil.de)} și {ziScurta(v.flexibil.pana)}</div>}
                      <div style={{ fontSize: 10.5, color: '#C4B5FD', marginTop: 3, fontWeight: 600 }}>＋ Rezervare combinată{total > 0 ? ` · ${pretTotal(total)} ${moneda} împărțit pe nopți` : ''}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div style={{
          textAlign: 'center', padding: '14px 0', margin: '16px 0 18px',
          borderTop: '1px solid rgba(159,215,255,0.1)', borderBottom: '1px solid rgba(159,215,255,0.1)',
        }}>
          <input
            type="number" inputMode="numeric" placeholder="0" value={noptiInput}
            onChange={e => setNoptiInput(e.target.value)}
            style={{ width: 90, margin: '0 auto', textAlign: 'center', fontSize: 22, fontWeight: 700, color: '#FFFFFF' }}
          />
          <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.5)', marginTop: 6 }}>
            {nopti === 1 ? 'noapte' : 'nopți'} <span style={{ opacity: 0.6 }}>· poți edita manual</span>
          </div>
        </div>

        <FormRow cols={2}>
          <FormGroup>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ margin: 0 }}>{mode === 'perNoapte' ? 'Preț / noapte' : 'Preț total'}</label>
              <button
                type="button" title="Inversează calculul"
                onClick={() => { setMode(m => m === 'perNoapte' ? 'total' : 'perNoapte'); setPretInput('') }}
                style={{
                  width: 22, height: 22, borderRadius: 6, background: 'rgba(159,215,255,0.08)',
                  border: '1px solid rgba(159,215,255,0.15)', color: 'rgba(159,215,255,0.7)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                  marginBottom: 5,
                }}
              ><ArrowLeftRight size={11} /></button>
            </div>
            <input type="number" inputMode="decimal" placeholder="0" value={pretInput} onChange={e => setPretInput(e.target.value)} />
          </FormGroup>
          <FormGroup>
            <label>Monedă</label>
            <select value={moneda} onChange={e => setMoneda(e.target.value as Moneda)}>
              {MONEDE.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </FormGroup>
        </FormRow>

        <div style={{
          marginTop: 8, padding: '16px', borderRadius: 12,
          background: 'rgba(77,163,255,0.1)', border: '1px solid rgba(77,163,255,0.25)',
          textAlign: 'center',
        }}>
          <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.5)', marginBottom: 4 }}>
            {mode === 'perNoapte' ? 'Preț final' : 'Preț / noapte'}
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#4ADE80', fontFamily: 'monospace' }}>
            {rezultatPrincipal.toLocaleString('ro-RO', { maximumFractionDigits: 2 })} {moneda}
          </div>

          {rates && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(159,215,255,0.12)' }}>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 14, flexWrap: 'wrap' }}>
                {alteMonede.map(m => (
                  <div key={m} style={{ fontSize: 13, fontWeight: 600, color: 'rgba(159,215,255,0.75)' }}>
                    ≈ {fromRON(rezultatRON, m, rates).toLocaleString('ro-RO', { maximumFractionDigits: 2 })} {m}
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 10, color: 'rgba(159,215,255,0.35)', marginTop: 6 }}>
                curs BNR{cursDate ? ` (${format(new Date(cursDate), 'd MMM yyyy', { locale: ro })})` : ''}: 1 EUR = {rates.EUR.toLocaleString('ro-RO', { maximumFractionDigits: 4 })} RON · 1 USD = {rates.USD.toLocaleString('ro-RO', { maximumFractionDigits: 4 })} RON · 1 GBP = {rates.GBP.toLocaleString('ro-RO', { maximumFractionDigits: 4 })} RON
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}

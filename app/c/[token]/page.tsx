import type { Metadata } from 'next'
import { incarcaGhidPublic } from '@/lib/ghidServer'
import { supabase } from '@/lib/supabase'
import { rezervareDinToken, citesteFisa, eDemoFisa, stergeFisaDemo, areDateAct, TABEL_LIPSA } from '@/lib/fisaCazareServer'
import GhidPublicClient from '@/app/ghid/[cod]/GhidPublicClient'
import FisaCazareForm from '@/components/FisaCazareForm'
import { clientFacturaDinFisa } from '@/lib/fisaCazare'
import { clientDinFisa } from '@/lib/fisaFactura'

// Linkul personal al rezervării: întâi fișa de cazare, apoi ghidul cu datele de acces (cerut direct). Ghidul (cu
// codurile) se trimite spre browser DOAR după ce fișa e completă - nu e doar ascuns pe pagină.
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Check-in — AB Homes', robots: { index: false, follow: false } }

const Mesaj = ({ t }: { t: string }) => (
  <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', background: '#120d0a', color: '#a9a89f', fontFamily: 'system-ui,sans-serif', fontSize: 15, padding: 24, textAlign: 'center', lineHeight: 1.6 }}>{t}</div>
)

export default async function CheckinRezervare({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ reset?: string; fisa?: string }> }) {
  const { token } = await params
  const rez = await rezervareDinToken(token)
  if (!rez) return <Mesaj t="Linkul nu mai este valabil. Scrieți-ne pe WhatsApp: +40 712 290 109 / This link is no longer valid. Message us on WhatsApp." />
  if (eDemoFisa() && (await searchParams).reset === '1') stergeFisaDemo(rez.id)
  const [st, g, apt] = await Promise.all([citesteFisa(rez.id), incarcaGhidPublic(rez.apartament_id), supabase.from('apartamente').select('nume,nota').eq('id', rez.apartament_id).maybeSingle()])
  const fisa = st && st !== TABEL_LIPSA && st.completata_la ? st : null
  // acces fără fișă: urgența din apartpro, rezervare directă cu buletinul deja la noi, sau tabelul încă necreat
  const fara = st === TABEL_LIPSA || (!!st && st.fara_fisa) || areDateAct(rez)
  // doar în proba locală: fișa salvată, ca să se vadă ce s-a păstrat (inclusiv datele citite din poza actului)
  if (eDemoFisa() && fisa && (await searchParams).fisa === '1') return <pre style={{ position: 'fixed', inset: 0, overflow: 'auto', margin: 0, padding: 16, background: '#120d0a', color: '#D1D0CB', font: '13px/1.5 ui-monospace,Menlo,monospace', whiteSpace: 'pre-wrap' }}>{JSON.stringify(fisa.date?.pj && fisa.date.firma ? { ...fisa, client_factura_de_scris: clientFacturaDinFisa(fisa.date.firma) } : fisa.date ? { ...fisa, client_factura_de_scris: clientDinFisa(fisa.date) } : fisa, null, 2)}</pre>
  if ((fisa || fara) && g) return <GhidPublicClient g={g.ghid} aptId={g.apt.id} />
  if (fisa || fara) return <Mesaj t={fisa ? "✅ Fișa de cazare a fost înregistrată. Datele de acces vi le trimitem pe WhatsApp. / Your registration form was received — we will send your access details on WhatsApp." : "Datele de acces vi le trimitem pe WhatsApp. / We will send your access details on WhatsApp."} />
  const parti = String(rez.nume_client || '').trim().split(/\s+/).filter(Boolean)
  return (
    <FisaCazareForm token={rez.id} demo={eDemoFisa()}
      titlu={g?.ghid.titlu || apt.data?.nume || 'AB Homes'} fundal={g?.ghid.fundal || ''} telefon={g?.ghid.telefon || '+40 712 290 109'}
      checkin={rez.data_checkin} checkout={rez.data_checkout} ore={[g?.ghid.checkin || '15:00', g?.ghid.checkout || '11:00']}
      prenume={parti.length > 1 ? parti.slice(0, -1).join(' ') : ''} nume={parti.length ? parti[parti.length - 1] : ''} />
  )
}

import type { Metadata } from 'next'
import { incarcaGhidPublic } from '@/lib/ghidServer'
import { supabase } from '@/lib/supabase'
import { rezervareDinToken, citesteFisa, citesteAccesDeLa, eDemoFisa, stergeFisaDemo, stergeViziteDemo, areDateAct, TABEL_LIPSA } from '@/lib/fisaCazareServer'
import GhidPublicClient from '@/app/ghid/[cod]/GhidPublicClient'
import FisaCazareForm from '@/components/FisaCazareForm'
import VizitaLink from '@/components/VizitaLink'
import AccesAsteptare from '@/components/AccesAsteptare'
import { accesBlocat, adresaFaraAp, acumMs } from '@/lib/accesProgramat'
import { clientFacturaDinFisa, precompletareCompleta, ascundeCnp } from '@/lib/fisaCazare'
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
  if (eDemoFisa() && (await searchParams).reset === '1') { stergeFisaDemo(rez.id); stergeViziteDemo(rez.id) }
  const [st, g, apt, deLa] = await Promise.all([citesteFisa(rez.id), incarcaGhidPublic(rez.apartament_id), supabase.from('apartamente').select('nume,nota').eq('id', rez.apartament_id).maybeSingle(), citesteAccesDeLa(rez.id)])
  const fisa = st && st !== TABEL_LIPSA && st.completata_la ? st : null
  // Update 371: datele din buletin salvate la crearea rezervării -> fișa scurtă (scopul + ce mai trebuie), nu fișa întreagă
  const pre = st && st !== TABEL_LIPSA && !st.completata_la && precompletareCompleta(st.date) ? st.date! : null
  // acces fără fișă: urgența din apartpro, rezervare directă cu buletinul deja la noi (fără fișă precompletată), sau tabelul încă necreat
  const fara = st === TABEL_LIPSA || (!!st && st.fara_fisa) || (areDateAct(rez) && !pre)
  // doar în proba locală: fișa salvată, ca să se vadă ce s-a păstrat (inclusiv datele citite din poza actului)
  if (eDemoFisa() && fisa && (await searchParams).fisa === '1') return <pre style={{ position: 'fixed', inset: 0, overflow: 'auto', margin: 0, padding: 16, background: '#120d0a', color: '#D1D0CB', font: '13px/1.5 ui-monospace,Menlo,monospace', whiteSpace: 'pre-wrap' }}>{JSON.stringify(fisa.date?.pj && fisa.date.firma ? { ...fisa, client_factura_de_scris: clientFacturaDinFisa(fisa.date.firma) } : fisa.date ? { ...fisa, client_factura_de_scris: clientDinFisa(fisa.date) } : fisa, null, 2)}</pre>
  // Update 376: fiecare variantă notează deschiderea linkului, cu ce vede oaspetele (components/VizitaLink)
  const parti = String(rez.nume_client || '').trim().split(/\s+/).filter(Boolean)
  // Update 380: ora de activare setată din apartpro -> până atunci pagina de așteptare (ghidul cu codurile nu pleacă spre browser)
  if ((fisa || fara) && g && accesBlocat(deLa)) return <><VizitaLink token={rez.id} etapa="asteptare" />
    <AccesAsteptare acumServer={acumMs()} deLa={deLa!} locatie={String(apt.data?.nume || '').replace(/\s*by AB HOMES\s*/i, '').trim() || g.ghid.titlu || 'AB Homes'} adresa={adresaFaraAp(g.ghid.sub_ro || '')} prenume={parti.length > 1 ? parti.slice(0, -1).join(' ') : parti[0] || ''}
      checkin={rez.data_checkin} checkout={rez.data_checkout} ore={[g.ghid.checkin || '15:00', g.ghid.checkout || '11:00']} persoane={rez.nr_persoane}
      telefon={g.ghid.telefon || '+40 712 290 109'} fundal={g.ghid.fundal || ''} /></>
  if ((fisa || fara) && g) return <><VizitaLink token={rez.id} etapa="acces" /><GhidPublicClient g={g.ghid} aptId={g.apt.id} rezToken={rez.id} /></>
  if (fisa || fara) return <><VizitaLink token={rez.id} etapa="mesaj" /><Mesaj t={fisa ? "✅ Fișa de cazare a fost înregistrată. Datele de acces vi le trimitem pe WhatsApp. / Your registration form was received — we will send your access details on WhatsApp." : "Datele de acces vi le trimitem pe WhatsApp. / We will send your access details on WhatsApp."} /></>
  return (<>
    <VizitaLink token={rez.id} etapa={pre ? 'fisa_scurta' : 'fisa'} />
    <FisaCazareForm token={rez.id} demo={eDemoFisa()}
      titlu={g?.ghid.titlu || apt.data?.nume || 'AB Homes'} fundal={g?.ghid.fundal || ''} telefon={g?.ghid.telefon || '+40 712 290 109'}
      checkin={rez.data_checkin} checkout={rez.data_checkout} ore={[g?.ghid.checkin || '15:00', g?.ghid.checkout || '11:00']}
      prenume={parti.length > 1 ? parti.slice(0, -1).join(' ') : ''} nume={parti.length ? parti[parti.length - 1] : ''}
      scurt={pre ? { nume: `${pre.prenume} ${pre.nume}`.trim(), cnp: ascundeCnp(pre.cnp), pasaport: pre.din_act?.tip_act === 'pasaport', localitate: pre.localitate.split(',')[0].trim(), tara: pre.tara_domiciliu } : undefined} />
  </>)
}

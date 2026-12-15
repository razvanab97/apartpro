'use client'
import { oreRezervare, textOre } from '@/lib/oreRezervare'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { supabase, normalizeWaPhone, pretRezervareText, CANALE_LABEL, STATUS_REZERVARE_LABEL, STATUS_PLATA_LABEL, STATUS_DECONT_LABEL, STATUS_FACTURARE_LABEL, numVal, numInput, areDecontProprietar, type Apartament } from '@/lib/supabase'
import { X, Minus, Plus, Hash, ChevronDown, FileText, ExternalLink, Loader2, Moon, AlertTriangle, Phone, MessageCircle, Globe, Handshake, CircleDot, CalendarDays, Wallet, Receipt, History } from 'lucide-react'
import AvertismentNealocate from '@/components/AvertismentNealocate'
import { localitatiJudet, loadExtraLocs } from '@/lib/locatii-romania'
import { TARI, oraseTara, taraOblio } from '@/lib/tariOrase'
import ConfirmareClient from '@/components/ConfirmareClient'
import DublareRezervare from '@/components/DublareRezervare'
import DocumentConfirmare from '@/components/DocumentConfirmare'
import ProformaOblio from '@/components/ProformaOblio'
import { MONEDE_REZ, CAMPURI_BANI, cursAzi } from '@/lib/moneda'
import { salveazaRezervare, cuCanal, payloadRezervare, validareRezervare, inAsteptare, SELECT_REZERVARE } from '@/lib/rezervareEdit'
import { evenimente, sursaText, type IntrareIstoric, type Eveniment } from '@/lib/istoricRezervare'
import { stadiu as stadiuLink, ETAPA_TEXT, TIP_TEXT, eCopiere, type Vizite } from '@/lib/fisaVizite'
import IdentitateOaspete from '@/components/IdentitateOaspete'
import { textTermen, ACUM_RO } from '@/lib/avansOra'
import { clientDinFisa } from '@/lib/fisaFactura'
import WhatsappRezervare from '@/components/WhatsappRezervare'
import { CULOARE_OPTIUNI, CULORI_REZ, culoareRez } from '@/lib/culoareRezervare'

// A treia refacere (cerut direct: „așează puțin diferit această pagină și cu mai mult sens, e foarte încărcat și greu de
// urmărit”): taburi - Rezervare (perioada, oaspete, observatii) · Bani (pret, avans, comision, costuri, decont) · Factură ·
// Istoric (modificarile, din `rezervari_istoric`) - si in dreapta un rezumat mereu vizibil (sumele + statusurile).
// Pe telefon rezumatul vine sub tab. Toate taburile raman montate (doar ascunse), ca starea si salvarea automata sa nu se piarda.
// Formularul de rezervare (nou/editare). A doua refacere, la cerere ("in continuare e greu de lucrat"):
// pe desktop doua coloane - stanga ce se completeaza (rezervare, oaspete, cod platforma, observatii),
// dreapta un panou fix cu banii, decontul, statusurile si factura, ca totul sa se vada fara derulare.
// Campurile rar folosite (comision platforma, costuri operationale) sunt un singur rand cu totalul,
// deschis doar la nevoie. Pe telefon coloanele se aseaza una sub alta.

type Props = {
  open: boolean
  editing: any
  setEditing: (fn: any) => void
  apartamente: Apartament[]
  onAptChange: (aptId: string) => void
  recalcComisionPlatforma: (brut: number | '', pct: number | '') => void
  calcul: { baza: number; comision: number; suma_proprietar: number } | null
  saving: boolean
  onSave: () => void
  onClose: () => void
  onReload?: () => void
  // Actiuni specifice paginii care deschide formularul (ex. calendarul: mesaje WhatsApp, anulare),
  // primesc rezervarea asa cum e in formular in acel moment
  extra?: (editing: any) => ReactNode
}

export const C = {
  text: '#EAF4FF',
  text2: 'rgba(214,228,244,0.75)',
  muted: 'rgba(159,215,255,0.5)',
  faint: 'rgba(159,215,255,0.32)',
  line: 'rgba(159,215,255,0.1)',
  aside: 'rgba(6,14,26,0.55)',
  blue: '#7BC8FF',
  green: '#4ADE80',
  red: '#F87171',
  amber: '#FCD34D',
}

const TONE: Record<string, { c: string; bg: string; b: string }> = {
  green: { c: '#4ADE80', bg: 'rgba(34,197,94,0.16)', b: 'rgba(34,197,94,0.45)' },
  amber: { c: '#FCD34D', bg: 'rgba(245,158,11,0.16)', b: 'rgba(245,158,11,0.45)' },
  red: { c: '#F87171', bg: 'rgba(239,68,68,0.16)', b: 'rgba(239,68,68,0.45)' },
  blue: { c: '#7BC8FF', bg: 'rgba(77,163,255,0.18)', b: 'rgba(77,163,255,0.5)' },
  gray: { c: '#CBD5E1', bg: 'rgba(148,163,184,0.16)', b: 'rgba(148,163,184,0.45)' },
}
const TON_REZ: Record<string, string> = { cerere: 'amber', confirmata: 'green', anulata: 'red', finalizata: 'blue' }
const TON_PLATA: Record<string, string> = { neplatit: 'red', avans: 'amber', achitat: 'green' }
const METODE_AVANS = ['Transfer bancar', 'Numerar', 'Card', 'Revolut', 'Altă metodă']
const TON_CULOARE: Record<string, string> = { '': 'gray', rosu: 'red', galben: 'amber' }
const TON_DECONT: Record<string, string> = { nedecontat: 'gray', inclus: 'amber', decontat: 'green' }
// Domiciliul clientului pe factura (cerut direct: „pentru facturare și pentru a ajunge în SPV, la clienți să ajungă și
// județul și localitatea de domiciliu”) - date REALE ale oaspetelui (ex. profilul Airbnb „Locuiește în …”), nu inventate
import { JUDETE } from '@/lib/judete'
export { JUDETE }
// pj = factura pe firma (cerut direct: „factură pe PJ - adăugăm CUI și primim toată informația”), datele din ANAF
export type ClientFactura = { tara: string; judet: string; localitate: string; adresa: string; pj?: boolean; cui?: string; firma?: string; regCom?: string; platitorTva?: boolean
  // umbrela = rezervarea e pe firma (plătitorul, factura), dar oaspetele principal e altă persoană, cu numărul ei (cerut direct:
  // „să avem umbrela ca firmă, dar rezervarea să aibă ca oaspete principal o altă persoană cu număr de contact”) - numele și
  // telefonul rezervării devin ale oaspetelui (WhatsApp, fișa de cazare, datele de acces merg la el), firma rămâne aici
  umbrela?: boolean; telefonFirma?: string }
export const CLIENT_GOL: ClientFactura = { tara: 'Romania', judet: '', localitate: '', adresa: '', pj: false, cui: '', firma: '', regCom: '', platitorTva: false }
export const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
export const CHEIE_DATA_EMITERE = 'factura_rh_ultima_data_aleasa'
export const eRomania = (t: string) => !t.trim() || /^rom[aâ]nia$/i.test(t.trim())
const TON_FACT: Record<string, string> = { nefacturat: 'gray', de_facturat: 'amber', facturata: 'green' }

// Alegerea platformei (cerut direct: „la ales platforma să fie mai dinamic, să arate o imagine în dreptul fiecărei
// platforme, sau culoarea potrivită”): butoane cu insigna si culoarea fiecarei platforme in loc de lista simpla.
// c = culoarea insignei, t = culoarea textului pe fundalul inchis (Booking e prea inchis ca text)
const PLATFORME: Record<string, { c: string; t: string; semn: ReactNode }> = {
  airbnb: { c: '#FF5A5F', t: '#FF7A7E', semn: <b style={{ fontSize: 12, fontWeight: 900, letterSpacing: '-.02em' }}>A</b> },
  booking: { c: '#003580', t: '#6EA8FF', semn: <b style={{ fontSize: 11, fontWeight: 900, letterSpacing: '-.04em' }}>B<span style={{ color: '#5BC0F8' }}>.</span></b> },
  direct: { c: '#16A34A', t: '#4ADE80', semn: <Handshake size={13} /> },
  telefon: { c: '#0EA5E9', t: '#7DD3FC', semn: <Phone size={12} /> },
  whatsapp: { c: '#25D366', t: '#4ADE80', semn: <MessageCircle size={13} /> },
  site: { c: '#8B5CF6', t: '#C4B5FD', semn: <Globe size={13} /> },
}
const platforma = (k: string) => PLATFORME[k] || { c: '#64748B', t: '#CBD5E1', semn: <CircleDot size={12} /> }
function InsignaPlatforma({ k, size = 22 }: { k: string; size?: number }) {
  const p = platforma(k)
  return <span aria-hidden style={{ width: size, height: size, borderRadius: 6, background: p.c, color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: `0 0 0 1px ${p.c}55, 0 2px 8px ${p.c}40` }}>{p.semn}</span>
}

// Eticheta/placeholder pentru codul rezervarii, dupa canal - numarul de la platforma (nu ID-ul 5starDesk)
const COD_CANAL: Record<string, { label: string; ph: string }> = {
  airbnb: { label: 'Cod rezervare Airbnb', ph: 'HMXXXXXXXX' },
  booking: { label: 'Nr. rezervare Booking', ph: '6012345678' },
}

const COSTURI: [string, string][] = [
  ['cost_curatenie', 'Curățenie'], ['cost_spalatorie', 'Spălătorie'], ['cost_consumabile', 'Consumabile'],
  ['cost_mentenanta', 'Mentenanță'], ['alte_costuri', 'Alte costuri'],
]

const fmt = (n: number) => (Number(n) || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtZi = (d: string) => d ? new Date(d + 'T00:00:00').toLocaleDateString('ro-RO', { day: '2-digit', month: 'short' }) : '—'

export function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
      <span className="rz-lbl">{children}</span>
      {right}
    </div>
  )
}

function Group({ title, children, first }: { title: string; children: ReactNode; first?: boolean }) {
  return (
    <div style={{ paddingTop: first ? 0 : 18, marginTop: first ? 0 : 18, borderTop: first ? 'none' : `1px solid ${C.line}` }}>
      <div className="rz-group">{title}</div>
      {children}
    </div>
  )
}

function Money({ value, onChange, suffix = 'RON', big }: { value: any; onChange: (v: number | '') => void; suffix?: string; big?: boolean }) {
  return (
    <div style={{ position: 'relative' }}>
      <input type="number" inputMode="decimal" min={0} step={0.01} value={numVal(value, 0)} onChange={e => onChange(numInput(e.target.value, 0))}
        className={big ? 'rz-big' : undefined} style={{ paddingRight: 48, fontVariantNumeric: 'tabular-nums' }} />
      <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: C.faint, pointerEvents: 'none' }}>{suffix}</span>
    </div>
  )
}

function Segmented({ value, options, tones, onChange }: { value: string; options: Record<string, string>; tones: Record<string, string>; onChange: (v: string) => void }) {
  return (
    <div className="rz-seg">
      {Object.entries(options).map(([k, v]) => {
        const on = value === k
        const t = TONE[tones[k] || 'gray']
        return (
          <button key={k} type="button" onClick={() => onChange(k)} style={on ? { color: t.c, background: t.bg, boxShadow: `inset 0 0 0 1px ${t.b}`, fontWeight: 700 } : undefined}>{v}</button>
        )
      })}
    </div>
  )
}

// Rand pliabil pentru campuri rar folosite: arata doar totalul, se deschide la click
function Fold({ title, value, open, onToggle, children }: { title: string; value: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div style={{ borderRadius: 10, border: `1px solid ${C.line}`, background: open ? 'rgba(255,255,255,0.02)' : 'transparent' }}>
      <button type="button" onClick={onToggle} className="rz-fold">
        <span>{title}</span>
        <span style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>{value}</span>
        <ChevronDown size={14} style={{ color: C.faint, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </button>
      {open && <div style={{ padding: '2px 12px 12px' }}>{children}</div>}
    </div>
  )
}

export type TabRez = 'rezervare' | 'bani' | 'factura' | 'whatsapp' | 'istoric'
// alte pagini deschid fereastra direct pe un tab (ex. „Completează” factura): dupa deschidere
export const deschideTabRezervare = (t: TabRez) => window.dispatchEvent(new CustomEvent('rz:tab', { detail: t }))
const candIst = (la: string) => new Date(la).toLocaleString('ro-RO', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' })

// valoarea din lista Apartament pentru „⏸ În așteptare — fără apartament” (Update 393)
const IN_ASTEPTARE = '__in_asteptare'

export default function RezervareModal({ open, editing, setEditing, apartamente, onAptChange, recalcComisionPlatforma, calcul, saving, onSave, onClose, onReload, extra }: Props) {
  const totalCosturi = COSTURI.reduce((s, [k]) => s + (Number(editing?.[k]) || 0), 0)
  const comision = (Number(editing?.comision_platforma_valoare) || 0) + (Number(editing?.tva_comision_platforma) || 0)
  const [showCosturi, setShowCosturi] = useState(false)
  const [confirmare, setConfirmare] = useState(false)
  // „⧉ Dublează”: rezervare noua pentru acelasi client; dupa creare fereastra trece pe ea
  const [dublare, setDublare] = useState(false)
  const [documentConf, setDocumentConf] = useState(false)
  const [dublataInfo, setDublataInfo] = useState<string | null>(null)
  // telefonul proprietarului apartamentului (pentru „Confirmare proprietar”, cerut direct)
  const [telProp, setTelProp] = useState<{ nume: string; tel: string | null } | null>(null)  // null = apartament fara proprietar
  useEffect(() => {
    if (!open || !editing?.apartament_id) { setTelProp(null); return }
    const din = editing?.apartament?.id === editing.apartament_id ? editing.apartament?.proprietar : null
    if (din?.telefon) { setTelProp({ nume: din.nume || '', tel: din.telefon }); return }
    setTelProp(null)
    let viu = true
    Promise.resolve(supabase.from('apartamente').select('proprietar:proprietari(nume,telefon)').eq('id', editing.apartament_id).maybeSingle())
      .then(({ data }) => { const p: any = (data as any)?.proprietar; if (viu) setTelProp(p ? { nume: p.nume || '', tel: p.telefon || null } : null) }).catch(() => {})
    return () => { viu = false }
  }, [open, editing?.apartament_id, editing?.apartament?.proprietar?.telefon]) // eslint-disable-line react-hooks/exhaustive-deps
  // altă rezervare pe același apartament în aceleași nopți - doar AVERTISMENT (nu blochează: uneori e voit), citit din bază
  // la fiecare schimbare de apartament / date (înainte fereastra nu semnala deloc o suprapunere)
  const [suprapuse, setSuprapuse] = useState<{ nume: string; ci: string; co: string }[]>([])
  useEffect(() => {
    const a = editing?.apartament_id, ci = editing?.data_checkin, co = editing?.data_checkout
    if (!open || !a || !ci || !co || co < ci || editing?.status_rezervare === 'anulata') { setSuprapuse([]); return }
    let viu = true
    const t = setTimeout(() => {
      let q = supabase.from('rezervari').select('id,nume_client,data_checkin,data_checkout,camera_semnalata').eq('apartament_id', a).neq('status_rezervare', 'anulata').lt('data_checkin', co).gt('data_checkout', ci).limit(5)
      if (editing?.id) q = q.neq('id', editing.id)
      Promise.resolve(q).then(({ data }) => { if (viu) setSuprapuse((data || []).filter((x: any) => x.camera_semnalata !== 'NEALOCAT').map((x: any) => ({ nume: x.nume_client || '?', ci: x.data_checkin, co: x.data_checkout }))) })
    }, 400)
    return () => { viu = false; clearTimeout(t) }
  }, [open, editing?.id, editing?.apartament_id, editing?.data_checkin, editing?.data_checkout, editing?.status_rezervare])
  const msgPropietar = () => {
    const apt = String(apartamente.find(a => a.id === editing.apartament_id)?.nume || editing.apartament?.nume || 'apartament').trim()
    const zi = (d?: string) => d ? new Date(d + 'T12:00:00').toLocaleDateString('ro-RO', { day: '2-digit', month: 'long', year: 'numeric' }) : ''
    const n = editing.data_checkin && editing.data_checkout ? Math.max(1, Math.round((new Date(editing.data_checkout).getTime() - new Date(editing.data_checkin).getTime()) / 86400000)) : '?'
    const pret = pretRezervareText(editing)
    return `🏠 Rezervare nouă — ${apt}\n\nS-a rezervat pentru data de ${zi(editing.data_checkin)} → ${zi(editing.data_checkout)} (${n} nopți), ${editing.nr_persoane || '?'} persoane.\nClient: ${editing.nume_client || ''}${editing.canal ? `\nPlatformă: ${CANALE_LABEL[editing.canal] || editing.canal}` : ''}${pret ? `\nPreț: ${pret}` : ''}`
  }
  // asistentul stie ce rezervare e deschisa pe ecran („mut-o pe N32”)
  useEffect(() => { if (open && editing?.id) window.dispatchEvent(new CustomEvent('agent:context', { detail: { rezervare_id: editing.id, rezervare_nume: `${editing.nume_client || ''} · ${editing.data_checkin || ''} → ${editing.data_checkout || ''}` } })) }, [open, editing?.id])
  const [showComision, setShowComision] = useState(false)
  const [original, setOriginal] = useState<any>(null)
  // Suma de facturat (cerut direct: „suma de facturat, în loc de încasat efectiv. Unde vom scrie o sumă, posibil alta decât
  // cea din calcul”) - în setari suma_facturare_<idRezervare>; goală = se facturează totalul rezervării (valoarea brută).
  // Factura Oblio (/api/factura-oblio) o folosește pe aceasta când e completată.
  const [sumaFact, setSumaFact] = useState<number | ''>('')
  const [sumaFactSalvata, setSumaFactSalvata] = useState<number | ''>('')
  const [showIncasat, setShowIncasat] = useState(false)
  // „Încasat efectiv” e valoarea folosită de rapoarte / statistici / deconturi: dacă e gol / 0 sau era egal cu totalul,
  // urmează totalul rezervării (altfel rezervarea apărea în raport fără sumă - raportat direct, Ionela Florentina N45)
  const brutAnterior = useRef<number | null>(null), idAnterior = useRef<string | null>(null)
  useEffect(() => {
    if (!open || !editing) { brutAnterior.current = null; return }
    if (idAnterior.current !== (editing.id || 'nou')) { idAnterior.current = editing.id || 'nou'; brutAnterior.current = null }
    const brut = Number(editing.valoare_bruta) || 0, inc = Number(editing.suma_incasata) || 0
    if (brut > 0 && (inc === 0 || (brutAnterior.current != null && inc === brutAnterior.current)) && inc !== brut)
      setEditing((prev: any) => ({ ...prev, suma_incasata: brut }))
    brutAnterior.current = brut
  }, [open, editing?.id, editing?.valoare_bruta])  // eslint-disable-line react-hooks/exhaustive-deps
  // Pretul pe noapte: cand e completat de mana, totalul (valoarea bruta) = pret × nopti si se
  // recalculeaza singur cand se schimba datele; cand se scrie direct totalul, pretul se deduce din el
  const [pretNoapte, setPretNoapte] = useState<number | '' | null>(null)
  // moneda rezervarii (cerut direct: „să putem seta prețurile și în euro … în zonele unde setăm rezervările”): cursul BNR
  // de azi pentru „≈ X RON” si propunerea de a transforma sumele cand schimbi moneda unei rezervari care are deja preturi
  const [cursuri, setCursuri] = useState<Record<string, number>>({ RON: 1 })
  const [schimbMoneda, setSchimbMoneda] = useState<{ de: string; la: string } | null>(null)
  useEffect(() => { Promise.all(MONEDE_REZ.filter(m => m !== 'RON').map(async m => [m, await cursAzi(m)] as const)).then(v => setCursuri(c => ({ ...c, ...Object.fromEntries(v.filter(([, k]) => k > 0)) }))).catch(() => {}) }, [])
  const [auto, setAuto] = useState<{ stare: 'idle' | 'salvez' | 'salvat' | 'eroare'; mesaj?: string; ora?: string }>({ stare: 'idle' })
  const autoInZbor = useRef(false), autoSalvate = useRef(false)
  const [factura, setFactura] = useState<{ etapa: 'idle' | 'confirm' | 'trimit'; eroare?: string; info?: string }>({ etapa: 'idle' })
  // stornarea facturii emise (cerut direct: „funcția de stornare a unei facturi deja emise pe o rezervare anume”) + istoricul
  const [storno, setStorno] = useState<{ etapa: 'idle' | 'confirm' | 'trimit'; eroare?: string; info?: string; link?: string | null }>({ etapa: 'idle' })
  const [stornari, setStornari] = useState<any[]>([])
  const [clientFact, setClientFact] = useState<ClientFactura>(CLIENT_GOL)
  const [umbrelaForm, setUmbrelaForm] = useState<{ nume: string; tel: string; eroare?: string } | null>(null)
  const [firmaStare, setFirmaStare] = useState<{ incarc?: boolean; eroare?: string; avert?: string }>({})
  const [altaTara, setAltaTara] = useState(false)   // tara scrisa de mana (nu e in lista)
  // fișa de cazare a rezervării (/api/fisa-admin, doar citire): domiciliul trece în Factură, completarea apare în Istoric
  const [fisaRez, setFisaRez] = useState<{ completata_la?: string | null; date?: any; fara_fisa?: boolean; fara_fisa_la?: string | null; dateAct?: boolean; precompletata?: boolean; vizite?: Vizite | null; vizite_lipsa?: boolean; checkin?: string | null } | null>(null)
  const [clientIncarcat, setClientIncarcat] = useState(false)
  const [dinFisa, setDinFisa] = useState(false)   // domiciliul tocmai a fost preluat din fișă (de verificat înainte de emitere)
  // datele de facturare ale clientului se salveaza la rezervare odata cu restul (cerut direct: „dacă am setat deja
  // informațiile de facturare, când dau salvează sau se închide pagina, să rămână salvate, să nu stau să reselectez”)
  const [clientSalvat, setClientSalvat] = useState(JSON.stringify(CLIENT_GOL))
  const [dataEmitere, setDataEmitere] = useState('')
  // sugestii de localitati pe judet (lista din Generator locatii + adresele extrase din acte) - se incarca o data
  const [locIncarcate, setLocIncarcate] = useState(false)
  useEffect(() => { if (open && !locIncarcate) void loadExtraLocs().finally(() => setLocIncarcate(true)) }, [open, locIncarcate])
  // ultima factura din seria RH (din Oblio): nu se poate emite cu data mai veche
  const [ultimaFact, setUltimaFact] = useState<{ stare: 'incarc' | 'ok' | 'eroare'; data?: string; numar?: string; eroare?: string }>({ stare: 'incarc' })
  const [ultimaCerere, setUltimaCerere] = useState(0)
  const [tab, setTab] = useState<TabRez>('rezervare')
  useEffect(() => { const f = (e: Event) => { const t = (e as CustomEvent).detail; if (['rezervare', 'bani', 'factura', 'whatsapp', 'istoric'].includes(t)) setTab(t) }; window.addEventListener('rz:tab', f); return () => window.removeEventListener('rz:tab', f) }, [])
  // pretul pe noapte de baza (nerotunjit) - ramane fix cand se schimba datele, chiar daca o clipa perioada e invalida
  const pretBaza = useRef<number>(0)
  // istoricul modificarilor (trigger in Postgres -> rezervari_istoric); 'lipsa' = SQL-ul nu a fost rulat inca
  const [ist, setIst] = useState<{ stare: 'incarc' | 'ok' | 'lipsa' | 'eroare'; intrari: IntrareIstoric[]; mesaj?: string }>({ stare: 'incarc', intrari: [] })
  const [istCerere, setIstCerere] = useState(0)

  // La fiecare deschidere: randurile pliabile pornesc deschise doar daca au valori; se retine starea
  // salvata a rezervarii (factura se emite din datele SALVATE, deci modificarile nesalvate o blocheaza)
  const deschidere = open ? String(editing?.id || 'nou') : null
  const [ultimaDeschidere, setUltimaDeschidere] = useState<string | null>(null)
  // rezervarea noua tocmai creata la „Emite factură” primeste id - e aceeasi fereastra, nu o redeschidere (fara resetare)
  const idCreat = useRef<string | null>(null)
  // Enter = salveaza rezervarea, Enter dublu = emite factura (cerut direct: „butonul enter să salveze rezervarea și dublu
  // enter să confirme factura”). Primul Enter asteapta putin: daca vine al doilea, nu se mai salveaza/inchide ci se factureaza.
  const tasta = useRef<{ enter?: () => void; dublu?: () => void; confirm?: () => void }>({})
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  if (deschidere !== ultimaDeschidere) {
    const continuare = ultimaDeschidere === 'nou' && !!deschidere && deschidere === idCreat.current
    setUltimaDeschidere(deschidere)
    if (deschidere && !continuare) {
      setShowCosturi(totalCosturi > 0)
      setShowComision(comision > 0)
      setOriginal(editing)
      setPretNoapte(null)
      setSumaFact(''); setSumaFactSalvata('')
      setShowIncasat(Number(editing?.suma_incasata) > 0 && Number(editing?.suma_incasata) !== Number(editing?.valoare_bruta))
      setFactura({ etapa: 'idle' })
      setClientFact(CLIENT_GOL); setClientSalvat(JSON.stringify(CLIENT_GOL)); setAltaTara(false); setFirmaStare({}); setDataEmitere(aziRo()); setUmbrelaForm(null)
      setFisaRez(null); setClientIncarcat(false); setDinFisa(false)
      setAuto({ stare: 'idle' })
      setTab('rezervare'); pretBaza.current = 0
    }
  }

  useEffect(() => {
    if (!open || !editing?.id) return
    let anulat = false
    supabase.from('setari').select('valoare').eq('cheie', `suma_facturare_${editing.id}`).maybeSingle().then(({ data }) => {
      if (anulat) return
      const v = data?.valoare != null && data.valoare !== '' ? Number(data.valoare) : ''
      setSumaFact(v === '' || isNaN(v as number) ? '' : v); setSumaFactSalvata(v === '' || isNaN(v as number) ? '' : v)
    })
    // domiciliul clientului folosit data trecuta (se salveaza la emitere)
    supabase.from('setari').select('valoare').eq('cheie', `client_factura_${editing.id}`).maybeSingle().then(({ data }) => {
      if (anulat) return
      setClientIncarcat(true)
      if (!data?.valoare) return
      try { const c0 = { ...CLIENT_GOL, ...JSON.parse(data.valoare) }, c = { ...c0, tara: taraOblio(String(c0.tara || '')) }; setClientFact(c); setClientSalvat(JSON.stringify(c)); setAltaTara(!!c.tara.trim() && !TARI.some(t => t.localeCompare(c.tara.trim(), 'ro', { sensitivity: 'base' }) === 0)) } catch { /* ignorat */ }
    })
    return () => { anulat = true }
  }, [open, editing?.id])  // eslint-disable-line react-hooks/exhaustive-deps
  // istoricul stornarilor rezervarii (factura originala + factura de stornare, cu PDF)
  useEffect(() => {
    setStorno({ etapa: 'idle' }); setStornari([])
    if (!open || !editing?.id) return
    let anulat = false
    supabase.from('setari').select('valoare').eq('cheie', `stornari_factura_${editing.id}`).maybeSingle().then(({ data }) => {
      try { const v = JSON.parse(data?.valoare || '[]'); if (!anulat && Array.isArray(v)) setStornari(v) } catch {}
    })
    return () => { anulat = true }
  }, [open, editing?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  const fisaTab = tab === 'factura' || tab === 'istoric'
  useEffect(() => {
    if (!open || !editing?.id) return
    let viu = true
    fetch(`/api/fisa-admin/${editing.id}`, { cache: 'no-store' }).then(r => r.json()).then(d => { if (viu && d?.ok && !d.oprit) setFisaRez(d) }).catch(() => {})
    return () => { viu = false }
  }, [open, editing?.id, fisaTab])
  // domiciliul din fișă -> câmpurile de facturare, doar dacă sunt goale (nu peste ce s-a scris de mână / firmă) și factura nu e emisă;
  // salvarea automată îl păstrează apoi la rezervare (client_factura_<id>), de unde îl iau și „Facturi gata de emis” / proforma
  useEffect(() => {
    const d = fisaRez?.completata_la ? fisaRez.date : null
    if (!open || !editing?.id || !clientIncarcat || editing.factura_numar || !d || d.pj) return
    if (clientFact.pj || clientFact.umbrela || clientFact.localitate.trim()) return
    const c = clientDinFisa(d, loc => JUDETE.filter(j => localitatiJudet(j).some(l => l.localeCompare(loc, 'ro', { sensitivity: 'base' }) === 0)))
    if (!c.localitate) return
    setClientFact(x => ({ ...x, ...c })); setAltaTara(!TARI.some(t => t.localeCompare(c.tara, 'ro', { sensitivity: 'base' }) === 0)); setDinFisa(true)
  }, [open, editing?.id, clientIncarcat, fisaRez])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !editing?.id) { setIst({ stare: 'ok', intrari: [] }); return }
    let viu = true
    Promise.resolve(supabase.from('rezervari_istoric').select('id,rezervare_id,la,tip,sursa,modificari').eq('rezervare_id', editing.id).order('la', { ascending: false }).limit(300))
      .then(({ data, error }) => {
        if (!viu) return
        if (error) setIst({ stare: /rezervari_istoric|does not exist|schema cache/i.test(error.message) ? 'lipsa' : 'eroare', intrari: [], mesaj: error.message })
        else setIst({ stare: 'ok', intrari: (data || []) as IntrareIstoric[] })
      }).catch(e => { if (viu) setIst({ stare: 'eroare', intrari: [], mesaj: String(e?.message || e) }) })
    return () => { viu = false }
  }, [open, editing?.id, istCerere])
  // dupa fiecare salvare automata istoricul se reciteste (trigger-ul a scris deja randul nou)
  useEffect(() => { if (auto.stare === 'salvat') setIstCerere(x => x + 1) }, [auto.stare, auto.ora])

  // ultima factura RH + data emiterii propusa - si la rezervarile noi, nesalvate inca
  useEffect(() => {
    if (!open || !editing) return
    let anulat = false
    if (editing.canal === 'airbnb' && !editing.factura_numar) {
      setUltimaFact({ stare: 'incarc' })
      fetch('/api/factura-oblio', { cache: 'no-store' }).then(r => r.json().then(o => ({ ok: r.ok, o }))).then(({ ok, o }) => {
        if (anulat) return
        setUltimaFact(ok ? { stare: 'ok', data: o.ultima?.data, numar: o.ultima?.numar } : { stare: 'eroare', eroare: o.error || 'eroare' })
      }).catch(e => { if (!anulat) setUltimaFact({ stare: 'eroare', eroare: e instanceof Error ? e.message : 'eroare' }) })
    }
    // Data emiterii porneste de la ultima data aleasa (cerut direct: „la data emiterii să fie mereu ultima pe care am setat-o”)
    // - in setari, aceeasi pe orice dispozitiv; niciodata in viitor (ziua de azi e limita)
    if (editing.canal === 'airbnb' && !editing.factura_numar) supabase.from('setari').select('valoare').eq('cheie', CHEIE_DATA_EMITERE).maybeSingle().then(({ data }) => {
      const d = String(data?.valoare || '')
      if (!anulat && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= aziRo()) setDataEmitere(d)
    })
    return () => { anulat = true }
  }, [open, editing?.canal, !!editing?.factura_numar, ultimaCerere])  // eslint-disable-line react-hooks/exhaustive-deps

  // Salvare automata (cerut direct: „să se salveze automat modificările făcute - adăugăm cod de rezervare, se salvează,
  // adăugăm alt preț, se salvează”): la o rezervare EXISTENTA, fiecare modificare se scrie singura la ~0,9 s dupa ultima
  // tastare (rezervarea + suma de facturat). Rezervarile noi se creeaza in continuare cu „Salvează rezervarea”.
  const curat = (r: any) => { if (!r) return ''; const { apartament: _a, proprietar: _p, updated_at: _u, ...rest } = r; return JSON.stringify(rest) }
  const clientDeSalvat = () => JSON.stringify(clientFact) !== clientSalvat
  async function salveazaClient(): Promise<string | null> {
    if (!editing?.id || !clientDeSalvat()) return null
    const c = clientFact
    const { error } = await supabase.from('setari').upsert({ cheie: `client_factura_${editing.id}`, valoare: JSON.stringify(c) }, { onConflict: 'cheie' })
    if (!error) setClientSalvat(JSON.stringify(c))
    return error ? error.message : null
  }
  const arePending = () => !!editing?.id && !!original && (curat(editing) !== curat(original) || String(sumaFact) !== String(sumaFactSalvata) || clientDeSalvat())
  async function salveazaAuto(): Promise<boolean> {
    if (!editing?.id || autoInZbor.current || !arePending()) return true
    autoInZbor.current = true
    const instantaneu = editing, sumaAcum = sumaFact
    setAuto({ stare: 'salvez' })
    try {
      if (String(sumaAcum) !== String(sumaFactSalvata)) {
        const cheie = `suma_facturare_${instantaneu.id}`
        const { error } = sumaAcum === '' || !(Number(sumaAcum) > 0)
          ? await supabase.from('setari').delete().eq('cheie', cheie)
          : await supabase.from('setari').upsert({ cheie, valoare: String(sumaAcum) }, { onConflict: 'cheie' })
        if (error) { setAuto({ stare: 'eroare', mesaj: error.message }); return false }
        setSumaFactSalvata(sumaAcum)
      }
      const eCl = await salveazaClient()
      if (eCl) { setAuto({ stare: 'eroare', mesaj: eCl }); return false }
      if (curat(instantaneu) !== curat(original)) {
        const err = await salveazaRezervare(instantaneu, apartamente)
        if (err) { setAuto({ stare: 'eroare', mesaj: err }); return false }
        setOriginal(instantaneu)
      }
      autoSalvate.current = true
      setAuto({ stare: 'salvat', ora: new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }) })
      return true
    } finally { autoInZbor.current = false }
  }
  useEffect(() => {
    if (!open || !editing?.id || !arePending()) return
    const t = setTimeout(() => { void salveazaAuto() }, 900)
    return () => clearTimeout(t)
  }, [open, editing, sumaFact, sumaFactSalvata, original, auto.stare, clientFact, clientSalvat])  // eslint-disable-line react-hooks/exhaustive-deps
  // inchiderea: ce n-a apucat sa se salveze se salveaza acum; lista se reincarca daca s-a salvat ceva
  async function inchide() {
    if (arePending()) await salveazaAuto()
    if (autoSalvate.current) { autoSalvate.current = false; onReload?.() }
    onClose()
  }

  // ultima factura RH necitita (ex. Oblio indisponibil) -> se reincearca singur la 20 s, cat timp fereastra e deschisa
  useEffect(() => {
    if (!open || ultimaFact.stare !== 'eroare') return
    const t = setTimeout(() => setUltimaCerere(x => x + 1), 20000)
    return () => clearTimeout(t)
  }, [open, ultimaFact])

  // salvarea: întâi suma de facturat (dacă rezervarea există), apoi rezervarea
  async function salveazaTot() {
    if (editing?.id && String(sumaFact) !== String(sumaFactSalvata)) {
      const cheie = `suma_facturare_${editing.id}`
      const { error } = sumaFact === '' || !(Number(sumaFact) > 0)
        ? await supabase.from('setari').delete().eq('cheie', cheie)
        : await supabase.from('setari').upsert({ cheie, valoare: String(sumaFact) }, { onConflict: 'cheie' })
      if (!error) setSumaFactSalvata(sumaFact)
    }
    await salveazaClient()
    onSave()
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void inchide()
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); salveazaTot() }
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return
      const t = e.target as HTMLElement | null
      // textarea = rand nou; pe butoane / linkuri Enter le apasa pe ele; ferestrele peste formular (confirmare client) au tastele lor
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.tagName === 'A' || t.isContentEditable)) return
      if (document.querySelector('.rz-panel ~ *:not(style)')) return
      e.preventDefault()
      if (tasta.current.confirm) { if (enterTimer.current) clearTimeout(enterTimer.current); enterTimer.current = null; tasta.current.confirm(); return }
      if (enterTimer.current) { clearTimeout(enterTimer.current); enterTimer.current = null; tasta.current.dublu?.(); return }
      enterTimer.current = setTimeout(() => { enterTimer.current = null; tasta.current.enter?.() }, 350)
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); if (enterTimer.current) { clearTimeout(enterTimer.current); enterTimer.current = null } }
  }, [open, onClose, onSave, sumaFact, sumaFactSalvata, editing, original])  // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !editing) return null

  const set = (patch: Record<string, any>) => setEditing((prev: any) => ({ ...prev, ...patch }))
  // avansul potriveste singur statusul platii si pune data de azi la primul avans (ambele se pot schimba de mana)
  const setAvans = (v: number | '') => setEditing((prev: any) => {
    const av = Number(v) || 0, totalRez = Number(prev.valoare_bruta) || 0, st = prev.status_plata
    // „Achitat” pus de avans (avansul acoperea totalul) se retrage odata cu avansul; „Achitat” pus de mana ramane
    const achitatDinAvans = st === 'achitat' && totalRez > 0 && (Number(prev.avans) || 0) >= totalRez
    const status = av > 0 && totalRez > 0 && av >= totalRez ? 'achitat'
      : av > 0 ? (st === 'achitat' && !achitatDinAvans ? 'achitat' : 'avans')
      : st === 'avans' || achitatDinAvans ? 'neplatit' : st
    return { ...prev, avans: v, avans_data: av > 0 ? (prev.avans_data || aziRo()) : null, ...(av > 0 ? {} : { avans_metoda: null }), status_plata: status }
  })
  const apt = apartamente.find(a => a.id === editing.apartament_id)
  const nopti = editing.data_checkin && editing.data_checkout
    ? Math.max(0, Math.round((new Date(editing.data_checkout).getTime() - new Date(editing.data_checkin).getTime()) / 86400000))
    : 0
  const moneda = editing.moneda || 'RON'
  const telWa = (() => { const n = normalizeWaPhone(String(editing.telefon_client || '')); return n.replace(/\D/g, '').length >= 8 ? n : '' })()
  const cod = COD_CANAL[editing.canal] || { label: 'Cod rezervare platformă', ph: 'nr. rezervării de la platformă' }
  const procentAdmin = Number((apt as any)?.comision_procent || 20)
  // decont proprietar doar la apartamentele pe comision; la ale noastre: venitul net = brut - comisionul platformei - costuri
  const cuDecont = !!editing.apartament_id && areDecontProprietar(apt as any)
  const venitNet = Math.round(((Number(editing.valoare_bruta) || 0) - comision - totalCosturi) * 100) / 100
  const pePerNoapte = nopti > 0 ? (Number(editing.valoare_bruta) || 0) / nopti : 0
  const noptiIntre = (ci: string, co: string) => ci && co ? Math.max(0, Math.round((new Date(co).getTime() - new Date(ci).getTime()) / 86400000)) : 0
  const total = (pret: number, n: number) => Math.round(pret * n * 100) / 100
  // Schimbarea datelor (cerut direct: „dacă scădem perioada de check-in / check-out să scadă, să crească automat și suma,
  // nu să se împartă toată suma la zile mai puține sau mai multe”): pretul pe NOAPTE ramane fix si totalul = pret × noptile noi
  // (pretul scris de mana, altfel totalul / noptile de dinainte, nerotunjit - 500 / 3 nopti × 4 = 666,67, nu 666,68)
  const setDate = (patch: { data_checkin?: string; data_checkout?: string }) => {
    set(patch)
    const brut = Number(editing.valoare_bruta) || 0
    const baza = pretNoapte !== null && Number(pretNoapte) > 0 ? Number(pretNoapte) : nopti > 0 && brut > 0 ? brut / nopti : pretBaza.current
    if (!(baza > 0)) return
    pretBaza.current = baza
    const n = noptiIntre(patch.data_checkin ?? editing.data_checkin, patch.data_checkout ?? editing.data_checkout)
    if (n > 0) recalcComisionPlatforma(total(baza, n), editing.comision_platforma_procent)
  }
  const pretAfisat = pretNoapte !== null ? pretNoapte : (pePerNoapte > 0 ? Math.round(pePerNoapte * 100) / 100 : '')

  // Factura (Oblio, prin ContaFlow): doar Airbnb, rezervare salvata, cu cod si suma, fara modificari nesalvate
  const campuriFactura = ['cod_rezervare_platforma', 'valoare_bruta', 'nume_client', 'data_checkin', 'data_checkout', 'canal', 'apartament_id', 'nr_persoane', 'telefon_client']
  const nesalvat = (!!original && campuriFactura.some(k => String(original[k] ?? '') !== String(editing[k] ?? ''))) || String(sumaFact) !== String(sumaFactSalvata)
  const deFacturat = Number(sumaFact) > 0 ? Number(sumaFact) : Number(editing.valoare_bruta) || 0
  const eRo = !altaTara && eRomania(clientFact.tara)
  const sugestiiLoc = eRo ? (clientFact.judet ? localitatiJudet(clientFact.judet) : []) : oraseTara(clientFact.tara)
  const MOTIV_NESALVAT = 'Salvează întâi modificările — factura se emite din datele salvate'
  const motivFaraFactura =
    !editing.id && validareRezervare(editing) ? validareRezervare(editing) :
    editing.canal !== 'airbnb' ? 'Facturarea automată e doar pentru rezervările Airbnb' :
    !String(editing.cod_rezervare_platforma || '').trim() ? 'Completează codul rezervării Airbnb' :
    !(deFacturat > 0) ? 'Completează valoarea brută sau suma de facturat' :
    editing.status_rezervare === 'anulata' ? 'Rezervarea e anulată' :
    clientFact.pj && !String(clientFact.cui || '').trim() ? 'Scrie CUI-ul firmei' :
    clientFact.pj && !String(clientFact.firma || '').trim() ? 'Caută firma după CUI (sau scrie denumirea)' :
    altaTara && !clientFact.tara.trim() ? 'Scrie țara clientului' :
    eRo && !clientFact.judet ? 'Alege județul de domiciliu al clientului' :
    !clientFact.localitate.trim() ? 'Completează localitatea de domiciliu a clientului' :
    !dataEmitere ? 'Alege data emiterii' : dataEmitere > aziRo() ? 'Data emiterii nu poate fi în viitor' :
    ultimaFact.stare === 'incarc' ? 'Se verifică ultima factură RH…' :
    // (cerut direct: „să putem genera factura și, imediat ce avem din nou tokenul, să primim informația actualizată”) - lista
    // necitita nu mai blocheaza: ContaFlow verifica oricum data fata de ultima factura RH chiar inainte de emitere
    ultimaFact.data && dataEmitere < ultimaFact.data ? `Interzis: data e înaintea ultimei facturi RH (${ultimaFact.data.split('-').reverse().join('.')}) — alege această dată sau una ulterioară` :
    // la final: asa Enter dublu stie ca singura piedica e salvarea (o face el, apoi emite)
    editing.id && nesalvat ? MOTIV_NESALVAT : null
  const alegeDataEmitere = (d: string) => {
    setDataEmitere(d)
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= aziRo()) void supabase.from('setari').upsert({ cheie: CHEIE_DATA_EMITERE, valoare: d }, { onConflict: 'cheie' }).then(() => {})   // builderul Supabase porneste cererea doar la then
  }
  const setClient = (p: Partial<ClientFactura>) => setClientFact(c => ({ ...c, ...p }))
  async function cautaFirma() {
    setFirmaStare({ incarc: true })
    try {
      const res = await fetch('/api/firma?cui=' + encodeURIComponent(String(clientFact.cui || '')), { cache: 'no-store' })
      const o = await res.json()
      if (!res.ok) { setFirmaStare({ eroare: o.error || 'Căutarea a eșuat' }); return }
      setAltaTara(false)
      setClient({ cui: o.cui, firma: o.firma, regCom: o.regCom, platitorTva: o.platitorTva, tara: 'Romania', judet: o.judet, localitate: o.localitate, adresa: o.adresa })
      setFirmaStare({ avert: o.radiata ? 'Atenție: firma apare RADIATĂ la ANAF' : o.inactiva ? 'Atenție: firma apare INACTIVĂ la ANAF' : undefined })
    } catch (e) { setFirmaStare({ eroare: e instanceof Error ? e.message : 'Căutarea a eșuat' }) }
  }
  const zz = (d: string) => d ? d.split('-').reverse().join('.') : ''

  async function emiteFactura() {
    setFactura({ etapa: 'trimit' })
    try {
      // rezervare noua (cerut direct: „de ce nu pot salva?” - butonul cerea intai salvarea): se creeaza acum, apoi se factureaza
      let rezervareId = editing.id
      if (!rezervareId) {
        const { data: nou, error } = await supabase.from('rezervari').insert(payloadRezervare(editing, apartamente)).select('id').single()
        if (error || !nou) { setFactura({ etapa: 'idle', eroare: 'Rezervarea nu s-a putut salva: ' + (error?.message || 'eroare') }); return }
        rezervareId = nou.id; idCreat.current = nou.id
        if (Number(sumaFact) > 0) await supabase.from('setari').upsert({ cheie: `suma_facturare_${nou.id}`, valoare: String(sumaFact) }, { onConflict: 'cheie' })
        await supabase.from('setari').upsert({ cheie: `client_factura_${nou.id}`, valoare: JSON.stringify(clientFact) }, { onConflict: 'cheie' })
        const cuId = { ...editing, id: nou.id }
        setEditing(cuId); setOriginal(cuId); setSumaFactSalvata(sumaFact); setClientSalvat(JSON.stringify(clientFact))
        autoSalvate.current = true
      }
      const res = await fetch('/api/factura-oblio', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rezervareId, dataEmitere, client: clientFact }),
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok || !out.numar) {
        // refuz pentru data: ContaFlow intoarce si ultima factura RH -> caseta se actualizeaza pe loc
        if (out.ultima?.data) setUltimaFact({ stare: 'ok', data: out.ultima.data, numar: out.ultima.numar })
        setFactura({ etapa: 'idle', eroare: out.error || `Eroare ${res.status}` }); return
      }
      // si data emiterii (inainte lipsea din patch -> salvarea automata o rescria cu gol)
      const patch = { factura_serie: out.serie, factura_numar: out.numar, factura_link: out.link, status_facturare: 'facturata', factura_emisa_la: new Date().toISOString() }
      set(patch)
      setOriginal((o: any) => ({ ...o, ...patch }))
      setUltimaCerere(x => x + 1)
      alegeDataEmitere(dataEmitere)   // data folosita ramane cea propusa data viitoare
      setFactura({ etapa: 'idle', info: out.avertisment || (out.dejaEmisa ? 'Factura era deja emisă' : 'Factura a fost emisă și trimisă în SPV') })
      onReload?.()
    } catch (e) {
      setFactura({ etapa: 'idle', eroare: e instanceof Error ? e.message : 'Emiterea a eșuat' })
    }
  }

  async function stornezaFactura() {
    if (!editing.id || !editing.factura_numar) return
    setStorno({ etapa: 'trimit' })
    try {
      const res = await fetch('/api/factura-oblio/storno', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rezervareId: editing.id }) })
      const out = await res.json().catch(() => ({}))
      if (!res.ok || !out.storno?.numar) { setStorno({ etapa: 'idle', eroare: out.error || `Eroare ${res.status}` }); return }
      // rezervarea revine la „Nefacturat” si in fereastra (si in „original”, ca salvarea automata sa nu rescrie factura veche)
      const patch = { factura_serie: null, factura_numar: null, factura_link: null, factura_emisa_la: null, status_facturare: 'nefacturat' }
      set(patch)
      setOriginal((o: any) => ({ ...o, ...patch }))
      if (Array.isArray(out.stornari)) setStornari(out.stornari)
      setStorno({ etapa: 'idle', link: out.storno.link, info: out.avertisment || `Factura ${out.original.serie} ${out.original.numar} a fost stornată prin ${out.storno.serie} ${out.storno.numar} (trimisă în SPV). Poți emite o factură nouă.` })
      setUltimaCerere(x => x + 1)
      onReload?.()
    } catch (e) {
      setStorno({ etapa: 'idle', eroare: e instanceof Error ? e.message : 'Stornarea a eșuat' })
    }
  }

  const numeApt = (id: any) => { const a: any = apartamente.find(x => x.id === id); return a ? (a.nota ? `${a.nota} · ${String(a.nume).replace(/\s*by AB HOMES\s*/i, '')}` : a.nume) : id ? 'alt apartament' : '—' }
  // fișa de cazare în istoric (cerut direct: „la istoric să vedem și când s-a completat fișa de cazare, la ce oră, în ce zi”)
  const evFisa: Eveniment[] = []
  if (fisaRez?.completata_la) { const d = fisaRez.date || {}; evFisa.push({ la: fisaRez.completata_la, pana_la: fisaRez.completata_la, tip: 'fisa', sursa: 'fisa',
    randuri: [{ icon: '📋', text: `${d.precompletata ? 'Fișa scurtă confirmată de oaspete (datele din buletin erau salvate)' : 'Fișa de cazare completată de oaspete'}${d.pj && d.firma?.denumire ? ` · factură pe firmă: ${d.firma.denumire}` : ''}`, ton: 'bun' },
      ...(d.nevoi ? [{ icon: '💬', text: `Mai are nevoie: ${d.nevoi}`, ton: 'neutru' as const }] : [])] }) }
  // Update 371: datele din buletin salvate ca fișă la crearea rezervării
  if (fisaRez?.date?.precompletata?.la) evFisa.push({ la: fisaRez.date.precompletata.la, pana_la: fisaRez.date.precompletata.la, tip: 'fisa', sursa: 'aplicatie',
    randuri: [{ icon: '🪪', text: `Datele din buletin salvate în fișa de cazare (${fisaRez.date.precompletata.sursa === 'calendar' ? 'din Calendar' : 'de Asistent'}) — oaspetele confirmă doar scopul`, ton: 'neutru' }] })
  if (fisaRez?.fara_fisa && fisaRez.fara_fisa_la) evFisa.push({ la: fisaRez.fara_fisa_la, pana_la: fisaRez.fara_fisa_la, tip: 'fisa_urgenta', sursa: 'aplicatie',
    randuri: [{ icon: '🔓', text: 'Acces fără fișă deblocat (urgență)', ton: 'neutru' }] })
  // Update 377 (cerut direct: „du informația [despre linkul de check-in] în zona de istoric, să fie toate acolo”): fiecare
  // deschidere a linkului de check-in e un rând în istoric (oră, ce a făcut, ce a văzut, aparatul); rezumatul e deasupra
  const vizLink = fisaRez?.vizite || null
  for (const e of vizLink?.evenimente || []) evFisa.push({ la: e.la, pana_la: e.la, tip: 'link', sursa: 'fisa',
    // Update 379: copierea Wi-Fi-ului / parolei / codului de pe pagina cu datele de acces
    randuri: eCopiere(e.tip) ? [{ icon: e.tip === 'copiat_cod' ? '🔑' : '📶', text: `${(TIP_TEXT[e.tip] || e.tip).replace(/^a /, 'A ')}${e.tip === 'copiat_cod' ? '' : ' — probabil e la locație'}${e.disp ? ` · ${e.disp}` : ''}`, ton: 'bun' }] : [{ icon: e.etapa === 'acces' ? '🔑' : '🔗', text: `${e.tip === 'dupa_fisa' ? 'A trimis fișa și vede' : `${(TIP_TEXT[e.tip] || e.tip).replace(/^a /, 'A ')} de check-in → vede`} ${ETAPA_TEXT[e.etapa] || e.etapa}${e.disp ? ` · ${e.disp}` : ''}`, ton: e.etapa === 'acces' ? 'bun' : 'neutru' }] })
  const evIst = ist.stare === 'ok' ? [...evenimente(ist.intrari, numeApt, moneda), ...evFisa].sort((a, b) => Date.parse(b.la) - Date.parse(a.la)) : []
  // cifra de pe filă numără modificările, nu și fiecare deschidere a linkului
  const nrIst = evIst.filter(e => e.tip !== 'creata' && e.tip !== 'link').length
  const stLink = stadiuLink(vizLink, { completata: !!fisaRez?.completata_la, faraFisa: !!fisaRez?.fara_fisa || (!!fisaRez?.dateAct && !fisaRez?.precompletata), checkin: fisaRez?.checkin || editing.data_checkin, azi: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' }) })

  // ce fac Enter / Enter dublu cu starea de acum (efectul de taste citeste mereu valorile curente de aici)
  tasta.current = {
    enter: () => { if (!saving && factura.etapa !== 'trimit') void salveazaTot() },
    dublu: () => {
      setTab('factura')
      if (factura.etapa === 'trimit') return
      if (editing.factura_numar) { setFactura({ etapa: 'idle', info: `Factura ${editing.factura_serie || ''} ${editing.factura_numar} e deja emisă` }); return }
      // singura piedica = modificari inca nesalvate automat: se salveaza acum, apoi se emite
      if (motivFaraFactura === MOTIV_NESALVAT && !autoInZbor.current) { void salveazaAuto().then(ok => { if (ok) void emiteFactura() }); return }
      if (motivFaraFactura) { setFactura({ etapa: 'idle', eroare: `Enter dublu: factura nu se poate emite — ${motivFaraFactura}` }); return }
      void emiteFactura()
    },
    confirm: factura.etapa === 'confirm' && !motivFaraFactura ? () => void emiteFactura() : undefined,
  }

  return (
    <div className="rz" onClick={e => { if (e.target === e.currentTarget) void inchide() }}>
      <style>{CSS}</style>
      <div className="rz-panel">
        {/* ── Antet ── */}
        <header className="rz-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="rz-lbl" style={{ marginBottom: 2 }}>{editing.id ? 'Editează rezervare' : 'Rezervare nouă'}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 20, fontWeight: 700, color: C.text, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                {editing.nume_client || 'Client nou'}
              </h2>
              {clientFact.umbrela && clientFact.firma && <span data-umbrela-pill className="rz-pill" title="Rezervare pe firmă — oaspetele principal e cel de mai sus" style={{ ...pill(TONE.blue), maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>🏢 {clientFact.firma}</span>}
              <span className="rz-pill" style={{ ...pill({ c: platforma(editing.canal).t, bg: `${platforma(editing.canal).c}26`, b: `${platforma(editing.canal).c}80` }), display: 'inline-flex', alignItems: 'center', gap: 5 }}><InsignaPlatforma k={editing.canal} size={15} />{CANALE_LABEL[editing.canal] || editing.canal}</span>
              {editing.cod_rezervare_platforma && <span className="rz-pill rz-mono" style={pill(TONE.amber)}># {editing.cod_rezervare_platforma}</span>}
            </div>
            <div style={{ fontSize: 13, color: C.text2, marginTop: 4 }}>
              {apt ? `${(apt as any).nota ? (apt as any).nota + ' · ' : ''}${apt.nume}` : 'Fără apartament'}
              <span style={{ color: C.faint }}> · </span>{fmtZi(editing.data_checkin)} → {fmtZi(editing.data_checkout)}
              <span style={{ color: C.faint }}> · </span>{nopti === 0 && editing.data_checkin ? `☀ de zi${textOre(editing) ? ' · ' + textOre(editing) : ''}` : `${nopti} ${nopti === 1 ? 'noapte' : 'nopți'}`}
              <span style={{ color: C.faint }}> · </span>{Number(editing.nr_persoane) || 1} pers.
            </div>
          </div>
          <button type="button" onClick={() => void inchide()} aria-label="Închide" className="rz-x"><X size={16} /></button>
        </header>

        <nav className="rz-tabs" role="tablist" aria-label="Secțiuni rezervare">
          {([['rezervare', 'Rezervare', <CalendarDays key="i" size={14} />], ['bani', 'Bani', <Wallet key="i" size={14} />], ['factura', 'Factură', <Receipt key="i" size={14} />], ['whatsapp', 'WhatsApp', <MessageCircle key="i" size={14} />], ['istoric', 'Istoric', <History key="i" size={14} />]] as [TabRez, string, ReactNode][]).map(([k, l, ic]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-tab-btn={k} className="rz-tab" onClick={() => setTab(k)}>
              {ic}{l}
              {k === 'factura' && (editing.factura_numar ? <span className="rz-tab-dot" style={{ background: C.green }} title="Facturată" /> : editing.status_facturare === 'de_facturat' ? <span className="rz-tab-dot" style={{ background: C.amber }} title="De facturat" /> : null)}
              {k === 'istoric' && nrIst > 0 && <span className="rz-tab-n">{nrIst}</span>}
            </button>
          ))}
        </nav>

        <div className="rz-body">
          <div className="rz-main">
            <section data-tab="rezervare" hidden={tab !== 'rezervare'}>
            <Group title="Perioadă și apartament" first>
              <div className="rz-grid">
                <div>
                  <Label>Apartament *</Label>
                  <select data-apt-select value={editing.apartament_id || (inAsteptare(editing) ? IN_ASTEPTARE : '')} onChange={e => {
                    const v = e.target.value
                    if (v === IN_ASTEPTARE) setEditing((p: typeof editing) => ({ ...p, apartament_id: '', proprietar_id: '', _in_asteptare: true }))
                    else { onAptChange(v); setEditing((p: typeof editing) => ({ ...p, _in_asteptare: false })) }
                  }}>
                    <option value="">— Selectează —</option>
                    <option value={IN_ASTEPTARE}>⏸ În așteptare — fără apartament (o pun mai târziu)</option>
                    {apartamente.map(a => <option key={a.id} value={a.id}>{(a as any).nota ? `${(a as any).nota} · ${a.nume}` : a.nume}</option>)}
                  </select>
                  {!editing.apartament_id && inAsteptare(editing) && (
                    <div data-apt-asteptare style={{ fontSize: 11, color: C.faint, marginTop: 5, lineHeight: 1.4 }}>
                      Rezervarea rămâne în „Rezervări fără apartament”, sus în Calendar — de acolo o pui pe un apartament liber când știi unde.
                    </div>
                  )}
                </div>
                <div>
                  <Label>Canal</Label>
                  <div className="rz-canale" role="radiogroup" aria-label="Canal">
                    {/* Canale din afara listei (ex. „intern” din calendar) raman selectate, ca buton separat */}
                    {[...(editing.canal && !CANALE_LABEL[editing.canal] ? [[editing.canal, editing.canal.charAt(0).toUpperCase() + editing.canal.slice(1)]] : []), ...Object.entries(CANALE_LABEL)].map(([k, v]) => {
                      const p = platforma(k), ales = editing.canal === k
                      return (
                        <button key={k} type="button" role="radio" aria-checked={ales} data-canal={k} className="rz-canal" onClick={() => setEditing((prev: any) => cuCanal(prev, k))}
                          style={ales ? { borderColor: p.c, background: `${p.c}24`, color: p.t, boxShadow: `0 0 0 1px ${p.c} inset` } : undefined}>
                          <InsignaPlatforma k={k} /><span>{v}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
              <div className="rz-grid rz-dates" style={{ marginTop: 12 }}>
                <div><Label>Check-in *</Label><input type="date" value={editing.data_checkin} onChange={e => setDate({ data_checkin: e.target.value })} /></div>
                <div className="rz-nights" title="Nopți"><Moon size={12} />{nopti}</div>
                <div><Label>Check-out *</Label><input type="date" value={editing.data_checkout} onChange={e => setDate({ data_checkout: e.target.value })} /></div>
                <div>
                  <Label>Persoane</Label>
                  <div className="rz-step">
                    <button type="button" onClick={() => set({ nr_persoane: Math.max(1, (Number(editing.nr_persoane) || 1) - 1) })} aria-label="Mai puține"><Minus size={13} /></button>
                    <input type="number" min={1} value={numVal(editing.nr_persoane, 1)} onChange={e => set({ nr_persoane: numInput(e.target.value, 1) })} />
                    <button type="button" onClick={() => set({ nr_persoane: (Number(editing.nr_persoane) || 0) + 1 })} aria-label="Mai multe"><Plus size={13} /></button>
                  </div>
                </div>
              </div>
              {editing.data_checkin && editing.data_checkout && editing.data_checkout < editing.data_checkin && (
                <div data-rez-date-gresite className="rz-msg rz-msg-err" style={{ marginTop: 10 }}><AlertTriangle size={13} /> Check-out-ul e înaintea check-in-ului — corectează datele.</div>
              )}
              {suprapuse.length > 0 && (
                <div data-rez-suprapunere style={{ marginTop: 10, padding: '9px 12px', borderRadius: 10, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.35)', fontSize: 12.5, color: '#FCD34D', lineHeight: 1.45 }}>
                  ⚠ Apartamentul mai are o rezervare în aceste nopți: {suprapuse.map(x => `${x.nume} (${fmtZi(x.ci)} → ${fmtZi(x.co)})`).join(', ')}. Verifică să nu fie o dublură.
                </div>
              )}
              {/* orele de stat la locație (Update 317): obligatorii la rezervarea de zi (check-out în aceeași zi), opționale altfel */}
              {(() => { const o = oreRezervare(editing), deZi = !!editing.data_checkin && editing.data_checkin === editing.data_checkout
                const de = editing.ora_checkin ?? o?.de ?? '', pana = editing.ora_checkout ?? o?.pana ?? ''
                const setOre = (p: { ora_checkin?: string; ora_checkout?: string }) => set({ ora_checkin: de, ora_checkout: pana, ...p })
                return <div data-ore-locatie data-de-zi={deZi ? 'da' : 'nu'} style={{ marginTop: 10, padding: deZi ? '10px 12px' : 0, borderRadius: 10, background: deZi ? 'rgba(251,191,36,0.07)' : 'transparent', border: deZi ? '1px solid rgba(251,191,36,0.25)' : 'none' }}>
                  {deZi && <div style={{ fontSize: 12, fontWeight: 700, color: '#FCD34D', marginBottom: 8 }}>☀ Rezervare de zi — fără noapte. Scrie orele de stat la locație.</div>}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    {/* Safari arată un câmp de oră GOL ca „12:30” gri (pare setat): gol = câmp text „implicit …”, devine oră la apăsare (Update 326) */}
                    <div><Label>{deZi ? 'De la ora *' : 'Ora sosirii (opțional)'}</Label><input data-ora-sosire type={de ? 'time' : 'text'} onFocus={e => { e.currentTarget.type = 'time' }} onBlur={e => { if (!e.currentTarget.value) e.currentTarget.type = 'text' }} value={de} onChange={e => setOre({ ora_checkin: e.target.value })} placeholder="implicit 15:00" /></div>
                    <div><Label>{deZi ? 'Până la ora *' : 'Ora plecării (opțional)'}</Label><input data-ora-plecare type={pana ? 'time' : 'text'} onFocus={e => { e.currentTarget.type = 'time' }} onBlur={e => { if (!e.currentTarget.value) e.currentTarget.type = 'text' }} value={pana} onChange={e => setOre({ ora_checkout: e.target.value })} placeholder="implicit 11:00" /></div>
                  </div>
                  {deZi && (() => {
                    // durate rapide (cerut direct: „să avem ore care sunt rezervate - 3, 4, 5, 6 ore până la ora X”): de la ora de sosire
                    // (fără ea: următoarea oră plină dacă e azi, altfel 12:00) + N ore -> „până la ora …”
                    const plus = (h: string, n: number) => { const [a, b] = h.split(':').map(Number); const t = Math.min(23 * 60 + 59, a * 60 + b + n * 60); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }
                    const start = de || (() => { const z = new Date(), azi = `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, '0')}-${String(z.getDate()).padStart(2, '0')}`; return editing.data_checkin === azi ? `${String(Math.min(23, z.getHours() + 1)).padStart(2, '0')}:00` : '12:00' })()
                    const durata = de && pana ? (Number(pana.slice(0, 2)) * 60 + Number(pana.slice(3)) - Number(de.slice(0, 2)) * 60 - Number(de.slice(3))) / 60 : 0
                    return <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                      <span style={{ fontSize: 11.5, color: C.faint }}>Durată:</span>
                      {[3, 4, 5, 6].map(h => <button key={h} type="button" data-durata-ore={h} onClick={() => setOre({ ora_checkin: start, ora_checkout: plus(start, h) })}
                        style={{ padding: '5px 11px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${durata === h ? 'rgba(251,191,36,0.8)' : 'rgba(159,215,255,0.2)'}`, background: durata === h ? 'rgba(245,158,11,0.2)' : 'transparent', color: durata === h ? '#FDE68A' : 'rgba(214,228,244,0.8)' }}>{h} ore</button>)}
                      {de && pana && pana > de && <span data-pana-la style={{ fontSize: 12, fontWeight: 700, color: '#FCD34D' }}>→ până la ora {pana}{durata > 0 && ![3, 4, 5, 6].includes(durata) ? ` (${Math.round(durata * 10) / 10} ore)` : ''}</span>}
                    </div> })()}
                  {!deZi && !de && !pana && <div style={{ fontSize: 11, color: C.faint, marginTop: 4 }}>Gol = check-in 15:00, check-out 11:00. Pentru o rezervare de câteva ore, pune check-out în aceeași zi cu check-in.</div>}
                </div> })()}
              {!editing.id && <div style={{ marginTop: 10 }}><AvertismentNealocate checkin={editing.data_checkin} checkout={editing.data_checkout} compact/></div>}
            </Group>

            <Group title={clientFact.umbrela ? 'Oaspete principal · rezervare pe firmă' : 'Oaspete'}>
              {clientFact.umbrela ? (
                <div data-umbrela style={{ marginBottom: 12, padding: 10, borderRadius: 10, border: '1px solid rgba(96,165,250,0.35)', background: 'rgba(96,165,250,0.06)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>🏢 Firma (plătitor · factură)</span>
                    <button type="button" data-umbrela-scoate className="rz-link" style={{ margin: '0 0 0 auto', fontSize: 11.5 }} onClick={() => setClient({ umbrela: false, pj: false })}>Scoate firma</button>
                  </div>
                  <div className="rz-grid rz-2">
                    <div><Label>Denumire firmă</Label><input data-umbrela-firma value={clientFact.firma || ''} onChange={e => setClient({ firma: e.target.value })} placeholder="ex. FIRMA SRL" /></div>
                    <div><Label>Telefon firmă</Label><input data-umbrela-tel type="tel" value={clientFact.telefonFirma || ''} onChange={e => setClient({ telefonFirma: e.target.value })} placeholder="contact firmă (opțional)" /></div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                    <div style={{ flex: 1, minWidth: 0 }}><Label>CUI (opțional)</Label><input value={clientFact.cui || ''} placeholder="ex. RO24837298" onChange={e => setClient({ cui: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (String(clientFact.cui || '').trim()) void cautaFirma() } }} /></div>
                    <button type="button" className="rz-btn" onClick={() => void cautaFirma()} disabled={firmaStare.incarc || !String(clientFact.cui || '').trim()} style={{ padding: '10px 14px' }}>{firmaStare.incarc ? <><Loader2 size={13} className="rz-spin" /> Caut…</> : 'Caută la ANAF'}</button>
                  </div>
                  {firmaStare.eroare && <div style={{ fontSize: 11.5, color: C.red }}>{firmaStare.eroare}</div>}
                  {firmaStare.avert && <div style={{ fontSize: 11.5, color: C.amber }}>{firmaStare.avert}</div>}
                  <div style={{ fontSize: 11, color: C.faint }}>Mai jos e oaspetele principal: lui îi merg mesajele WhatsApp, fișa de cazare și datele de acces. Factura se face pe firmă.</div>
                </div>
              ) : umbrelaForm ? (
                <div data-umbrela-form style={{ marginBottom: 12, padding: 10, borderRadius: 10, border: '1px solid rgba(96,165,250,0.35)', background: 'rgba(96,165,250,0.06)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 12.5, color: C.text2 }}><b style={{ color: C.text }}>{editing.nume_client || 'Firma'}</b> rămâne firma (plătitorul, factura). Cine e oaspetele principal?</div>
                  <div className="rz-grid rz-2">
                    <div><Label>Oaspete principal *</Label><input data-umbrela-nume autoFocus value={umbrelaForm.nume} onChange={e => setUmbrelaForm(f => f && { ...f, nume: e.target.value, eroare: undefined })} placeholder="Prenume Nume" /></div>
                    <div><Label>Telefon oaspete</Label><input data-umbrela-telefon type="tel" value={umbrelaForm.tel} onChange={e => setUmbrelaForm(f => f && { ...f, tel: e.target.value })} placeholder="+40 7xx xxx xxx" /></div>
                  </div>
                  {umbrelaForm.eroare && <div style={{ fontSize: 11.5, color: C.red }}>{umbrelaForm.eroare}</div>}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" data-umbrela-aplica className="rz-btn" onClick={() => {
                      const nume = umbrelaForm.nume.trim()
                      if (!nume) { setUmbrelaForm(f => f && { ...f, eroare: 'Scrie numele oaspetelui principal' }); return }
                      setFirmaStare({})
                      setClient({ umbrela: true, pj: true, tara: clientFact.tara || 'Romania', firma: String(clientFact.firma || '').trim() || String(editing.nume_client || '').trim(), telefonFirma: String(clientFact.telefonFirma || '').trim() || String(editing.telefon_client || '').trim() })
                      set({ nume_client: nume, telefon_client: umbrelaForm.tel.trim() || null })
                      setUmbrelaForm(null)
                    }} style={{ padding: '8px 14px' }}>✓ Aplică</button>
                    <button type="button" className="rz-btn" onClick={() => setUmbrelaForm(null)} style={{ padding: '8px 14px' }}>Renunță</button>
                  </div>
                </div>
              ) : (
                <button type="button" data-umbrela-btn className="rz-link" onClick={() => setUmbrelaForm({ nume: '', tel: '' })} style={{ margin: '0 0 10px', fontSize: 12 }}>🏢 Pe firmă, cu alt oaspete principal…</button>
              )}
              <div className="rz-grid rz-2">
                <div><Label>{clientFact.umbrela ? 'Oaspete principal *' : 'Nume client *'}</Label><input value={editing.nume_client || ''} onChange={e => set({ nume_client: e.target.value })} placeholder="Prenume Nume" /></div>
                <div>
                  <Label right={telWa ? <button type="button" className="rz-link" style={{ margin: 0, fontSize: 11.5 }} onClick={() => setTab('whatsapp')}>Mesaje WhatsApp →</button> : undefined}>{clientFact.umbrela ? 'Telefon oaspete' : 'Telefon'}</Label>
                  {/* buton WhatsApp langa numar (cerut direct: „să avem buton de WhatsApp pentru numărul de telefon”) - deschide chatul */}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input data-telefon-client type="tel" value={editing.telefon_client || ''} onChange={e => set({ telefon_client: e.target.value })} placeholder="+40 7xx xxx xxx" style={{ flex: 1, minWidth: 0 }} />
                    {telWa
                      ? <a data-wa-telefon href={`https://wa.me/${telWa}`} target="_blank" rel="noreferrer" title="Deschide chatul pe WhatsApp" aria-label="WhatsApp" className="rz-wa"><MessageCircle size={17} /></a>
                      : <span className="rz-wa" aria-hidden style={{ opacity: 0.3, cursor: 'default' }} title="Scrie numărul ca să poți deschide WhatsApp"><MessageCircle size={17} /></span>}
                  </div>
                </div>
                <div><Label>Email</Label><input type="email" value={editing.email_client || ''} onChange={e => set({ email_client: e.target.value })} placeholder="email@..." /></div>
                <div>
                  <Label right={!editing.cod_rezervare_platforma && editing.canal === 'airbnb' ? <span style={{ fontSize: 11, color: C.amber }}>necesar pe factură</span> : undefined}>{cod.label}</Label>
                  <div style={{ position: 'relative' }}>
                    <Hash size={13} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: C.amber, pointerEvents: 'none' }} />
                    <input value={editing.cod_rezervare_platforma || ''} placeholder={cod.ph} className="rz-mono"
                      onChange={e => set({ cod_rezervare_platforma: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                      style={{ paddingLeft: 30, letterSpacing: '.05em', ...(editing.canal === 'airbnb' && !editing.cod_rezervare_platforma ? { borderColor: 'rgba(245,158,11,0.45)' } : {}) }} />
                  </div>
                </div>
              </div>
            </Group>

            {/* Update 379 + 382: datele din buletin / fișă (CNP, act, domiciliu) - la vedere și completabile de mână */}
            {editing.id && (
              <Group title="Date de identificare">
                <IdentitateOaspete rezId={editing.id} numeClient={editing.nume_client || ''} observatii={editing.observatii || ''} fisa={fisaRez} cand={candIst}
                  onSalvat={date => setFisaRez(f => ({ ...(f || {}), date }))} />
              </Group>
            )}

            <Group title="Observații">
              <textarea value={editing.observatii || ''} onChange={e => set({ observatii: e.target.value })} rows={2} placeholder="Notițe interne..." style={{ resize: 'vertical' }} />
            </Group>

            {extra && <Group title="Acțiuni">{extra(editing)}</Group>}
            </section>

            <section data-tab="bani" hidden={tab !== 'bani'}>
            <Group title="Preț și încasări" first>
              <Label right={
                <select data-moneda-rez value={moneda} onChange={e => {
                  const la = e.target.value
                  if (la !== moneda && CAMPURI_BANI.some(f => Number(editing[f]) > 0)) setSchimbMoneda({ de: moneda, la }); else setSchimbMoneda(null)
                  set({ moneda: la })
                }} className="rz-mini" title="Moneda rezervării — toate sumele de aici sunt în moneda aceasta">
                  {Array.from(new Set([...MONEDE_REZ, moneda])).map(m => <option key={m}>{m}</option>)}
                </select>
              }>Preț pe noapte × {nopti} {nopti === 1 ? 'noapte' : 'nopți'}</Label>
              <div className="rz-calc">
                <Money value={pretAfisat} suffix={`${moneda}/n`} onChange={v => {
                  setPretNoapte(v)
                  recalcComisionPlatforma(v === '' ? '' : total(Number(v), nopti), editing.comision_platforma_procent)
                }} />
                <span className="rz-eq">=</span>
                <div>
                  <Money big value={editing.valoare_bruta} suffix={moneda} onChange={v => { setPretNoapte(null); recalcComisionPlatforma(v, editing.comision_platforma_procent) }} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, color: C.faint, marginTop: 4 }}>
                <span>preț / noapte</span><span>total rezervare (valoare brută)</span>
              </div>
              {moneda !== 'RON' && Number(editing.valoare_bruta) > 0 && cursuri[moneda] > 0 && (
                <div data-echiv-lei style={{ fontSize: 11.5, marginTop: 6, color: '#9FD7FF' }}>
                  ≈ {fmt(Math.round(Number(editing.valoare_bruta) * cursuri[moneda] * 100) / 100)} RON la cursul BNR de azi ({cursuri[moneda].toLocaleString('ro-RO', { maximumFractionDigits: 4 })}) · în rapoarte se trece în lei la cursul din ziua check-in-ului
                </div>
              )}
              {schimbMoneda && schimbMoneda.la === moneda && (() => {
                const k = (cursuri[schimbMoneda.de] || 0) / (cursuri[schimbMoneda.la] || 0)
                const conv = (v: any) => Math.round(Number(v) * k * 100) / 100
                return (
                  <div data-schimb-moneda style={{ marginTop: 8, padding: '8px 10px', borderRadius: 9, background: 'rgba(77,163,255,0.08)', border: '1px solid rgba(77,163,255,0.3)', fontSize: 12, color: '#D6E4F4', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span>Ai schimbat moneda din {schimbMoneda.de} în {schimbMoneda.la}. Sumele rămân cum sunt scrise{k > 0 && isFinite(k) ? <> — sau le transformi la cursul BNR ({fmt(Number(editing.valoare_bruta) || 0)} {schimbMoneda.de} → <b>{fmt(conv(editing.valoare_bruta))} {schimbMoneda.la}</b>)</> : ''}?</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {k > 0 && isFinite(k) && <button type="button" data-transforma className="rz-btn" style={{ fontSize: 12, padding: '5px 10px', borderColor: 'rgba(77,163,255,0.45)', color: '#7BC8FF' }}
                        onClick={() => { setPretNoapte(null); setEditing((prev: any) => { const o = { ...prev }; for (const f of CAMPURI_BANI) if (Number(o[f]) > 0) o[f] = conv(o[f]); return o }); setSchimbMoneda(null) }}>↻ Transformă sumele</button>}
                      <button type="button" className="rz-btn" style={{ fontSize: 12, padding: '5px 10px' }} onClick={() => setSchimbMoneda(null)}>Lasă-le așa</button>
                    </div>
                  </div>
                )
              })()}
              {!(Number(editing.valoare_bruta) > 0) && Number(editing.suma_incasata) > 0 && (
                <button type="button" className="rz-btn" style={{ marginTop: 8, fontSize: 12, padding: '6px 10px' }}
                  onClick={() => { setPretNoapte(null); recalcComisionPlatforma(Number(editing.suma_incasata), editing.comision_platforma_procent) }}>
                  Folosește încasatul ({fmt(Number(editing.suma_incasata))} {moneda}) ca total
                </button>
              )}
              <div className="rz-grid rz-2" style={{ marginTop: 12 }}>
                <div><Label>Taxă curățenie</Label><Money value={editing.taxa_curatenie_incasata} suffix={moneda} onChange={v => set({ taxa_curatenie_incasata: v })} /></div>
              </div>
              {/* Avans (cerut direct: „la rezervări să avem și o secțiune unde se trece avansul”): suma, data, cum s-a plătit,
                  restul de plată; statusul „Plată” se potrivește singur (Neplatit → Avans → Achitat) */}
              <div data-avans style={{ marginTop: 12, padding: 12, borderRadius: 12, border: `1px solid ${Number(editing.avans) > 0 ? 'rgba(245,180,60,0.35)' : 'rgba(255,255,255,0.08)'}`, background: Number(editing.avans) > 0 ? 'rgba(245,180,60,0.06)' : 'transparent' }}>
                <div className="rz-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
                  <div data-avans-suma><Label>Avans încasat</Label><Money value={editing.avans ?? ''} suffix={moneda} onChange={v => setAvans(v)} /></div>
                  <div><Label>Data avansului</Label><input data-avans-data type="date" value={editing.avans_data || ''} max={aziRo()} onChange={e => set({ avans_data: e.target.value || null })} /></div>
                  <div><Label>Plătit prin</Label>
                    <select data-avans-metoda value={editing.avans_metoda || ''} onChange={e => set({ avans_metoda: e.target.value || null })}>
                      <option value="">—</option>{METODE_AVANS.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                </div>
                {/* Avans de încasat (cerut direct: „cum avem Avans încasat, să avem și avans de încasat, până la data x”):
                    cât trebuie să trimită clientul și până când; după termen intră în reamintirea de la 16:00 */}
                <div className="rz-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', marginTop: 10 }}>
                  <div data-avans-cerut><Label>Avans de încasat</Label><Money value={editing.avans_cerut ?? ''} suffix={moneda} onChange={v => set({ avans_cerut: v, ...(Number(v) > 0 ? {} : { avans_termen: null }) })} /></div>
                  <div><Label>Până la data</Label><input data-avans-termen type="date" value={editing.avans_termen || ''} onChange={e => set({ avans_termen: e.target.value || null })} /></div>
                  {/* Update 390 (cerut direct: „să putem pune și ora, și asistentul AI să ne dea reminder cu o oră înainte”) */}
                  <div><Label>Ora (opțional)</Label><input data-avans-termen-ora type="time" disabled={!editing.avans_termen} value={editing.avans_termen_ora || ''} onChange={e => set({ avans_termen_ora: e.target.value || null })} title="Cu oră: Asistentul îți amintește cu o oră înainte" /></div>
                </div>
                {Number(editing.avans_cerut) > 0 && (() => {
                  const lipsa = Math.round((Number(editing.avans_cerut) - (Number(editing.avans) || 0)) * 100) / 100
                  const termen = editing.avans_termen as string | null, azi = aziRo()
                  const depasit = !!termen && termen < azi
                  return <div data-avans-cerut-stare data-depasit={depasit ? '1' : undefined} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 8, fontSize: 12.5 }}>
                    <span style={{ color: C.faint }}>{lipsa > 0 ? 'Avans de primit' : 'Avans cerut'}</span>
                    <b style={{ color: lipsa <= 0 ? C.green : depasit ? C.red : C.amber, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
                      {lipsa <= 0 ? '✓ primit' : `${fmt(lipsa)} ${moneda}${termen ? ` · ${textTermen(termen, editing.avans_termen_ora, azi, ACUM_RO().ora).text}` : ' · fără termen'}`}
                    </b>
                  </div>
                })()}
                {Number(editing.avans) > 0 && (() => {
                  const totalRez = Number(editing.valoare_bruta) || 0, rest = Math.round((totalRez - Number(editing.avans)) * 100) / 100
                  return <div data-rest-plata style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 8, fontSize: 12.5 }}>
                    <span style={{ color: C.faint }}>Rest de plată la sosire</span>
                    <b style={{ color: rest > 0 ? C.amber : C.green, fontVariantNumeric: 'tabular-nums' }}>{rest > 0 ? `${fmt(rest)} ${moneda}` : rest < 0 ? `avansul depășește totalul cu ${fmt(-rest)} ${moneda}` : 'achitat integral'}</b>
                  </div>
                })()}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                <Fold title="Încasat efectiv" open={showIncasat} onToggle={() => setShowIncasat(x => !x)}
                  value={<span style={{ color: Number(editing.suma_incasata) > 0 ? C.text : C.faint }}>{Number(editing.suma_incasata) > 0 ? `${fmt(Number(editing.suma_incasata))} ${moneda}` : '0 · editează'}</span>}>
                  <Money value={editing.suma_incasata} suffix={moneda} onChange={v => set({ suma_incasata: v })} />
                </Fold>
                <Fold title="Comision platformă" open={showComision} onToggle={() => setShowComision(s => !s)}
                  value={comision > 0 ? <span style={{ color: C.red }}>−{fmt(comision)} RON</span> : <span style={{ color: C.faint }}>0 · editează</span>}>
                  <div className="rz-grid" style={{ gridTemplateColumns: '0.8fr 1fr 1fr' }}>
                    <div>
                      <Label>Procent</Label>
                      <div style={{ position: 'relative' }}>
                        <input type="number" inputMode="decimal" min={0} max={100} step={0.5} value={numVal(editing.comision_platforma_procent, 0)}
                          onChange={e => recalcComisionPlatforma(editing.valoare_bruta, numInput(e.target.value, 0))} style={{ paddingRight: 26 }} />
                        <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 12, color: C.faint }}>%</span>
                      </div>
                    </div>
                    <div><Label>Valoare</Label><Money value={editing.comision_platforma_valoare} suffix={moneda} onChange={v => set({ comision_platforma_valoare: v })} /></div>
                    <div><Label>TVA / taxă</Label><Money value={editing.tva_comision_platforma} suffix={moneda} onChange={v => set({ tva_comision_platforma: v })} /></div>
                  </div>
                </Fold>
                <Fold title="Costuri operaționale" open={showCosturi} onToggle={() => setShowCosturi(s => !s)}
                  value={totalCosturi > 0 ? <span style={{ color: C.red }}>−{fmt(totalCosturi)} RON</span> : <span style={{ color: C.faint }}>0 · editează</span>}>
                  <div className="rz-grid rz-2">
                    {COSTURI.map(([k, l]) => (
                      <div key={k}><Label>{l}</Label><Money value={editing[k]} suffix={moneda} onChange={v => set({ [k]: v })} /></div>
                    ))}
                  </div>
                </Fold>
              </div>
            </Group>

            {editing.apartament_id && !cuDecont && (
              <Group title="Venit net">
                <div className="rz-total" data-venit-net>
                  <span>Rămâne la noi{comision > 0 || totalCosturi > 0 ? ` (după ${[comision > 0 && 'comisionul platformei', totalCosturi > 0 && 'costuri'].filter(Boolean).join(' și ')})` : ''}</span>
                  <b>{fmt(venitNet)} {moneda}</b>
                </div>
                <div className="rz-note" style={{ marginTop: 6 }}>Apartament al nostru — fără decont către proprietar. Decontul apare doar la apartamentele pe comision (setat în Apartamente).</div>
              </Group>
            )}
            {cuDecont && calcul && (
              <Group title="Decont proprietar">
                <div className="rz-rows">
                  <div><span>Bază calcul</span><b>{fmt(calcul.baza)} {moneda}</b></div>
                  <div><span>Comision administrator {procentAdmin}%</span><b style={{ color: C.red }}>−{fmt(calcul.comision)} {moneda}</b></div>
                </div>
                <div className="rz-total" data-decont-virat>
                  <span>De virat proprietarului</span>
                  <b>{fmt(calcul.suma_proprietar)} {moneda}</b>
                </div>
                {/* rezervare in valuta: decontul e in moneda ei; in Deconturi / Proprietari se trece in lei (curs BNR din ziua check-in-ului) */}
                {moneda !== 'RON' && cursuri[moneda] > 0 && (
                  <div data-decont-lei style={{ fontSize: 11.5, color: '#9FD7FF', marginTop: 6 }}>
                    ≈ {fmt(Math.round(calcul.suma_proprietar * cursuri[moneda] * 100) / 100)} RON de virat la cursul BNR de azi · în Deconturi se trece în lei la cursul din ziua check-in-ului
                  </div>
                )}
                <label className="rz-check">
                  <input type="checkbox" checked={!!editing.platit_proprietar}
                    onChange={e => set({ platit_proprietar: e.target.checked, suma_platita_proprietar: editing.suma_platita_proprietar ?? calcul.suma_proprietar })} />
                  Plătit către proprietar
                </label>
                {editing.platit_proprietar && (
                  <div style={{ marginTop: 8 }}><Label>Sumă plătită</Label><Money value={editing.suma_platita_proprietar} suffix={moneda} onChange={v => set({ suma_platita_proprietar: v })} /></div>
                )}
              </Group>
            )}

            </section>

            <section data-tab="factura" hidden={tab !== 'factura'}>
            <div data-sectiune-factura style={{ scrollMarginTop: 8 }} />
            <Group title="Sumă de facturat" first>
              <div style={{ maxWidth: 320 }}>
                <div data-suma-facturare>
                  <Label>Sumă de facturat</Label>
                  <Money value={sumaFact} suffix={moneda} onChange={v => setSumaFact(v)} />
                  <div style={{ fontSize: 11, marginTop: 4, color: Number(sumaFact) > 0 && Number(sumaFact) !== Number(editing.valoare_bruta) ? C.amber : C.faint }}>
                    {moneda !== 'RON' && <div data-factura-lei style={{ color: '#9FD7FF', marginBottom: 2 }}>Factura se emite în lei, la cursul BNR din data emiterii</div>}
                    {!(Number(sumaFact) > 0) ? `gol = se facturează totalul (${fmt(Number(editing.valoare_bruta) || 0)} ${moneda})`
                      : Number(sumaFact) !== Number(editing.valoare_bruta) ? `diferă de total (${fmt(Number(editing.valoare_bruta) || 0)} ${moneda}) cu ${fmt(Math.round((Number(sumaFact) - (Number(editing.valoare_bruta) || 0)) * 100) / 100)}` : 'egală cu totalul rezervării'}
                  </div>
                </div>
              </div>
            </Group>
            {/* (cerut direct: „să avem și aici secțiune de facturare de PJ; o dată completată, să rămână factura de făcut pe PJ, când
                va fi cazul”) - la rezervările care nu sunt Airbnb (Airbnb are blocul lui mai jos, cu domiciliul). Se păstrează în setari
                client_factura_<id> (salvarea automată), de unde le iau proforma, „Transformă în factură” și „Facturi gata de emis”. */}
            {editing.canal !== 'airbnb' && !editing.factura_numar && (
              <Group title="Facturare pe firmă (PJ)">
                <div data-pj-rezervare style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label className="rz-check" data-pj-bifa>
                    <input type="checkbox" checked={!!clientFact.pj} onChange={e => { const pj = e.target.checked; setFirmaStare({}); setClient(pj ? { pj, tara: 'Romania' } : { pj }); if (pj) setAltaTara(false) }} />
                    Factura se face pe persoană juridică (firmă)
                  </label>
                  {clientFact.pj && (<>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                      <div style={{ flex: 1 }}><Label>CUI firmă</Label><input data-pj-cui value={clientFact.cui || ''} placeholder="ex. RO24837298" onChange={e => setClient({ cui: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void cautaFirma() } }} /></div>
                      <button type="button" data-pj-cauta className="rz-btn" onClick={() => void cautaFirma()} disabled={firmaStare.incarc || !String(clientFact.cui || '').trim()} style={{ padding: '10px 14px' }}>
                        {firmaStare.incarc ? <><Loader2 size={13} className="rz-spin" /> Caut…</> : 'Caută la ANAF'}
                      </button>
                    </div>
                    {firmaStare.eroare && <div style={{ fontSize: 11.5, color: C.red }}>{firmaStare.eroare}</div>}
                    {firmaStare.avert && <div style={{ fontSize: 11.5, color: C.amber }}>{firmaStare.avert}</div>}
                    <div><Label>Denumire firmă</Label><input data-pj-denumire value={clientFact.firma || ''} placeholder="se completează din ANAF" onChange={e => setClient({ firma: e.target.value })} /></div>
                    <div className="rz-grid rz-2">
                      <div><Label>Nr. Reg. Com.</Label><input value={clientFact.regCom || ''} onChange={e => setClient({ regCom: e.target.value })} /></div>
                      <div><Label>TVA</Label><select value={clientFact.platitorTva ? 'da' : 'nu'} onChange={e => setClient({ platitorTva: e.target.value === 'da' })}><option value="nu">neplătitoare de TVA</option><option value="da">plătitoare de TVA (RO)</option></select></div>
                      <div><Label>Județ (sediu)</Label><select value={clientFact.judet} onChange={e => setClient({ judet: e.target.value })}><option value="">— alege —</option>{JUDETE.map(j => <option key={j} value={j}>{j}</option>)}</select></div>
                      <div><Label>Localitate (sediu)</Label><input value={clientFact.localitate} onChange={e => setClient({ localitate: e.target.value })} /></div>
                      <div style={{ gridColumn: '1 / -1' }}><Label>Adresa sediului</Label><input value={clientFact.adresa} onChange={e => setClient({ adresa: e.target.value })} /></div>
                    </div>
                    <div data-pj-stare style={{ fontSize: 11.5, lineHeight: 1.45, color: String(clientFact.cui || '').trim() && String(clientFact.firma || '').trim() ? C.green : C.amber }}>
                      {String(clientFact.cui || '').trim() && String(clientFact.firma || '').trim()
                        ? <>✓ Rămâne salvat la rezervare: proforma și factura se emit pe <b>{clientFact.firma}</b> (CUI {clientFact.cui}), nu pe {editing.nume_client || 'oaspete'}.{(clientFact as any).din_fisa ? ' Completat de oaspete în fișa de cazare.' : ''}</>
                        : 'Scrie CUI-ul și apasă „Caută la ANAF” (sau completează denumirea).'}
                    </div>
                  </>)}
                </div>
              </Group>
            )}
            <Group title="Factură proformă">
              <ProformaOblio rezervareId={editing.id} activ={tab === 'factura'} client={clientFact} numeClient={editing.nume_client || ''} suma={sumaFact} nesalvat={arePending()}
                sumaText={`${fmt(Number(sumaFact) > 0 ? Number(sumaFact) : Number(editing.valoare_bruta) || 0)} ${moneda}${moneda !== 'RON' ? ' (în lei, la cursul BNR)' : ''}`}
                facturaRh={editing.factura_numar ? `${editing.factura_serie || ''} ${editing.factura_numar}`.trim() : null}
                // fără onReload aici: reîncărcarea listei demontează fereastra (se întorcea pe tabul Rezervare și factura nu se mai vedea);
                // lista se reîncarcă la închidere, ca după orice salvare
                onFacturata={() => { const patch = { status_facturare: 'facturata' }; set(patch); setOriginal((o: any) => ({ ...o, ...patch })); autoSalvate.current = true }} />
            </Group>
            <Group title="Factură">
              {editing.factura_numar ? (
                <div className="rz-invoice">
                  <FileText size={16} style={{ color: C.green, flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: C.text }}>{editing.factura_serie} {editing.factura_numar}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>AB Textile · emisă în Oblio, trimisă în SPV</div>
                  </div>
                  {editing.factura_link && (
                    <a href={editing.factura_link} target="_blank" rel="noopener noreferrer" className="rz-btn" style={{ marginLeft: 'auto' }}>
                      PDF <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              ) : null}
              {/* Stornare factura emisa */}
              {editing.factura_numar && editing.id && (storno.etapa === 'confirm' ? (
                <div data-storno-confirm style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, border: `1px solid ${C.red}66`, background: 'rgba(239,68,68,0.06)', fontSize: 12.5, lineHeight: 1.5, color: C.text2 }}>
                  Stornezi factura <b style={{ color: C.text }}>{editing.factura_serie} {editing.factura_numar}</b>? Se emite în Oblio o factură <b>RH cu minus</b> (storno total, același client), cu data de azi.
                  <div style={{ fontSize: 11, color: C.amber, marginTop: 4 }}>Se trimite automat în SPV — nu se poate retrage din aplicație. Rezervarea revine la „Nefacturat” și poți emite o factură nouă.</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button type="button" className="rz-btn" onClick={() => setStorno({ etapa: 'idle' })}>Renunță</button>
                    <button type="button" data-storno-da className="rz-btn" style={{ background: C.red, borderColor: C.red, color: '#fff', fontWeight: 700 }} onClick={stornezaFactura}>Da, stornează factura</button>
                  </div>
                </div>
              ) : (
                <button type="button" data-storno className="rz-btn" disabled={storno.etapa === 'trimit'} onClick={() => setStorno({ etapa: 'confirm' })}
                  style={{ width: '100%', justifyContent: 'center', marginTop: 8, color: C.red, borderColor: `${C.red}55` }}>
                  {storno.etapa === 'trimit' ? <><Loader2 size={14} className="rz-spin" /> Se stornează…</> : '↩ Stornează factura'}
                </button>
              ))}
              {storno.eroare && <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> {storno.eroare}</div>}
              {storno.info && <div className="rz-msg" data-storno-info>{storno.info}{storno.link && <> · <a href={storno.link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>PDF storno</a></>}</div>}
              {stornari.length > 0 && (
                <div data-istoric-stornari style={{ fontSize: 11.5, color: C.muted, margin: '8px 0', lineHeight: 1.6 }}>
                  {stornari.map((x: any, i: number) => (
                    <div key={i}>↩ {x.original?.link ? <a href={x.original.link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>{x.original?.serie} {x.original?.numar}</a> : `${x.original?.serie} ${x.original?.numar}`} stornată prin {x.storno?.link ? <a href={x.storno.link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>{x.storno?.serie} {x.storno?.numar}</a> : `${x.storno?.serie} ${x.storno?.numar}`}{x.storno?.data ? ` · ${zz(x.storno.data)}` : ''}</div>
                  ))}
                </div>
              )}
              {!editing.factura_numar && (<>
                {fisaRez?.completata_la && fisaRez.date && !fisaRez.date.pj && !clientFact.pj && !clientFact.umbrela && (() => {
                  const fc = clientDinFisa(fisaRez.date, loc => JUDETE.filter(j => localitatiJudet(j).some(l => l.localeCompare(loc, 'ro', { sensitivity: 'base' }) === 0)))
                  const la = (x: string) => x.trim().toLowerCase()
                  const egal = la(clientFact.localitate) === la(fc.localitate) && la(clientFact.tara) === la(fc.tara) && la(clientFact.adresa) === la(fc.adresa)
                  return (
                    <div data-fisa-factura style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, border: `1px solid ${C.green}55`, background: 'rgba(34,197,94,0.06)', fontSize: 12.5, lineHeight: 1.5, color: C.text2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <b style={{ color: C.text }}>📋 Din fișa de cazare</b><span style={{ fontSize: 11, color: C.muted }}>completată {candIst(fisaRez.completata_la)}</span>
                      </div>
                      <div data-fisa-factura-adresa style={{ marginTop: 4 }}>{[fc.localitate, fc.judet, fc.tara].filter(Boolean).join(', ')}{fc.adresa ? ` · ${fc.adresa}` : ''}</div>
                      <div data-fisa-factura-suma>De facturat: <b style={{ color: C.text }}>{fmt(deFacturat)} {editing.canal === 'airbnb' ? 'RON' : moneda}</b>{editing.canal === 'airbnb' && editing.cod_rezervare_platforma ? <> · rezervare <b className="rz-mono">{editing.cod_rezervare_platforma}</b></> : null}</div>
                      <div style={{ marginTop: 6, fontSize: 11.5 }}>
                        {egal
                          ? <span data-fisa-factura-ok style={{ color: C.green }}>✓ {dinFisa ? 'Preluat automat mai jos' : 'Datele de facturare sunt cele din fișă'} — verifică și emite factura.</span>
                          : <span data-fisa-factura-diferit style={{ color: C.amber }}>Datele de facturare de mai jos diferă de fișă. <button type="button" data-fisa-preia className="rz-sug" style={{ marginLeft: 4 }}
                              onClick={() => { setFirmaStare({}); setClient({ ...fc, pj: false, cui: '', firma: '', regCom: '', platitorTva: false }); setAltaTara(!TARI.some(t => t.localeCompare(fc.tara, 'ro', { sensitivity: 'base' }) === 0)); setDinFisa(true) }}>Preia din fișă</button></span>}
                      </div>
                    </div>
                  )
                })()}
                {editing.canal === 'airbnb' && (
                  <div data-client-factura style={{ marginBottom: 10 }}>
                    <div data-ultima-factura style={{ fontSize: 12, marginBottom: 10, padding: '8px 10px', borderRadius: 8, border: `1px solid ${ultimaFact.stare === 'eroare' ? C.amber : C.line}`, color: ultimaFact.stare === 'eroare' ? C.amber : C.muted, lineHeight: 1.45 }}>
                      {ultimaFact.stare === 'incarc' ? 'Se verifică ultima factură din seria RH…'
                        : ultimaFact.stare === 'eroare' ? <>Ultima factură RH nu s-a putut citi acum ({ultimaFact.eroare}). Se reîncearcă automat; poți emite oricum — data e verificată la emitere. <button type="button" className="rz-sug" onClick={() => setUltimaCerere(x => x + 1)} style={{ marginLeft: 4 }}>Reîncearcă</button></>
                        : ultimaFact.data ? <>Ultima factură RH: <b style={{ color: C.text }}>{ultimaFact.numar}</b> din <b style={{ color: C.text }}>{zz(ultimaFact.data)}</b> · nu se poate factura cu o dată mai veche</>
                        : 'Nicio factură emisă încă în seria RH'}
                    </div>
                    <label className="rz-check" data-pj style={{ marginBottom: 10 }}>
                      <input type="checkbox" checked={!!clientFact.pj} onChange={e => { const pj = e.target.checked; setFirmaStare({}); setClient(pj ? { pj, tara: 'Romania' } : { pj }); if (pj) setAltaTara(false) }} />
                      Client persoană juridică (factură pe firmă)
                    </label>
                    {clientFact.pj && (
                      <div data-firma style={{ marginBottom: 12, padding: 10, borderRadius: 10, border: `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                          <div style={{ flex: 1 }}><Label>CUI firmă</Label><input data-cui value={clientFact.cui || ''} placeholder="ex. RO24837298" onChange={e => setClient({ cui: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void cautaFirma() } }} /></div>
                          <button type="button" className="rz-btn" onClick={() => void cautaFirma()} disabled={firmaStare.incarc || !String(clientFact.cui || '').trim()} style={{ padding: '10px 14px' }}>
                            {firmaStare.incarc ? <><Loader2 size={13} className="rz-spin" /> Caut…</> : 'Caută la ANAF'}
                          </button>
                        </div>
                        <div><Label>Denumire firmă</Label><input data-denumire-firma value={clientFact.firma || ''} placeholder="se completează din ANAF" onChange={e => setClient({ firma: e.target.value })} /></div>
                        <div className="rz-grid rz-2">
                          <div><Label>Nr. Reg. Com.</Label><input value={clientFact.regCom || ''} onChange={e => setClient({ regCom: e.target.value })} /></div>
                          <div><Label>TVA</Label><select value={clientFact.platitorTva ? 'da' : 'nu'} onChange={e => setClient({ platitorTva: e.target.value === 'da' })}><option value="nu">neplătitoare de TVA</option><option value="da">plătitoare de TVA (RO)</option></select></div>
                        </div>
                        {firmaStare.eroare && <div style={{ fontSize: 11.5, color: C.red }}>{firmaStare.eroare}</div>}
                        {firmaStare.avert && <div style={{ fontSize: 11.5, color: C.amber }}>{firmaStare.avert}</div>}
                        <div style={{ fontSize: 11, color: C.faint }}>Adresa sediului se completează mai jos (județ, localitate, adresă). Sub denumire, pe factură, rămân oaspetele și codul rezervării.</div>
                      </div>
                    )}
                    <div className="rz-grid rz-2">
                      <div><Label>Țara clientului</Label>
                        <select data-tara value={altaTara ? '__alta__' : (TARI.find(t => t.localeCompare(clientFact.tara.trim(), 'ro', { sensitivity: 'base' }) === 0) || '__alta__')}
                          onChange={e => { const v = e.target.value
                            if (v === '__alta__') { setAltaTara(true); setClient({ tara: '', judet: '', localitate: '' }); return }
                            setAltaTara(false); setClient({ tara: v, ...(v !== clientFact.tara ? { judet: '', localitate: '' } : {}) }) }}>
                          {TARI.map(t => <option key={t} value={t}>{t}</option>)}
                          <option value="__alta__">Altă țară…</option>
                        </select>
                        {altaTara && <input data-tara-alta value={clientFact.tara} placeholder="scrie țara (ex. Noua Zeelandă)" onChange={e => setClient({ tara: e.target.value })} style={{ marginTop: 6 }} />}
                      </div>
                      <div><Label>{eRo ? 'Județ' : 'Regiune / stat'}</Label>
                        {eRo
                          ? <select value={clientFact.judet} onChange={e => { const j = e.target.value; setClient({ judet: j, ...(clientFact.localitate && !localitatiJudet(j).some(l => l.localeCompare(clientFact.localitate.trim(), 'ro', { sensitivity: 'base' }) === 0) && localitatiJudet(clientFact.judet).some(l => l.localeCompare(clientFact.localitate.trim(), 'ro', { sensitivity: 'base' }) === 0) ? { localitate: '' } : {}) }) }}><option value="">— alege —</option>{JUDETE.map(j => <option key={j} value={j}>{j}</option>)}</select>
                          : <input value={clientFact.judet} placeholder="opțional" onChange={e => setClient({ judet: e.target.value })} />}
                      </div>
                      <div style={{ gridColumn: '1 / -1' }}><Label>{eRo ? 'Localitate' : 'Oraș'}</Label><input list="rz-localitati" value={clientFact.localitate} placeholder={eRo ? (clientFact.judet === 'Bucuresti' ? 'ex. Sector 3' : 'ex. Pașcani') : 'orașul de domiciliu'} onChange={e => setClient({ localitate: e.target.value })} />
                        <datalist id="rz-localitati">{sugestiiLoc.map(l => <option key={l} value={l} />)}</datalist>
                      </div>
                      {sugestiiLoc.length > 0 && (
                        <div data-sugestii-localitati style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: -6 }}>
                          <span style={{ fontSize: 11, color: C.faint }}>{eRo ? `Localități în ${clientFact.judet}:` : `Orașe în ${clientFact.tara}:`}</span>
                          {sugestiiLoc.map(l => {
                            const ales = clientFact.localitate.trim().localeCompare(l, 'ro', { sensitivity: 'base' }) === 0
                            return <button key={l} type="button" className="rz-sug" aria-pressed={ales} onClick={() => setClient({ localitate: l })}>{l}</button>
                          })}
                        </div>
                      )}
                      <div><Label>Data emiterii</Label><input type="date" value={dataEmitere} min={ultimaFact.data || undefined} max={aziRo()} onChange={e => alegeDataEmitere(e.target.value)} /></div>
                      <div><Label>Adresă (opțional)</Label><input value={clientFact.adresa} placeholder="stradă, număr — dacă o știi" onChange={e => setClient({ adresa: e.target.value })} /></div>
                    </div>
                    <div style={{ fontSize: 11, color: C.faint, marginTop: 6, lineHeight: 1.45 }}>Domiciliul real al oaspetelui (pe Airbnb: profilul oaspetelui → „Locuiește în …”). Apare pe factură și ajunge în SPV.</div>
                  </div>
                )}
              {factura.etapa === 'confirm' ? (
                <div className="rz-confirm">
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.5 }}>
                    Emiți factura <b>RH</b> pe <b>AB Textile</b> pentru <b>{clientFact.pj && clientFact.firma ? `${clientFact.firma} (CUI ${clientFact.cui})` : editing.nume_client}</b> ({[clientFact.localitate, clientFact.judet, eRo ? '' : clientFact.tara].filter(Boolean).join(', ')}), <b>{fmt(deFacturat)} RON</b>, rezervare Airbnb <b className="rz-mono">{editing.cod_rezervare_platforma}</b>, cu data <b>{zz(dataEmitere)}</b>?
                    <div style={{ fontSize: 11, color: C.amber, marginTop: 4 }}>Se trimite automat în SPV — nu se poate retrage din aplicație.</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button type="button" className="rz-btn" onClick={() => setFactura({ etapa: 'idle' })}>Renunță</button>
                    <button type="button" className="rz-btn rz-btn-go" onClick={emiteFactura}>Da, emite factura</button>
                  </div>
                </div>
              ) : (
                <>
                  <button type="button" className="rz-btn rz-btn-go" style={{ width: '100%', justifyContent: 'center', padding: '10px 12px' }}
                    disabled={!!motivFaraFactura || factura.etapa === 'trimit'} onClick={() => setFactura({ etapa: 'confirm' })}>
                    {factura.etapa === 'trimit' ? <><Loader2 size={14} className="rz-spin" /> Se emite…</> : <><FileText size={14} /> Emite factură (Oblio · RH)</>}
                  </button>
                  {motivFaraFactura && <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>{motivFaraFactura}</div>}
                </>
              )}
              </>)}
              {factura.eroare && <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> {factura.eroare}</div>}
              {factura.info && <div className="rz-msg">{factura.info}</div>}
            </Group>
            </section>

            <section data-tab="whatsapp" hidden={tab !== 'whatsapp'}>
              <Group title="WhatsApp" first>
                <WhatsappRezervare rezervare={editing} activ={tab === 'whatsapp'} onMergiLaTelefon={() => { setTab('rezervare'); setTimeout(() => (document.querySelector('[data-telefon-client]') as HTMLInputElement | null)?.focus(), 50) }} />
              </Group>
            </section>

            <section data-tab="istoric" hidden={tab !== 'istoric'} data-istoric>
              {/* Update 377: linkul de check-in (fișa de cazare + datele de acces) - stadiul, prima / ultima deschidere */}
              {editing.id && fisaRez && <Group title="Linkul de check-in" first>
                <div data-fisa-link data-stadiu={stLink.cod} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
                  <b data-fisa-link-stadiu style={{ color: { rau: '#FCA5A5', atentie: '#FCD34D', bun: '#4ADE80', neutru: C.muted }[stLink.ton] }}>🔗 {stLink.text}</b>
                  {vizLink && vizLink.nr > 0 && <div data-fisa-link-ore style={{ color: C.muted, lineHeight: 1.6 }}>
                    Prima deschidere: <b style={{ color: C.text }}>{candIst(vizLink.prima_la)}</b> · ultima: <b style={{ color: C.text }}>{candIst(vizLink.ultima_la)}</b> · {vizLink.nr} {vizLink.nr === 1 ? 'deschidere' : 'deschideri'}
                    {vizLink.acces_prima_la && <><br />Datele de acces văzute: <b style={{ color: C.text }}>{candIst(vizLink.acces_prima_la)}</b>{vizLink.acces_ultima_la && vizLink.acces_ultima_la !== vizLink.acces_prima_la ? <> · ultima dată <b style={{ color: C.text }}>{candIst(vizLink.acces_ultima_la)}</b></> : null}</>}
                    {vizLink.wifi_prima_la && <><br /><span data-fisa-link-wifi>📶 Wi-Fi copiat: <b style={{ color: '#4ADE80' }}>{candIst(vizLink.wifi_prima_la)}</b>{vizLink.wifi_ultima_la && vizLink.wifi_ultima_la !== vizLink.wifi_prima_la ? <> · ultima dată <b style={{ color: C.text }}>{candIst(vizLink.wifi_ultima_la)}</b></> : null} — de obicei îl copiază când a ajuns în apartament</span></>}
                    {(() => { const nd = vizLink.evenimente.filter(e => !eCopiere(e.tip)).length; return vizLink.nr > nd ? <><br />În istoric: ultimele {nd} deschideri.</> : null })()}
                  </div>}
                  {fisaRez.vizite_lipsa && <div className="rz-note">Istoricul linkului pornește după migrarea SQL (tabelul fisa_link_vizite).</div>}
                </div>
              </Group>}
              <Group title="Istoric modificări" first={!(editing.id && fisaRez)}>
                {!editing.id ? <div className="rz-note">Istoricul începe după ce salvezi rezervarea.</div>
                  : ist.stare === 'lipsa' ? <div className="rz-note" data-istoric-inactiv>Istoricul nu e pornit încă. Trebuie rulat o singură dată SQL-ul „rezervari_istoric” în Supabase. De atunci încolo apare aici orice modificare: din fereastra rezervării, din calendar, de la Asistent sau din sincronizarea 5starDesk.</div>
                  : ist.stare === 'eroare' ? <div className="rz-msg rz-msg-err"><AlertTriangle size={13} /> Istoricul nu s-a putut citi: {ist.mesaj}</div>
                  : ist.stare === 'incarc' ? <div className="rz-note"><Loader2 size={12} className="rz-spin" /> Se încarcă…</div>
                  : <>
                    {arePending() && <div className="rz-note" style={{ marginBottom: 10 }}>Modificările de acum apar aici imediat după salvarea automată.</div>}
                    {evIst.length > 0 && <ol className="rz-tl">
                      {evIst.map((e, i) => (
                        <li key={e.la + i} data-ist-ev={e.tip}>
                          <div className="rz-tl-h"><b>{candIst(e.la)}</b><span>{sursaText(e.sursa)}</span></div>
                          {e.randuri.map((r, j) => <div key={j} className={`rz-tl-r rz-tl-${r.ton}`}><span aria-hidden>{r.icon}</span><span>{r.text}</span></div>)}
                        </li>
                      ))}
                    </ol>}
                    {!evIst.some(e => e.tip === 'creata') && <div className="rz-note" style={{ marginTop: evIst.length ? 12 : 0 }}>
                      {editing.created_at ? `Rezervare creată pe ${candIst(editing.created_at)}. ` : ''}{evIst.length ? 'Modificările de dinainte de pornirea istoricului nu sunt înregistrate.' : 'Nicio modificare înregistrată de la pornirea istoricului.'}
                    </div>}
                  </>}
              </Group>
            </section>
          </div>

          {/* ── Dreapta: rezumat mereu vizibil (sumele + statusurile) ── */}
          <aside className="rz-aside" data-rezumat>
            <Group title="Rezumat" first>
              <div className="rz-rows">
                <div><span>Total{nopti > 0 && Number(editing.valoare_bruta) > 0 ? ` · ${nopti} × ${fmt(pePerNoapte)}` : ''}</span><b data-rezumat-total>{fmt(Number(editing.valoare_bruta) || 0)} {moneda}</b></div>
                {Number(editing.taxa_curatenie_incasata) > 0 && <div><span>Taxă curățenie</span><b>{fmt(Number(editing.taxa_curatenie_incasata))} {moneda}</b></div>}
                {Number(editing.avans) > 0 && <div><span>Avans încasat</span><b style={{ color: C.green }}>{fmt(Number(editing.avans))} {moneda}</b></div>}
                {Number(editing.avans) > 0 && <div><span>Rest de plată</span><b style={{ color: (Number(editing.valoare_bruta) || 0) - Number(editing.avans) > 0 ? C.amber : C.green }}>{fmt(Math.max(0, (Number(editing.valoare_bruta) || 0) - Number(editing.avans)))} {moneda}</b></div>}
                {Number(editing.avans_cerut) > Number(editing.avans || 0) && editing.status_plata !== 'achitat' && (() => { const t = editing.avans_termen as string | null, dep = !!t && t < aziRo(); return <div data-rezumat-avans-cerut><span>Avans de primit{t ? <span style={{ color: dep ? C.red : C.muted }}> · {dep ? 'depășit ' : 'până '}{t.slice(8, 10)}.{t.slice(5, 7)}</span> : null}</span><b style={{ color: dep ? C.red : C.amber }}>{fmt(Number(editing.avans_cerut) - (Number(editing.avans) || 0))} {moneda}</b></div> })()}
                {comision > 0 && <div><span>Comision platformă</span><b style={{ color: C.red }}>−{fmt(comision)} {moneda}</b></div>}
                {totalCosturi > 0 && <div><span>Costuri</span><b style={{ color: C.red }}>−{fmt(totalCosturi)} {moneda}</b></div>}
              </div>
              {editing.apartament_id && !cuDecont && (
                <div className="rz-total" data-rezumat-net style={{ marginTop: 10 }}>
                  <span>Rămâne la noi (net)</span>
                  <b>{fmt(venitNet)} {moneda}</b>
                </div>
              )}
              {cuDecont && calcul && (
                <div className="rz-total" data-rezumat-decont style={{ marginTop: 10 }}>
                  <span>De virat proprietarului{editing.platit_proprietar ? ' · ✓ plătit' : ''}</span>
                  <b>{fmt(calcul.suma_proprietar)} {moneda}</b>
                </div>
              )}
              {tab !== 'bani' && <button type="button" className="rz-link" onClick={() => setTab('bani')}>Editează sumele →</button>}
            </Group>
            <Group title="Stare">
              <div className="rz-status">
                <span>Rezervare</span><Segmented value={editing.status_rezervare} options={STATUS_REZERVARE_LABEL} tones={TON_REZ} onChange={v => set({ status_rezervare: v })} />
                <span>Plată</span><Segmented value={editing.status_plata} options={STATUS_PLATA_LABEL} tones={TON_PLATA} onChange={v => set({ status_plata: v })} />
                {cuDecont && <><span>Decont</span><Segmented value={editing.status_decont} options={STATUS_DECONT_LABEL} tones={TON_DECONT} onChange={v => set({ status_decont: v })} /></>}
                <span>Facturare</span><Segmented value={editing.status_facturare || 'nefacturat'} options={STATUS_FACTURARE_LABEL} tones={TON_FACT} onChange={v => set({ status_facturare: v })} />
              </div>
              {/* culoarea in calendar - la Airbnb / Booking acopera jumatate din bara, cealalta ramane culoarea platformei */}
              {<div data-culoare-rez style={{ marginTop: 10 }}>
                <div style={{ fontSize: 12, color: C.muted, marginBottom: 4 }}>Culoare în calendar</div>
                <Segmented value={culoareRez(editing) || ''} options={CULOARE_OPTIUNI} tones={TON_CULOARE} onChange={v => set({ culoare: v || null })} />
                {culoareRez(editing) && <div className="rz-note" style={{ marginTop: 6 }}>{CULORI_REZ[culoareRez(editing)!].sens}</div>}
              </div>}
              {editing.factura_numar
                ? <div className="rz-note" style={{ marginTop: 10 }}>🧾 Factura <b style={{ color: C.text }}>{editing.factura_serie} {editing.factura_numar}</b></div>
                : tab !== 'factura' && editing.canal === 'airbnb' && <button type="button" className="rz-link" onClick={() => setTab('factura')}>Emite factura →</button>}
            </Group>
          </aside>
        </div>

        {/* ── Subsol ── */}
        <footer className="rz-foot">
          {dublataInfo ? <span data-dublata className="rz-auto" style={{ color: C.green }}>{dublataInfo}</span> : editing.id ? (
            <span data-auto-salvare className="rz-auto" style={{ color: auto.stare === 'eroare' ? C.red : auto.stare === 'salvat' ? C.green : C.faint }}>
              {auto.stare === 'salvez' || (auto.stare !== 'eroare' && arePending()) ? <><Loader2 size={12} className="rz-spin" /> Se salvează…</>
                : auto.stare === 'salvat' ? `✓ Salvat automat · ${auto.ora}`
                : auto.stare === 'eroare' ? `Nesalvat: ${auto.mesaj}`
                : 'Modificările se salvează automat'}
            </span>
          ) : <span className="rz-hint">Esc închide · Enter salvează · Enter ×2 emite factura</span>}
          {/* actiunile secundare (trimise proprietarului / clientului, dublare) - acelasi stil discret, grupate */}
          <div className="rz-acts">
          {editing.apartament_id && telProp && (
            telProp.tel
              ? <a href={`https://wa.me/${normalizeWaPhone(telProp.tel!)}?text=${encodeURIComponent(msgPropietar())}`} target="_blank" rel="noreferrer"
                  title={`Trimite proprietarului (${telProp.nume}) confirmarea rezervării pe WhatsApp`}
                  className="rz-btn rz-act">🏠 Proprietar</a>
              : <span className="rz-btn rz-act" title={`${telProp.nume || 'Proprietarul'} nu are telefon salvat — completează-l în Proprietari`} style={{ opacity: 0.45, cursor: 'default' }}>🏠 Proprietar fără telefon</span>
          )}
          {editing.id && (
            <button data-dubleaza type="button" onClick={async () => { if (arePending()) await salveazaAuto(); setDublare(true) }}
              title="Creează o rezervare nouă pentru același client — alegi doar apartamentul și perioada"
              className="rz-btn rz-act">⧉ Dublează</button>
          )}
          {editing.id && (
            <button type="button" className="rz-btn rz-act" onClick={() => setConfirmare(true)} title="Poză / PDF cu confirmarea rezervării, de trimis clientului">✦ Confirmare client</button>
          )}
          {editing.id && (
            <button data-document-btn type="button" className="rz-btn rz-act" onClick={async () => { if (arePending()) await salveazaAuto(); setDocumentConf(true) }}
              title="Document A4 (PDF) de confirmare a rezervării — alegi ce informații apar">📄 Document</button>
          )}
          </div>
          <button type="button" className="rz-btn" onClick={() => void inchide()} style={{ padding: '10px 18px' }}>{editing.id ? 'Închide' : 'Anulează'}</button>
          <button type="button" className="rz-btn rz-btn-primary" onClick={salveazaTot} disabled={saving}>
            {saving ? <><Loader2 size={14} className="rz-spin" /> Se salvează…</> : 'Salvează rezervarea'}
          </button>
        </footer>
      </div>
      {dublare && <DublareRezervare rezervare={editing} apartamente={apartamente} onClose={() => setDublare(false)}
        onCreata={async id => {
          const { data } = await supabase.from('rezervari').select(SELECT_REZERVARE).eq('id', id).single()
          autoSalvate.current = true; onReload?.()
          setDublare(false)
          if (data) { setEditing(data); setDublataInfo('✓ Rezervare nouă creată (dublată) — acum o editezi pe ea'); setTimeout(() => setDublataInfo(null), 7000) }
        }} />}
      {documentConf && <DocumentConfirmare rezervare={editing} apt={apartamente.find(a => a.id === editing.apartament_id) || editing.apartament || null} onClose={() => setDocumentConf(false)} />}
      {confirmare && <ConfirmareClient rezervare={editing} apt={apartamente.find(a => a.id === editing.apartament_id) || editing.apartament || null} onClose={() => setConfirmare(false)} onAvans={editing.id ? (c, t) => set({ avans_cerut: c, avans_termen: t }) : undefined}
        // Update 385: numele / prețul / oaspeții schimbați în confirmare -> formularul rezervării (salvat automat); prețul prin
        // aceeași recalculare a comisionului ca la câmpul „Total” (doar când rezervarea are procent de comision)
        onModifica={editing.id ? p => { const { valoare_bruta, comision_platforma_valoare, tva_comision_platforma, ...rest } = p; void comision_platforma_valoare; void tva_comision_platforma
          if (Object.keys(rest).length) set(rest)
          if (valoare_bruta != null) { if (Number(editing.comision_platforma_procent) > 0) recalcComisionPlatforma(valoare_bruta as number, editing.comision_platforma_procent); else set({ valoare_bruta }) } } : undefined} />}
    </div>
  )
}

const pill = (t: { c: string; bg: string; b: string }): React.CSSProperties => ({ color: t.c, background: t.bg, borderColor: t.b })

export const CSS = `
.rz{position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;padding:20px;
  background:rgba(4,10,20,0.74);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.rz-panel{width:1080px;max-width:100%;height:min(860px,94vh);display:flex;flex-direction:column;overflow:hidden;
  background:#0D1A2B;border:1px solid rgba(159,215,255,0.16);border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.5);animation:fadeIn .18s ease}
.rz-head{display:flex;align-items:flex-start;gap:14px;padding:18px 22px 16px;border-bottom:1px solid ${C.line}}
.rz-x{width:34px;height:34px;flex-shrink:0;display:flex;align-items:center;justify-content:center;border-radius:10px;cursor:pointer;
  background:transparent;border:1px solid ${C.line};color:${C.muted}}
.rz-x:hover{color:${C.text};border-color:rgba(159,215,255,0.3)}
.rz-pill{font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;border:1px solid;white-space:nowrap}
.rz-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.rz-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 330px}
.rz-main{overflow-y:auto;padding:20px 26px 28px}
.rz-main > section{max-width:680px}
.rz-tabs{display:flex;gap:2px;padding:0 18px;border-bottom:1px solid ${C.line};overflow-x:auto;scrollbar-width:none}
.rz-tab{display:inline-flex;align-items:center;gap:7px;padding:11px 14px 10px;border:none;border-bottom:2px solid transparent;margin-bottom:-1px;
  background:transparent;color:${C.muted};font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
.rz-tab:hover{color:${C.text}}
.rz-tab[aria-selected=true]{color:${C.text};border-bottom-color:#4DA3FF}
.rz-tab:focus-visible{outline:2px solid #4DA3FF;outline-offset:-2px}
.rz-tab-dot{width:7px;height:7px;border-radius:50%}
.rz-tab-n{font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(77,163,255,0.16);color:${C.blue}}
.rz-note{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;line-height:1.5;color:${C.muted}}
.rz-link{margin-top:10px;padding:0;border:none;background:none;color:${C.blue};font-family:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.rz-link:hover{text-decoration:underline}
.rz-tl{list-style:none;margin:0;padding:0 0 0 14px;border-left:2px solid ${C.line};display:flex;flex-direction:column;gap:14px}
.rz-tl li{position:relative}
.rz-tl li::before{content:'';position:absolute;left:-20px;top:5px;width:10px;height:10px;border-radius:50%;background:#0D1A2B;border:2px solid rgba(77,163,255,0.6)}
.rz-tl-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;margin-bottom:4px;font-size:12px;color:${C.faint}}
.rz-tl-h b{font-weight:600;color:${C.text2};font-variant-numeric:tabular-nums}
.rz-tl-r{display:flex;gap:8px;font-size:13px;line-height:1.45;color:${C.text};padding:2px 0}
.rz-tl-r > span:first-child{width:16px;flex-shrink:0;text-align:center;color:${C.faint}}
.rz-tl-sus > span:first-child,.rz-tl-bun > span:first-child{color:${C.green}}
.rz-tl-jos > span:first-child{color:${C.amber}}
.rz-tl-rau{color:${C.red}}
.rz-tl-rau > span:first-child{color:${C.red}}
.rz-acts:empty{display:none}
.rz-wa{width:38px;height:38px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;border-radius:9px;background:#25D366;color:#fff;border:1px solid #25D366;text-decoration:none}
.rz-wa:hover{background:#3BE07A}
.rz-acts{display:flex;flex-wrap:wrap;gap:6px;margin-right:auto;padding-left:12px;border-left:1px solid ${C.line}}
.rz .rz-act{padding:8px 11px;font-size:12.5px;font-weight:600;text-decoration:none;color:${C.text2};background:rgba(255,255,255,0.03)}
.rz-aside{overflow-y:auto;padding:20px 22px 24px;background:${C.aside};border-left:1px solid ${C.line}}
.rz-group{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.blue};margin-bottom:12px}
.rz-lbl{font-size:11.5px;font-weight:500;color:${C.muted}}
.rz-grid{display:grid;gap:12px}
.rz-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.rz-dates{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) 128px;align-items:end}
.rz-nights{display:flex;align-items:center;gap:4px;height:38px;padding:0 8px;font-size:12px;font-weight:700;color:${C.blue};
  border-radius:999px;background:rgba(77,163,255,0.1);border:1px solid rgba(77,163,255,0.25)}
.rz input,.rz select,.rz textarea{height:38px;padding:0 12px;font-size:13.5px;border-radius:9px;background:rgba(255,255,255,0.035);
  border:1px solid rgba(159,215,255,0.16);backdrop-filter:none;-webkit-backdrop-filter:none}
.rz textarea{height:auto;padding:10px 12px;line-height:1.5}
.rz input:hover,.rz select:hover,.rz textarea:hover{border-color:rgba(159,215,255,0.28)}
.rz input:focus,.rz select:focus,.rz textarea:focus{border-color:#4DA3FF;background:rgba(77,163,255,0.06)}
.rz input[type=number]::-webkit-inner-spin-button,.rz input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.rz input[type=number]{-moz-appearance:textfield}
.rz .rz-big{height:48px;font-size:22px;font-weight:700;letter-spacing:-.01em}
.rz-calc{display:grid;grid-template-columns:minmax(0,0.9fr) auto minmax(0,1.3fr);align-items:center;gap:8px}
.rz-calc .rz-big{height:48px}
.rz-calc > div:first-child input{height:48px;font-size:16px;font-weight:600}
.rz-eq{font-size:18px;color:${C.faint}}
.rz .rz-mini{width:auto;height:26px;padding:0 8px;font-size:11.5px}
.rz-step{display:flex;height:38px;border:1px solid rgba(159,215,255,0.16);border-radius:9px;overflow:hidden;background:rgba(255,255,255,0.035)}
.rz-step button{width:34px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:transparent;border:none;color:${C.blue};cursor:pointer}
.rz-step button:hover{background:rgba(77,163,255,0.1)}
.rz .rz-step input{border:none;border-radius:0;height:100%;text-align:center;padding:0;background:transparent}
.rz-fold{width:100%;display:flex;align-items:center;gap:8px;padding:10px 12px;background:transparent;border:none;cursor:pointer;
  font-family:inherit;font-size:12.5px;color:${C.text2}}
.rz-seg{display:flex;flex-wrap:wrap;gap:2px;padding:3px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid ${C.line}}
.rz-seg button{flex:1;min-width:max-content;padding:6px 9px;border:none;border-radius:7px;background:transparent;color:${C.muted};
  font-family:inherit;font-size:12px;font-weight:500;cursor:pointer;transition:all .12s}
.rz-seg button:hover{color:${C.text}}
.rz-status{display:grid;grid-template-columns:1fr;gap:4px;align-items:center}
.rz-status > span:not(:first-child){margin-top:6px}
.rz-status > span{font-size:12px;color:${C.muted}}
.rz-rows{display:flex;flex-direction:column;gap:6px;font-size:13px}
.rz-rows > div{display:flex;justify-content:space-between;gap:10px;color:${C.text2}}
.rz-rows b{font-weight:600;color:${C.text};font-variant-numeric:tabular-nums}
.rz-total{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;padding:11px 13px;border-radius:10px;
  background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.25);font-size:13px;color:${C.text}}
.rz-total b{font-size:17px;font-weight:800;color:${C.green};font-variant-numeric:tabular-nums}
.rz-aside .rz-total{flex-direction:column;align-items:flex-start;gap:2px}
.rz-aside .rz-total b{font-size:20px;white-space:nowrap}
.rz-check{display:flex !important;align-items:center;gap:8px;margin:10px 0 0 !important;font-size:13px !important;color:${C.text2} !important;cursor:pointer}
.rz .rz-check input{width:16px;height:16px;padding:0;accent-color:#22C55E}
.rz-invoice{display:flex;align-items:center;gap:10px;padding:11px 13px;border-radius:10px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.25);font-size:13px}
.rz-confirm{padding:12px 13px;border-radius:10px;background:rgba(245,158,11,0.07);border:1px solid rgba(245,158,11,0.3)}
.rz-sug{padding:3px 9px;border-radius:999px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.03);color:rgba(214,228,244,0.75);font-family:inherit;font-size:12px;font-weight:600;cursor:pointer}
.rz-sug:hover{background:rgba(77,163,255,0.1);border-color:rgba(77,163,255,0.4);color:#CFE4FF}
.rz-sug[aria-pressed=true]{background:rgba(77,163,255,0.18);border-color:#4DA3FF;color:#CFE4FF}
.rz-canale{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.rz-canal{display:flex;align-items:center;gap:8px;min-width:0;padding:5px 9px;border-radius:10px;border:1px solid rgba(255,255,255,0.09);background:rgba(255,255,255,0.025);color:rgba(214,228,244,0.62);font-family:inherit;font-size:13px;font-weight:650;cursor:pointer;text-align:left;transition:background .15s,border-color .15s,color .15s,transform .1s}
.rz-canal span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rz-canal:hover{background:rgba(255,255,255,0.05);color:rgba(232,240,250,0.9)}
.rz-canal:active{transform:scale(.98)}
.rz-canal:focus-visible{outline:2px solid #4DA3FF;outline-offset:2px}
.rz-btn{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;border-radius:9px;font-family:inherit;font-size:13px;font-weight:600;
  cursor:pointer;text-decoration:none;color:${C.text2};background:rgba(255,255,255,0.04);border:1px solid rgba(159,215,255,0.2)}
.rz-btn:hover:not(:disabled){color:${C.text};border-color:rgba(159,215,255,0.35)}
.rz-btn:disabled{opacity:.45;cursor:not-allowed}
.rz-btn-go{color:#0B1A10;background:#4ADE80;border-color:#4ADE80}
.rz-btn-go:hover:not(:disabled){color:#0B1A10;background:#6EE7A0}
.rz-btn-primary{flex:0 0 auto;min-width:220px;justify-content:center;padding:10px 22px;color:#fff;background:#2F7BEA;border-color:#2F7BEA}
.rz-btn-primary:hover:not(:disabled){color:#fff;background:#3B88F5}
.rz-msg{display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:${C.green}}
.rz-msg-err{color:${C.red}}
.rz-spin{animation:spin 1s linear infinite}
.rz-foot{display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:12px 22px;border-top:1px solid ${C.line};background:rgba(6,14,26,0.7)}
.rz-auto{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;min-width:0}
.rz-hint{margin-right:auto;font-size:11px;color:${C.faint}}
.rz-seg button{padding:6px 6px}
@media (max-width:900px){
  .rz{padding:0;align-items:flex-end}
  .rz-panel{height:96dvh;border-radius:18px 18px 0 0}
  .rz-body{display:block;overflow-y:auto}
  .rz-main,.rz-aside{overflow:visible;padding:16px}
  .rz-aside{border-left:none;border-top:1px solid ${C.line}}
  .rz-head{padding:14px 16px}
  .rz-foot{padding:10px 16px;flex-wrap:wrap}
  .rz-acts{order:-1;width:100%;margin:0;padding:0;border:none}
  .rz-auto{width:100%}
  .rz-tabs{padding:0 8px}
  .rz .rz-mini{width:auto !important;font-size:13px !important}
  .rz-tab{padding:10px 11px 9px}
  .rz-hint{display:none}
  .rz-btn-primary{flex:1;min-width:0}
}
@media (max-width:520px){
  .rz-2{grid-template-columns:1fr}
  .rz-canale{grid-template-columns:repeat(2,minmax(0,1fr))}
  .rz-dates{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .rz-nights{display:none}
  .rz-status{grid-template-columns:1fr}
}
`

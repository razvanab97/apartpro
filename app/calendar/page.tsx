'use client'
import { useFirmeUmbrela } from '@/lib/firmeUmbrela'
import { urmatorulNrAbh } from '@/lib/nrRezervare'
import { imparteTotal, verificaSegmente, notaCombinata, combinataDin, segmenteDinMutari, noptiSeg } from '@/lib/rezervareCombinata'
import { textOre } from '@/lib/oreRezervare'
import { useEffect, useState, useRef } from 'react'
import { CHEIE_BLOCARI, parseBlocari, blocataIn, type Blocare } from '@/lib/blocariProprietar'
import { pregatesteCaptura, citesteRezervare, MAX_CAPTURI, type Captura } from '@/lib/capturiScan'
import { supabase, areDecontProprietar } from '@/lib/supabase'
import { waLink, msgConfirmareRezervare } from '@/lib/mesajeWhatsapp'
import { PageHeader } from '@/components/Layout'
import { ChevronLeft, ChevronRight, MessageCircle, X, Plus, Check, Loader, Pencil } from 'lucide-react'
import RezervareEditor from '@/components/RezervareEditor'
import ConfirmareClient from '@/components/ConfirmareClient'
import OfertaLink, { type OfertaInitiala } from '@/components/OfertaLink'
import NealocatePanel from '@/components/NealocatePanel'
import FaraApartamentPanel from '@/components/FaraApartamentPanel'
import Unire5sdInfo from '@/components/Unire5sd'
import { RangeCalendar } from '@/components/PriceCalc'
import { preiaCerere, EVENIMENT as EV_REZ_CALC } from '@/lib/rezervareDinCalculator'
import AvertismentNealocate from '@/components/AvertismentNealocate'
import { ConnectionError } from '@/components/ui'
import { inLei, laLei, eValuta, MONEDE_REZ } from '@/lib/moneda'
import { CULORI_REZ, culoareRez, culoareAfisata, ePrivata, type CuloareRez } from '@/lib/culoareRezervare'
const aziCal = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
import { usePreturiCalendar, CelulaPret, PanouPret } from '@/components/CalendarPreturi'
import { CHEIE_MENTENANTA, parseMentenanta, active as mentActive, inMentenanta, eTemporara, ramas, DURATE_TEMPORARE, type Mentenanta } from '@/lib/mentenanta'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyR = any

type Rez = {
  id: string; nume_client: string; telefon_client?: string
  data_checkin: string; data_checkout: string
  canal: string; status_rezervare: string; nr_nopti?: number; nr_persoane?: number
  suma_incasata?: number; moneda?: string; observatii?: string
  suma_proprietar?: number; platit_proprietar?: boolean; suma_platita_proprietar?: number
  culoare?: string | null
  apartament?: any
}
type Apt = { id: string; nume: string; nota: string | null }
// Rezervare de grup (cerut direct: „să putem face și rezervare de grup pe mai multe apartamente” + „pe firmă: setăm prețul
// și apartamentele, apoi pe fiecare apartament un oaspete cu nr. de telefon, să-i trimitem datele de acces”): câte o
// rezervare pe apartament, aceleași date, pe numele / telefonul oaspetelui (mesajele de acces și fișa ajung la el); firma și
// celelalte apartamente în observații („👥 Grup GR-ABH-123 · Firmă: X SRL: GS08 + N32”)
type GrupLinie = { aptId: string; pret: string; persoane: string; oaspete?: string; telefon?: string }
const grupDin = (obs?: string | null) => { const m = /👥 Grup (GR-[\w-]+)(?: · Firmă: ([^:|]+))?(?::\s*([^|]+))?/.exec(obs || ''); return m ? { cod: m[1], firma: (m[2] || '').trim(), apts: (m[3] || '').trim() } : null }

const CANAL_STYLE: Record<string,{bg:string}> = {
  airbnb:   { bg:'#E8484C' },
  booking:  { bg:'#0055A5' },
  direct:   { bg:'#0F9660' },
  whatsapp: { bg:'#25D366' },
  telefon:  { bg:'#0F9660' },
  site:     { bg:'#5855D6' },
  intern:   { bg:'#7C3AED' },
}
const cs = (canal:string) => CANAL_STYLE[canal?.toLowerCase()] || CANAL_STYLE.direct
// culoarea barei: cea pusa de mana (rosu = mutata, galben = are de platit), altfel a canalului. La Airbnb / Booking culoarea
// acopera doar jumatatea din dreapta (cerut direct: „să știm că e de la Booking sau Airbnb în continuare”); bg = culoarea
// plina (legende, chenare), fill = fundalul barei
function csR(r?: Rez | null): { bg:string; fill:string; text:string; sub:string; icon:string; umbra?:string } {
  // + galbenul automat „de plată” (mai verde cu cât s-a plătit mai mult din avans) - lib/culoareRezervare culoareAfisata
  const c = culoareAfisata(r as any, aziCal()), canalBg = cs(r?.canal||'direct').bg
  if (!c) return { bg: canalBg, fill: canalBg, text:'#fff', sub:'rgba(255,255,255,0.6)', icon:'' }
  if (ePrivata(r?.canal)) return { bg: c.bg, text: c.text, sub: c.sub, icon: c.icon, fill: c.bg }
  return { bg: canalBg, fill: `linear-gradient(90deg, ${canalBg} 0 50%, ${c.bg} 50% 100%)`, text:'#fff', sub:'rgba(255,255,255,0.85)', icon: c.icon, umbra:'0 1px 2px rgba(0,0,0,0.75)' }
}

const MONTHS = ['Ianuarie','Februarie','Martie','Aprilie','Mai','Iunie','Iulie','August','Septembrie','Octombrie','Noiembrie','Decembrie']
const DAYS_RO = ['Luni','Marți','Miercuri','Joi','Vineri','Sâmbătă','Duminică']

function daysInMonth(y:number,m:number){ return new Date(y,m+1,0).getDate() }
// Normalizeaza ca Date: ziua 32 din octombrie = 1 noiembrie - calendarul arata si primele zile din luna urmatoare
function isoDate(y:number,m:number,d:number){ const t=new Date(y,m,d); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}` }
// Cate zile din luna urmatoare se mai vad la dreapta (cerut direct: "inca 10 zile din luna urmatoare")
const ZILE_EXTRA = 10
function getDow(y:number,m:number,d:number){ return (new Date(y,m,d).getDay()+6)%7 }
function nightsBetween(a:string,b:string){ return Math.round((new Date(b).getTime()-new Date(a).getTime())/(1000*60*60*24)) }

const PLATFORME_CU_COMISION = ['airbnb','booking']
const COMISION_PLATFORMA = 0.15

function esteplatforma(canal: string) { return PLATFORME_CU_COMISION.includes(canal?.toLowerCase()) }
function netAprox(suma: number, canal: string) { return esteplatforma(canal) ? Math.round(suma * (1 - COMISION_PLATFORMA)) : suma }

function proRataMonth(r: Rez, y: number, m: number): number {
  const brut = Number(inLei(r).suma_incasata || 0)   // rezervarile in valuta -> lei (curs BNR din ziua check-in-ului)
  const totalN = r.nr_nopti || Math.round((new Date(r.data_checkout).getTime() - new Date(r.data_checkin).getTime()) / 86400000)
  if (!totalN || totalN <= 0) return brut
  const fd = isoDate(y, m, 1)
  const fn = m === 11 ? isoDate(y+1, 0, 1) : isoDate(y, m+1, 1)
  const ovS = r.data_checkin > fd ? r.data_checkin : fd
  const ovE = r.data_checkout < fn ? r.data_checkout : fn
  const ovD = Math.max(0, Math.round((new Date(ovE).getTime() - new Date(ovS).getTime()) / 86400000))
  if (ovD >= totalN) return brut
  return Math.round(brut / totalN * ovD * 100) / 100
}

export default function CalendarPage() {
  const [rezAll, setRezAll]     = useState<Rez[]>([])
  // rezervările „pe firmă, cu alt oaspete principal”: { id: firma } - firma se vede lângă numele oaspetelui (cerut direct)
  const firme = useFirmeUmbrela(rezAll)
  // zilele blocate de proprietari din calendarul lor (/p/<token>) - vezi lib/blocariProprietar.ts
  const [blocari, setBlocari]   = useState<Blocare[]>([])
  // mentenanta (blocare din calendar pana la „Mentenanță rezolvată”, cu informatii)
  const [mentenante, setMentenante] = useState<Mentenanta[]>([])
  const [mentForm, setMentForm] = useState<{aptId:string;de_la:string;pana_la:string;nota:string;tip:'mentenanta'|'temporar';ore:number;client:string;telefon:string}|null>(null)
  // blocare temporara: ceasul calendarului (expirarea se vede singura) + blocarea din care se face rezervarea
  const [acum, setAcum] = useState(()=>Date.now())
  useEffect(()=>{ const t=setInterval(()=>setAcum(Date.now()),30000); return ()=>clearInterval(t) },[])
  const [holdConvertit, setHoldConvertit] = useState<string|null>(null)
  const [mentSel, setMentSel] = useState<{id:string;x:number;y:number}|null>(null)
  const [mentNota, setMentNota] = useState('')
  const [mentStergere, setMentStergere] = useState(false)
  const [mentSalvez, setMentSalvez] = useState(false)
  const [mentEroare, setMentEroare] = useState<string|null>(null)
  const [apts, setApts]         = useState<Apt[]>([])
  // rezervare prin link (components/OfertaLink.tsx): null = inchis, {} = doar lista / oferta goala
  const [oferta, setOferta] = useState<OfertaInitiala|'lista'|null>(null)
  const [loading, setLoading]   = useState(true)
  // pornit de la 1: la fiecare deschidere a calendarului (si pe telefon) grila sare direct la ziua de azi (cerut direct)
  const [cereScrollAzi, setCereScrollAzi] = useState(1)
  const scrollFacut = useRef(false)
  // „Alege data” (cerut direct: „să putem selecta o dată din oricare lună și să vedem cum stăm în perioada aceea; calendarul
  // interactiv, ca cel din calculator”): o zi -> sare acolo; si a doua zi -> perioada marcata + rezumat (libere / ocupare)
  const [scrollTinta, setScrollTinta] = useState<string|null>(null)
  const [perioada, setPerioada] = useState<{start:string;end:string}|null>(null)
  const [pickerData, setPickerData] = useState(false)
  const [rezumatPer, setRezumatPer] = useState<{nopti:number;libere:string[];ocupare:number;total:number}|null>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const [loadError, setLoadError] = useState(false)
  const [year, setYear]         = useState(new Date().getFullYear())
  const [month, setMonth]       = useState(new Date().getMonth())
  const [selApt, setSelApt]     = useState('')
  const [viewMode, setViewMode] = useState<'rez'|'sume'|'pret'>('rez')
  // modul „Prețuri” (Update 328): panoul de modificare + reîncărcarea după salvare
  // Update 340 (cerut direct: „să putem selecta prețurile și pe mai multe apartamente într-o zi și să scadă la toate”):
  // panoul de preț lucrează pe o listă de apartamente; multi = apăsarea pe alte celule adaugă / scoate apartamentul
  const [panouPret, setPanouPret] = useState<{aptIds:string[];de:string;pana:string;multi?:boolean}|null>(null)
  const [versPret, setVersPret] = useState(0)
  const tragPret = useRef<{aptId:string;de:string;ai:number}|null>(null)
  // la ridicarea mouse-ului: gata tragerea, panoul de preț (ascuns cât tragi, ca să nu acopere rândurile de jos) reapare
  useEffect(()=>{ const f=()=>{ if(tragPret.current){ tragPret.current=null; setTragAtingere(false) } }; window.addEventListener('mouseup',f); return ()=>window.removeEventListener('mouseup',f) },[])
  const [tooltip, setTooltip]   = useState<{rez:Rez;x:number;y:number}|null>(null)
  const [culoareSalvez, setCuloareSalvez] = useState(false)
  const [latEcran, setLatEcran] = useState(0)
  useEffect(()=>{ const f=()=>setLatEcran(window.innerWidth); f(); window.addEventListener('resize',f); return ()=>window.removeEventListener('resize',f) },[])
  // pop-up mic la trecerea mouse-ului peste rezervare (cerut direct: nume, prenume, telefon si locatie)
  const [hover, setHover] = useState<{rez:Rez;x:number;y:number}|null>(null)
  // telefon: o apasare = doar fisa scurta (previz), apasare dubla = rezervarea; apasare langa = dispare
  const [previz, setPreviz] = useState<{rez:Rez;x:number;y:number}|null>(null)
  const ultimaAtingere = useRef<{id:string;t:number}|null>(null)
  const [culoareEroare, setCuloareEroare] = useState<string|null>(null)
  useEffect(()=>{ setCuloareEroare(null) },[tooltip?.rez.id])
  // asistentul stie ce rezervare ai deschis in calendar
  useEffect(()=>{ if(tooltip?.rez?.id) window.dispatchEvent(new CustomEvent('agent:context',{detail:{rezervare_id:tooltip.rez.id,rezervare_nume:`${tooltip.rez.nume_client||''} · ${tooltip.rez.data_checkin} → ${tooltip.rez.data_checkout}`}})) },[tooltip?.rez?.id])
  const [calcSel, setCalcSel]   = useState<Map<string,Rez>>(new Map())
  const [selectedDay, setSelectedDay] = useState<number|null>(null)

  // selectie zile pentru rezervare noua
  const [dragStart, setDragStart] = useState<{aptId:string;day:number}|null>(null)
  const [dragEnd,   setDragEnd]   = useState<number|null>(null)
  const [isDragging, setIsDragging] = useState(false)

  // panel lateral
  const [panel, setPanel] = useState<'info'|'new'|'mentenanta'|null>(null)
  const [panelDay, setPanelDay] = useState<number|null>(null)
  const [newRez, setNewRez] = useState({ aptId:'', nume:'', telefon:'', pret:'', moneda:'RON', checkin:'', checkout:'', cnp:'', notite:'', persoane:'' })
  const [, setCursGata] = useState(0)
  // Cauta client existent (dupa nume/telefon) in istoricul rezervarilor, cerut direct — ca sa nu
  // se retasteze de la zero un client care a mai stat la noi
  const [clientQuery, setClientQuery] = useState('')
  const [clientResults, setClientResults] = useState<{nume:string;telefon:string}[]>([])
  const [searchingClient, setSearchingClient] = useState(false)
  const [showClientDropdown, setShowClientDropdown] = useState(false)
  useEffect(() => {
    const q = clientQuery.trim()
    if (q.length < 2) { setClientResults([]); return }
    let cancelled = false
    setSearchingClient(true)
    const t = setTimeout(() => {
      Promise.resolve(supabase.from('rezervari')
        .select('nume_client,telefon_client')
        .or(`nume_client.ilike.%${q}%,telefon_client.ilike.%${q}%`)
        .not('nume_client', 'is', null)
        .order('data_checkin', { ascending: false })
        .limit(60))
        .then(({ data }) => {
          if (cancelled) return
          const seen = new Set<string>()
          const uniq: { nume:string; telefon:string }[] = []
          for (const r of (data || [])) {
            const key = (r.nume_client || '').trim().toLowerCase()
            if (!key || seen.has(key)) continue
            seen.add(key)
            uniq.push({ nume: r.nume_client, telefon: r.telefon_client || '' })
            if (uniq.length >= 8) break
          }
          setClientResults(uniq)
          setSearchingClient(false)
        })
        .catch(() => { if (!cancelled) setSearchingClient(false) })
    }, 300)
    return () => { cancelled = true; clearTimeout(t) }
  }, [clientQuery])
  function pickClient(c: { nume:string; telefon:string }) {
    setNewRez(prev => ({ ...prev, nume: c.nume, telefon: c.telefon || prev.telefon }))
    setClientQuery(''); setClientResults([]); setShowClientDropdown(false)
  }
  // mai multe capturi ale aceleiasi rezervari, citite impreuna (vezi lib/capturiScan.ts)
  const [rezCapturi, setRezCapturi] = useState<Captura[]>([])
  const [scanningRez, setScanningRez] = useState(false)
  const [rezScanError, setRezScanError] = useState<string|null>(null)
  const [rezScanApt, setRezScanApt] = useState<string|null>(null)
  const rezScanRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [saveOk, setSaveOk] = useState(false)
  const [lastNrRez, setLastNrRez] = useState<string|null>(null)
  const [grup, setGrup] = useState<GrupLinie[]>([])
  // Update 396: rezervare combinată - același client se mută în alt apartament din ziua „de” (până la check-out sau următoarea mutare)
  const [comb, setComb] = useState<{ aptId:string; de:string }[]>([])
  const [oaspete0, setOaspete0] = useState({ oaspete:'', telefon:'' })   // oaspetele primului apartament din grup
  const [lastSaved, setLastSaved] = useState<any>(null)
  const [saveError, setSaveError] = useState<string|null>(null)
  // apartamentul e deja ocupat pe datele alese: avertisment + „Salvează totuși” (cheia = apartament|check-in|check-out)
  const [ocupatAvert, setOcupatAvert] = useState<{ cheie:string; text:string }|null>(null)
  // Editarea deschide formularul complet (acelasi ca in Rezervari) - inainte era un editor separat,
  // simplificat, iar butonul lui ramanea sub marginea ecranului in cardul rezervarii
  const [editId, setEditId] = useState<string|null>(null)
  // Update 389: crește la fiecare încărcare -> secțiunea „Rezervări fără apartament” se recitește
  const [versFara, setVersFara] = useState(0)
  const [confirmareId, setConfirmareId] = useState<string|null>(null)
  const [ciPreview, setCiPreview] = useState<string|null>(null)
  const [ciAct, setCiAct] = useState<any>(null)   // Update 371: tot ce s-a citit de pe act -> fișa de cazare precompletată
  const [scanningCI, setScanningCI] = useState(false)
  const [ciScanError, setCiScanError] = useState<string|null>(null)
  // Update 383: ce trebuie verificat pe act după citire (CNP citit diferit, adresă nesigură, câmpuri necitite)
  const [ciAvert, setCiAvert] = useState<string[]>([])
  const ciRef = useRef<HTMLInputElement>(null)

  const today     = new Date().toISOString().split('T')[0]
  const todayDay  = new Date().getDate()
  const todayMon  = new Date().getMonth()
  const todayYear = new Date().getFullYear()

  useEffect(() => { load() }, [year, month])
  // Rezervare creata/modificata din alt loc (ex. „Preia din captură”) -> reincarcare imediata
  useEffect(() => {
    const f = () => { load() }
    window.addEventListener('rezervari:modificate', f)
    return () => window.removeEventListener('rezervari:modificate', f)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month])
  async function load() {
    setLoading(true)
    setLoadError(false)
    const bail=setTimeout(()=>{ setLoading(false); setLoadError(true) },20000)
    try{
      const start = isoDate(year, month, 1)
      const end   = isoDate(year, month, daysInMonth(year, month) + ZILE_EXTRA)
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_BLOCARI).maybeSingle().then(({ data }) => setBlocari(parseBlocari(data?.valoare)), () => {})
      supabase.from('setari').select('valoare').eq('cheie', CHEIE_MENTENANTA).maybeSingle().then(({ data }) => setMentenante(parseMentenanta(data?.valoare)), () => {})
      const [{ data: a }, { data: r }] = await Promise.all([
        supabase.from('apartamente').select('id,nume,nota').eq('status','activ').order('nota'),
        // select('*') pe rezervari (nu lista explicita) - platit_proprietar/suma_platita_proprietar
        // sunt coloane noi, care pot sa nu existe inca; o lista explicita ar pica TOATA interogarea
        // principala a calendarului daca migrarea n-a rulat, in loc sa lipseasca doar acele campuri
        supabase.from('rezervari')
          .select('*,apartament:apartamente!inner(id,nume,nota,adresa,mesaj_checkin,mesaj_checkout,proprietar_id,comision_tip,proprietar:proprietari(nume))')
          .or('status_rezervare.neq.anulata,status_rezervare.is.null')
          .lte('data_checkin', end).gte('data_checkout', start)
          .order('data_checkin'),
      ])
      setApts(a || [])
      // Rezervarile ramase fara camera in 5starDesk nu ocupa apartamentul pe care stateau - apar sus, in
      // "Nealocate", pana le aloci (altfel se suprapuneau, ex. 5 rezervari peste BOLOCA pe C64)
      setRezAll(((r as any) || []).filter((x:any) => x.camera_semnalata !== 'NEALOCAT'))
      // cursurile pentru rezervarile in valuta (sumele din Calendar / calculator se arata in lei) -> redesenare cand sosesc
      if (((r as any) || []).some(eValuta)) laLei(r as any).then(() => setCursGata(x => x + 1))
      setVersFara(v => v + 1)
      clearTimeout(bail)
    }catch(err){console.error('[calendar load]',err);clearTimeout(bail);setLoadError(true)}
    setLoading(false)
  }

  const days        = daysInMonth(year, month)
  const zileVizibile = days + ZILE_EXTRA   // luna curenta + primele zile din luna urmatoare
  const { pret: preturi, mod: modPms } = usePreturiCalendar(viewMode==='pret', apts.map(a=>a.id), isoDate(year,month,1), zileVizibile, rezAll as any[], versPret)
  const displayApts = selApt ? apts.filter(a => a.id === selApt) : apts
  // Update 376 (cerut direct: „la setarea prețurilor în calendar, să putem și pe telefon să selectăm mai multe locații, prin
  // apăsarea concomitentă, dar și prin tras de sus în jos, și pe telefon și pe calculator”). Pe ecran tactil, în modul Prețuri:
  //  - apăsare lungă (~0,35 s) pe o zi liberă, apoi tras: în dreapta / stânga = zilele, în sus / în jos = apartamentele dintre
  //    rânduri (calendarul nu se mai derulează cât tragi); o atingere scurtă rămâne ca înainte (deschide panoul pe ziua aceea);
  //  - al doilea deget pe altă celulă, cât primul ține apăsat (sau cât panoul e deschis și ții un deget pe calendar): adaugă /
  //    scoate apartamentul acela, zilele rămân.
  // Pe calculator: tras cu mouse-ul în orice direcție (zile + apartamente), Shift / ⌘ / Ctrl + clic = adaugă / scoate.
  const atingePret = useRef({ viewMode, panouPret, displayApts })
  atingePret.current = { viewMode, panouPret, displayApts }
  const faraMouseLaPret = useRef(0)
  // cât tragi cu degetul, panoul de preț (jos, peste calendar pe telefon) se ascunde și reapare la ridicarea degetului
  const [tragAtingere, setTragAtingere] = useState(false)
  useEffect(()=>{
    // pe document (grila se poate reconstrui), doar pentru atingerile din grila calendarului
    const inGrila = (e: TouchEvent) => !!(e.target as HTMLElement | null)?.closest?.('[data-grila-calendar]')
    let start: { aptId:string; ds:string; ai:number; x:number; y:number; id:number } | null = null, activ = false, timer: ReturnType<typeof setTimeout> | null = null, multiAtins = false, ascunde: ReturnType<typeof setTimeout> | null = null
    // și sub panoul de preț / alte straturi (elementsFromPoint = toate elementele din punctul acela)
    const celula = (x:number, y:number) => { const el = (document.elementsFromPoint(x, y) as HTMLElement[]).map(e=>e.closest('[data-celula]') as HTMLElement | null).find(Boolean) || null
      if(!el) return null; const [aptId, ds] = String(el.dataset.celula).split('|'); const ai = atingePret.current.displayApts.findIndex(a=>a.id===aptId)
      return ai < 0 ? null : { aptId, ds, ai, ocupat: el.dataset.ocupat === '1' } }
    const opreste = () => { if(timer) clearTimeout(timer); timer = null }
    // un deget ținut pe calendar (nu derulare, nu atingere scurtă): panoul de jos se ascunde, ca al doilea deget să ajungă la celule
    const gataAscuns = () => { if(ascunde) clearTimeout(ascunde); ascunde = null }
    const selecteaza = (c:{ds:string;ai:number}) => { if(!start) return; const st = start
      const ids = atingePret.current.displayApts.slice(Math.min(st.ai, c.ai), Math.max(st.ai, c.ai) + 1).map(a=>a.id)
      const de = c.ds < st.ds ? c.ds : st.ds, pana = c.ds < st.ds ? st.ds : c.ds
      setPanouPret(p=>({ aptIds: ids, de, pana, multi: p?.multi })) }
    const onStart = (e: TouchEvent) => {
      const { viewMode: vm, panouPret: pp } = atingePret.current
      if(vm !== 'pret' || !inGrila(e)) return
      const t = e.changedTouches[0], c = celula(t.clientX, t.clientY)
      // al doilea deget: adaugă / scoate apartamentul celulei, cu aceleași zile
      if(e.touches.length >= 2) {
        if(!c) return
        e.preventDefault(); opreste(); gataAscuns(); multiAtins = true; setTragAtingere(true)
        // degetul care ține: apartamentul lui intră în selecție (panoul deschis își păstrează zilele; altfel ziua lui)
        const tine = start && !activ ? start : null
        setPanouPret(p=>{ let b = p || (tine ? { aptIds: [tine.aptId], de: tine.ds, pana: tine.ds } : null); if(!b) return p
          if(tine && !b.aptIds.includes(tine.aptId)) b = { ...b, aptIds: [...b.aptIds, tine.aptId] }
          const are = b.aptIds.includes(c.aptId); const ids = are ? b.aptIds.filter(x=>x!==c.aptId) : [...b.aptIds, c.aptId]
          return ids.length ? { ...b, aptIds: ids } : b })
        start = null; activ = false
        faraMouseLaPret.current = Date.now() + 800; try { navigator.vibrate?.(8) } catch {}
        return
      }
      if(!c || c.ocupat) return
      start = { aptId: c.aptId, ds: c.ds, ai: c.ai, x: t.clientX, y: t.clientY, id: t.identifier }; activ = false
      gataAscuns(); ascunde = setTimeout(()=>{ ascunde = null; if(start) setTragAtingere(true) }, 150)
      opreste(); timer = setTimeout(()=>{ timer = null; if(!start) return; activ = true; setTragAtingere(true); faraMouseLaPret.current = Date.now() + 800
        setPanouPret(p=>({ aptIds: [start!.aptId], de: start!.ds, pana: start!.ds, multi: p?.multi && pp ? p.multi : undefined })); try { navigator.vibrate?.(12) } catch {} }, 350)
    }
    const onMove = (e: TouchEvent) => {
      if(!start) return
      const t = Array.from(e.touches).find(x=>x.identifier === start!.id); if(!t) return
      if(!activ) { if(Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) { opreste(); gataAscuns(); start = null; setTragAtingere(false) } return }  // derulare normală
      e.preventDefault()   // cât selectezi, calendarul nu se derulează
      const c = celula(t.clientX, t.clientY); if(c) selecteaza(c)
    }
    const onEnd = (e: TouchEvent) => {
      // după un gest cu două degete, clicul emulat al ultimului deget ridicat nu mai deschide altă selecție
      if(multiAtins && e.touches.length === 0) { multiAtins = false; faraMouseLaPret.current = Date.now() + 800 }
      if(start && Array.from(e.changedTouches).some(x=>x.identifier === start!.id)) {
        if(activ) { faraMouseLaPret.current = Date.now() + 800; if(e.cancelable) e.preventDefault() }
        opreste(); start = null; activ = false
      }
      // toate degetele ridicate: panoul reapare
      if(e.touches.length === 0) { gataAscuns(); setTragAtingere(false) }
    }
    document.addEventListener('touchstart', onStart, { passive: false })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd, { passive: false })
    document.addEventListener('touchcancel', onEnd, { passive: false })
    return ()=>{ opreste(); gataAscuns(); setTragAtingere(false); document.removeEventListener('touchstart', onStart); document.removeEventListener('touchmove', onMove); document.removeEventListener('touchend', onEnd); document.removeEventListener('touchcancel', onEnd) }
  },[])
  const rez         = selApt ? rezAll.filter(r => r.apartament?.id === selApt) : rezAll

  function getRez(aptId:string, day:number): Rez|null {
    const d = isoDate(year, month, day)
    return rez.find(r => r.apartament?.id === aptId && r.data_checkin <= d && r.data_checkout > d) || null
  }
  // Rezervari care au checkin luna trecuta si checkout exact pe ziua 1 a lunii curente
  // (invizibile in getRez standard, dar trebuie afisate ca "coada" pe ziua 1)
  function getRezTail(aptId:string): Rez|null {
    const firstDay = isoDate(year, month, 1)
    return rez.find(r => r.apartament?.id === aptId && r.data_checkin < firstDay && r.data_checkout === firstDay) || null
  }

  function prevMonth(){ if(month===0){setMonth(11);setYear(y=>y-1)}else setMonth(m=>m-1); clearSel() }
  function nextMonth(){ if(month===11){setMonth(0);setYear(y=>y+1)}else setMonth(m=>m+1); clearSel() }
  function clearSel(){ setDragStart(null);setDragEnd(null);setIsDragging(false);setPanel(null);setPanelDay(null);setSelectedDay(null);setCiPreview(null);setCiAct(null);setCiAvert([]);setSaveError(null) }

  const isCurrentMonth  = month===todayMon && year===todayYear
  const occupiedToday   = isCurrentMonth ? apts.filter(a=>getRez(a.id,todayDay)).length : 0

  // drag selection range
  const selRange = dragStart && dragEnd
    ? { aptId: dragStart.aptId, from: Math.min(dragStart.day,dragEnd), to: Math.max(dragStart.day,dragEnd) }
    : dragStart ? { aptId: dragStart.aptId, from: dragStart.day, to: dragStart.day } : null

  function isInSel(aptId:string, day:number){
    return selRange?.aptId===aptId && day>=selRange.from && day<=selRange.to
  }

  function openNewRez(aptId:string, from:number, to:number){
    setHoldConvertit(null)
    const ci = isoDate(year,month,from)
    const co = isoDate(year,month,to+1)
    setNewRez({ aptId, nume:'', telefon:'', pret:'', moneda:'RON', checkin:ci, checkout:co, cnp:'', notite:'', persoane:'' })
    setGrup([]); setOaspete0({ oaspete:'', telefon:'' }); setComb([])
    setCiPreview(null); setCiAct(null)
    setRezCapturi([]); setRezScanError(null); setRezScanApt(null)
    setPanel('new')
  }

  // Update 394: „Calculator preț” → apăsat pe un apartament liber pe toată perioada -> panoul „Rezervare nouă” completat
  // (apartament, check-in/out, prețul total, moneda); luna din calendar sare pe luna check-in-ului
  useEffect(()=>{
    const f=()=>{
      const c=preiaCerere(); if(!c) return
      setYear(+c.checkin.slice(0,4)); setMonth(+c.checkin.slice(5,7)-1)
      setHoldConvertit(null); setSaveError(null); setSaveOk(false)
      setNewRez({ aptId:c.aptId, nume:'', telefon:'', pret:c.pret, moneda:(MONEDE_REZ as readonly string[]).includes(c.moneda)?c.moneda:'RON', checkin:c.checkin, checkout:c.checkout, cnp:'', notite:'', persoane:'' })
      setGrup([]); setOaspete0({ oaspete:'', telefon:'' }); setComb(c.mutari||[])
      setCiPreview(null); setCiAct(null)
      setRezCapturi([]); setRezScanError(null); setRezScanApt(null)
      setPanel('new')
    }
    const t=setTimeout(f,0)
    window.addEventListener(EV_REZ_CALC,f)
    return ()=>{ clearTimeout(t); window.removeEventListener(EV_REZ_CALC,f) }
  },[])

  // apartamentul e ocupat pe perioada aleasa (rezervare activa care se suprapune)
  const ocupatIn=(aptId:string, ci:string, co:string)=>rezAll.some(x=>x.apartament?.id===aptId&&x.status_rezervare!=='anulata'&&x.data_checkin<co&&x.data_checkout>ci)
  const campOaspete=(nume:string, tel:string, set:(p:{oaspete?:string;telefon?:string})=>void)=>(
    <div style={{ display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)',gap:4,marginTop:4 }}>
      <input data-grup-oaspete value={nume} onChange={e=>set({oaspete:e.target.value})} placeholder="Oaspete (nume)" style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 8px',outline:'none' }}/>
      <input data-grup-telefon value={tel} onChange={e=>set({telefon:e.target.value})} placeholder="Telefon oaspete" inputMode="tel" style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 8px',outline:'none' }}/>
    </div>
  )
  const grupProbleme=():string|null=>{
    if(!grup.length) return null
    const ids=[newRez.aptId,...grup.map(g=>g.aptId)]
    if(ids.some(x=>!x)) return 'Alege apartamentul pentru fiecare rând din grup'
    if(new Set(ids).size!==ids.length) return 'Același apartament apare de două ori în grup'
    const oc=grup.filter(g=>ocupatIn(g.aptId,newRez.checkin,newRez.checkout)).map(g=>apts.find(a=>a.id===g.aptId)?.nota||'?')
    return oc.length?`Ocupat în perioada aleasă: ${oc.join(', ')}`:null
  }
  const combSegs = comb.length && newRez.checkin && newRez.checkout ? segmenteDinMutari(newRez.aptId, newRez.checkin, newRez.checkout, comb) : []
  const cheieAvert = comb.length ? 'cb|'+combSegs.map(x=>`${x.aptId}|${x.checkin}|${x.checkout}`).join(';') : `${newRez.aptId}|${newRez.checkin}|${newRez.checkout}`
  const etAptId=(id:string)=>apts.find(a=>a.id===id)?.nota||apts.find(a=>a.id===id)?.nume||'?'
  const combProbleme=():string|null=>{
    if(!comb.length) return null
    if(!newRez.aptId) return 'Alege primul apartament'
    const e=verificaSegmente(combSegs); if(e) return e
    const oc=combSegs.filter(x=>ocupatIn(x.aptId,x.checkin,x.checkout)).map(x=>etAptId(x.aptId))
    return oc.length?`Ocupat în perioada aleasă: ${oc.join(', ')}`:null
  }
  async function saveComb(forteaza:boolean){
    const pr=combProbleme(); if(pr){ setSaveError(pr); return }
    setSaving(true); setSaveError(null)
    // fiecare apartament verificat în bază doar pe nopțile lui
    if(!(forteaza && ocupatAvert?.cheie===cheieAvert)){
      const zz=(d:string)=>d.split('-').reverse().slice(0,2).join('.')
      const rez=await Promise.all(combSegs.map(x=>supabase.from('rezervari').select('nume_client,data_checkin,data_checkout,camera_semnalata')
        .eq('apartament_id', x.aptId).neq('status_rezervare','anulata').lt('data_checkin', x.checkout).gt('data_checkout', x.checkin).limit(5)))
      const txt=rez.map(({data},i)=>{ const s=(data||[]).filter((x:AnyR)=>x.camera_semnalata!=='NEALOCAT'); return s.length?`${etAptId(combSegs[i].aptId)} e deja ocupat: ${s.map((x:AnyR)=>`${x.nume_client||'?'} (${zz(x.data_checkin)} → ${zz(x.data_checkout)})`).join(', ')}`:'' }).filter(Boolean)
      if(txt.length){ setOcupatAvert({ cheie:cheieAvert, text:txt.join('; ') }); setSaving(false); return }
    }
    setOcupatAvert(null)
    let nrBaza:number
    try { nrBaza = await urmatorulNrAbh() } catch(e) { setSaving(false); setSaveError('Nu am putut calcula numărul rezervării: '+(e instanceof Error?e.message:'')); return }
    const tot=parseFloat(newRez.pret)||0, sume=imparteTotal(tot, combSegs.map(x=>noptiSeg(x.checkin,x.checkout)))
    const cod=`CB-ABH-${nrBaza}`
    const nota=notaCombinata(cod, tot, newRez.moneda, combSegs.map(x=>({ eticheta:etAptId(x.aptId), checkin:x.checkin, checkout:x.checkout })))
    // toate într-o singură inserare: ori se salvează toate, ori niciuna
    const { data: savedAll, error } = await supabase.from('rezervari').insert(combSegs.map((x,i)=>({
      apartament_id: x.aptId, nume_client: newRez.nume, telefon_client: newRez.telefon || null,
      data_checkin: x.checkin, data_checkout: x.checkout,
      suma_incasata: sume[i], ...(sume[i] > 0 ? { valoare_bruta: sume[i] } : {}),
      ...(newRez.moneda && newRez.moneda !== 'RON' ? { moneda: newRez.moneda } : {}),
      nr_persoane: parseInt(newRez.persoane) || null, canal: 'intern', status_rezervare: 'confirmata',
      status_plata: tot ? 'achitat' : 'neachitat', status_decont: 'nedecontat',
      observatii: [`ABH-${nrBaza + i}${newRez.cnp?' | CNP: '+newRez.cnp:''}`, nota, newRez.notite.trim()].filter(Boolean).join(' | '),
    }))).setHeader('x-sursa', 'calendar').select()
    setSaving(false)
    if(error){ setSaveError(error.message); return }
    const saved=savedAll?.[0]; if(!saved) return
    setSaveOk(true); setLastNrRez(`${cod} (${combSegs.length} apartamente)`)
    if(holdConvertit){ const hid=holdConvertit; setHoldConvertit(null); await scrieMentenante(l=>l.map(x=>x.id===hid?{...x,rezolvata_la:new Date().toISOString()}:x)) }
    setLastSaved(saved)
    if(ciAct && (ciAct.cnp || ciAct.numar)){ const act={ ...ciAct, cnp: String(newRez.cnp||'').replace(/\D/g,'') || ciAct.cnp }; setCiAct(null)
      for(const r of savedAll||[]) await fetch(`/api/fisa-admin/${r.id}`,{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ precompletare: act, sursa:'calendar' }) }).catch(()=>null) }
    await load()
    setTimeout(()=>{ setSaveOk(false); setPanel(null); clearSel(); setLastNrRez(null); setLastSaved(null); setGrup([]); setOaspete0({ oaspete:'', telefon:'' }); setComb([]) }, 4000)
  }
  async function saveRez(forteaza=false){
    // un clic = o rezervare: in timpul salvarii si cat sta afisat „Salvat!” (4 s) butonul nu mai salveaza inca o data
    // (dublurile HD02 / EX59 din 02.12: aceeasi rezervare salvata de doua ori, la 2-4 secunde)
    if(saving || saveOk) return
    if(!newRez.aptId || !newRez.nume || !newRez.checkin || !newRez.checkout){return}
    if(comb.length) return saveComb(forteaza)
    if(grupProbleme()){ setSaveError(grupProbleme()); return }
    setSaving(true)
    setSaveError(null)
    // apartamentul (primul rand) e deja ocupat pe datele alese? - citit din baza, nu din calendarul afisat
    const cheieOc = `${newRez.aptId}|${newRez.checkin}|${newRez.checkout}`
    if(!(forteaza && ocupatAvert?.cheie===cheieOc)){
      const { data: supr } = await supabase.from('rezervari').select('nume_client,data_checkin,data_checkout,camera_semnalata')
        .eq('apartament_id', newRez.aptId).neq('status_rezervare','anulata').lt('data_checkin', newRez.checkout).gt('data_checkout', newRez.checkin).limit(5)
      const s = (supr||[]).filter((x:any)=>x.camera_semnalata!=='NEALOCAT')
      if(s.length){
        const zz=(d:string)=>d.split('-').reverse().slice(0,2).join('.')
        setOcupatAvert({ cheie:cheieOc, text:`${apts.find(a=>a.id===newRez.aptId)?.nota||'Apartamentul'} e deja ocupat: ${s.map((x:any)=>`${x.nume_client||'?'} (${zz(x.data_checkin)} → ${zz(x.data_checkout)})`).join(', ')}` })
        setSaving(false); return
      }
    }
    setOcupatAvert(null)
    const nopti = nightsBetween(newRez.checkin, newRez.checkout)

    // Numar rezervare automat (la grup: unul pe apartament, consecutive)
    // cel mai mare ABH-N existent + 1 (cerut direct; înainte: 100 + câte rezervări sunt, care se putea repeta după o ștergere)
    let nrBaza:number
    try { nrBaza = await urmatorulNrAbh() } catch(e) { setSaving(false); setSaveError('Nu am putut calcula numărul rezervării: '+(e instanceof Error?e.message:'')); return }
    const nrRez = `ABH-${nrBaza}`
    const linii:GrupLinie[] = [{ aptId:newRez.aptId, pret:newRez.pret, persoane:newRez.persoane, ...oaspete0 }, ...grup]
    const codGrup = linii.length>1 ? `GR-${nrRez}` : null
    const notaGrup = codGrup ? `👥 Grup ${codGrup} · Firmă: ${newRez.nume.replace(/[:|]/g,' ').trim()}: ${linii.map(l=>apts.find(a=>a.id===l.aptId)?.nota||apts.find(a=>a.id===l.aptId)?.nume||'?').join(' + ')}` : ''
    // toate rezervarile grupului intr-o singura inserare: ori se salveaza toate, ori niciuna
    const { data: savedAll, error } = await supabase.from('rezervari').insert(linii.map((l,i)=>({
      apartament_id: l.aptId,
      // la grup: oaspetele apartamentului (lui ii pleaca datele de acces); fara oaspete -> firma / telefonul firmei
      nume_client: (codGrup && l.oaspete?.trim()) || newRez.nume,
      telefon_client: (codGrup && l.telefon?.trim()) || newRez.telefon || null,
      data_checkin: newRez.checkin,
      data_checkout: newRez.checkout,
      suma_incasata: parseFloat(l.pret) || 0,
      ...(parseFloat(l.pret) > 0 ? { valoare_bruta: parseFloat(l.pret) } : {}),
      ...(newRez.moneda && newRez.moneda !== 'RON' ? { moneda: newRez.moneda } : {}),
      nr_persoane: parseInt(l.persoane) || null,
      canal: 'intern',
      status_rezervare: 'confirmata',
      status_plata: l.pret ? 'achitat' : 'neachitat',
      status_decont: 'nedecontat',
      observatii: [`${i ? `ABH-${nrBaza + i}` : nrRez}${newRez.cnp?' | CNP: '+newRez.cnp:''}`, notaGrup, newRez.notite.trim()].filter(Boolean).join(' | '),
    }))).setHeader('x-sursa', 'calendar').select()
    const saved = savedAll?.[0]

    setSaving(false)
    if(error){
      setSaveError(error.message)
    } else if(saved){
      setSaveOk(true)
      setLastNrRez(codGrup ? `${codGrup} (${linii.length} apartamente)` : nrRez)
      if(holdConvertit){ const hid=holdConvertit; setHoldConvertit(null); await scrieMentenante(l=>l.map(x=>x.id===hid?{...x,rezolvata_la:new Date().toISOString()}:x)) }
      setLastSaved(saved)
      // Update 371: rezervare cu buletinul scanat (nu la grup: acolo oaspeții diferă) -> fișa de cazare precompletată
      if(ciAct && !codGrup && (ciAct.cnp || ciAct.numar)){ const act={ ...ciAct, cnp: String(newRez.cnp||'').replace(/\D/g,'') || ciAct.cnp }; setCiAct(null)
        await fetch(`/api/fisa-admin/${saved.id}`,{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ precompletare: act, sursa:'calendar' }) }).catch(()=>null) }
      await load()
      setTimeout(()=>{ setSaveOk(false); setPanel(null); clearSel(); setLastNrRez(null); setLastSaved(null); setGrup([]); setOaspete0({ oaspete:'', telefon:'' }); setComb([]) }, 4000)
    }
  }

  // ESC inchide fereastra mica a rezervarii (cerut direct: „când apăsăm ESC să dispară rezervarea de pe calendar”) - si
  // fereastra de mentenanta / previzualizarea; fereastra mare de editare are propriul ESC
  useEffect(()=>{
    const k=(e:KeyboardEvent)=>{ if(e.key!=='Escape') return; setTooltip(null); setMentSel(null); setPreviz(null); setHover(null); setPanouPret(null) }
    window.addEventListener('keydown',k); return ()=>window.removeEventListener('keydown',k)
  },[])
  // culoarea rezervarii (rosu = mutata, galben = are de platit), schimbata din fereastra mica
  async function schimbaCuloare(r:Rez, culoare:CuloareRez|null){
    if((r.culoare||null)===culoare) return
    setCuloareSalvez(true); setCuloareEroare(null)
    const { error } = await supabase.from('rezervari').update({ culoare }).setHeader('x-sursa', 'calendar').eq('id', r.id)
    setCuloareSalvez(false)
    if(error){ setCuloareEroare(/culoare/i.test(error.message) ? 'Rulează întâi în Supabase migrarea pentru culoare (coloana culoare).' : error.message); return }
    setRezAll(prev=>prev.map(x=>x.id===r.id?{...x,culoare}:x))
    setTooltip(t=>t&&t.rez.id===r.id?{...t,rez:{...t.rez,culoare}}:t)
  }

  // ── Mentenanta: lista se reciteste din baza inainte de fiecare scriere (sa nu se piarda o modificare facuta din alt loc)
  async function scrieMentenante(f:(l:Mentenanta[])=>Mentenanta[]):Promise<boolean>{
    setMentSalvez(true); setMentEroare(null)
    const { data, error:e1 } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MENTENANTA).maybeSingle()
    if(e1){ setMentSalvez(false); setMentEroare(e1.message); return false }
    const noua=f(parseMentenanta(data?.valoare))
    const { error } = await supabase.from('setari').upsert({ cheie:CHEIE_MENTENANTA, valoare:JSON.stringify(noua) }, { onConflict:'cheie' })
    setMentSalvez(false)
    if(error){ setMentEroare(error.message); return false }
    setMentenante(noua); return true
  }
  function deschideMentenanta(tip:'mentenanta'|'temporar'='mentenanta'){
    if(!newRez.aptId||!newRez.checkin||!newRez.checkout) return
    // checkout -> ultima noapte blocata (noptile sunt inclusiv)
    const ultima=isoDate(+newRez.checkout.slice(0,4),+newRez.checkout.slice(5,7)-1,+newRez.checkout.slice(8,10)-1)
    setMentForm({ aptId:newRez.aptId, de_la:newRez.checkin, pana_la:ultima, nota:'', tip, ore:24, client:tip==='temporar'?newRez.nume:'', telefon:tip==='temporar'?newRez.telefon:'' }); setMentEroare(null); setPanel('mentenanta')
  }
  async function salveazaMentenanta(){
    if(!mentForm||!mentForm.aptId||!mentForm.de_la||!mentForm.pana_la) return
    if(mentForm.pana_la<mentForm.de_la){ setMentEroare('Ultima noapte nu poate fi înainte de prima.'); return }
    const temp=mentForm.tip==='temporar'
    if(temp&&!(mentForm.ore>0)){ setMentEroare('Alege pentru cât timp ții zilele.'); return }
    const m:Mentenanta={ id:`m_${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}`, apt:mentForm.aptId, de_la:mentForm.de_la, pana_la:mentForm.pana_la, nota:mentForm.nota.trim(), creat_la:new Date().toISOString(), rezolvata_la:null,
      ...(temp?{ tip:'temporar' as const, expira_la:new Date(Date.now()+mentForm.ore*3600000).toISOString(), client:mentForm.client.trim(), telefon:mentForm.telefon.trim() }:{}) }
    if(await scrieMentenante(l=>[...l,m])){ setMentForm(null); clearSel() }
  }
  async function rezolvaMentenanta(id:string){ if(await scrieMentenante(l=>l.map(x=>x.id===id?{...x,rezolvata_la:new Date().toISOString()}:x))) setMentSel(null) }
  async function salveazaNotaMentenanta(id:string){ await scrieMentenante(l=>l.map(x=>x.id===id?{...x,nota:mentNota.trim()}:x)) }
  async function stergeMentenanta(id:string){ if(await scrieMentenante(l=>l.filter(x=>x.id!==id))) setMentSel(null) }
  // blocare temporara: prelungire (de la momentul expirarii, sau de acum daca a expirat) si eliberare imediata
  async function prelungesteHold(id:string, ore:number){ await scrieMentenante(l=>l.map(x=>x.id===id?{...x,expira_la:new Date(Math.max(Date.now(),Date.parse(x.expira_la||'')||0)+ore*3600000).toISOString()}:x)); setAcum(Date.now()) }
  async function elibereazaHold(id:string){ if(await scrieMentenante(l=>l.map(x=>x.id===id?{...x,rezolvata_la:new Date().toISOString()}:x))) setMentSel(null) }
  function holdInRezervare(m:Mentenanta){
    const co=isoDate(+m.pana_la.slice(0,4),+m.pana_la.slice(5,7)-1,+m.pana_la.slice(8,10)+1)
    setNewRez({ aptId:m.apt, nume:m.client||'', telefon:m.telefon||'', pret:m.pret?String(m.pret):'', moneda:m.moneda||'RON', checkin:m.de_la, checkout:co, cnp:'', notite:m.nota||'', persoane:m.persoane?String(m.persoane):'' })
    setHoldConvertit(m.id); setMentSel(null); setSaveError(null); setPanel('new')
  }
  const mentActiveLista = mentActive(mentenante, acum)
  const rezSuprapuse = (aptId:string, de:string, pana:string) => rezAll.filter(r=>r.apartament?.id===aptId && r.data_checkin<=pana && r.data_checkout>de)

  async function cancelRez(r:any){
    if(!confirm(`Anulezi rezervarea lui ${r.nume_client}? Se eliberează perioada în calendar.`)) return
    const { error } = await supabase.from('rezervari').update({ status_rezervare:'anulata' }).setHeader('x-sursa', 'calendar').eq('id', r.id)
    if(!error){ setEditId(null); setTooltip(null); await load() }
    else alert('Eroare: '+error.message)
  }

  function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }

  // Preview + scanare AI a buletinului (nume + CNP), completeaza formularul automat
  async function scanCI(file: File) {
    setCiPreview(URL.createObjectURL(file))
    setCiScanError(null); setCiAvert([])
    setScanningCI(true)
    try {
      const base64Data = await fileToBase64(file)
      const res = await fetch('/api/scan-ci', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Data, mimeType: file.type || 'image/jpeg' }),
      })
      const data = await res.json()
      if (data.success && (data.nume || data.cnp)) {
        setNewRez(prev => ({ ...prev, nume: prev.nume || data.nume || prev.nume, cnp: data.cnp || prev.cnp }))
        setCiAct({ tip_act: data.tip_act, nume: data.nume, cnp: data.cnp_verificat ? data.cnp : '', serie: data.serie, numar: data.numar, tara: data.tara, judet: data.judet, localitate: data.localitate, strada: data.strada })
        setCiAvert([...(Array.isArray(data.necitite) && data.necitite.length ? [`Necitit de pe act: ${data.necitite.join(', ')} — completează de mână`] : []), ...(Array.isArray(data.avertismente) ? data.avertismente : [])])
      } else {
        setCiScanError(data.error && /act de identitate/.test(data.error) ? data.error : 'Nu am putut citi datele din poză — completează manual')
      }
    } catch {
      setCiScanError('Eroare la scanare — completează manual')
    }
    setScanningCI(false)
  }

  // Cauta un apartament existent al carui nume/cod se regaseste in textul citit din screenshot
  // (nu e o potrivire perfecta - platformele externe scriu numele proprietatii diferit de codul intern)
  function matchApartament(text: string|null): string|null {
    if (!text) return null
    const norm = (s:string) => s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim()
    const t = norm(text)
    const found = apts.find(a => {
      const n = norm(a.nume||''), nota = norm(a.nota||'')
      return (n.length>2 && (t.includes(n) || n.includes(t))) || (nota.length>1 && t.includes(nota))
    })
    return found?.id || null
  }

  // Importa o rezervare (Airbnb/Booking, de regula) dintr-un screenshot - completeaza formularul
  // automat, dar salvarea ramane manuala (buton Salveaza), ca sa poti verifica inainte
  async function scanRezervare(files: File[], ramase?: Captura[]) {
    setRezScanError(null)
    setRezScanApt(null)
    let toate: Captura[]
    if (ramase) toate = ramase
    else {
      const loc = Math.max(0, MAX_CAPTURI - rezCapturi.length)
      if (files.length > loc) setRezScanError(`Maxim ${MAX_CAPTURI} capturi pentru o rezervare`)
      toate = [...rezCapturi, ...(await Promise.all(files.slice(0, loc).map(pregatesteCaptura)))]
    }
    setRezCapturi(toate)
    if (!toate.length) return
    setScanningRez(true)
    try {
      const data = await citesteRezervare(toate)
      if (data.error || !data.result) {
        setRezScanError(data.error || 'Nu am putut citi datele din poză — completează manual')
        setScanningRez(false)
        return
      }
      const r = data.result
      const persoane = (Number(r.adulti)||0) + (Number(r.copii)||0)
      const matchedAptId = matchApartament(r.apartament_text)
      setNewRez(prev => ({
        ...prev,
        nume: r.nume_client || prev.nume,
        checkin: r.data_checkin || prev.checkin,
        checkout: r.data_checkout || prev.checkout,
        pret: r.pret_total ? String(r.pret_total) : prev.pret,
        persoane: persoane ? String(persoane) : prev.persoane,
        aptId: matchedAptId || prev.aptId,
        // telefonul si codul apar de obicei in alta sectiune Airbnb („Administrează rezervarea”) - de-asta mai multe capturi
        telefon: r.telefon || prev.telefon,
        notite: r.cod && !prev.notite.includes(r.cod) ? [prev.notite.trim(), `Cod ${r.cod}`].filter(Boolean).join(' | ') : prev.notite,
      }))
      if (r.apartament_text) {
        setRezScanApt(matchedAptId
          ? `✓ Apartament recunoscut: ${apts.find(a=>a.id===matchedAptId)?.nume}`
          : `⚠ Nu am recunoscut apartamentul „${r.apartament_text}" — alege-l manual mai sus`)
      }
    } catch {
      setRezScanError('Eroare la scanare — completează manual')
    }
    setScanningRez(false)
  }

  // panel info zi
  function openDayInfo(day:number){
    setPanelDay(day); setPanel('info')
    setSelectedDay(day)
    setDragStart(null); setDragEnd(null); setIsDragging(false)
  }

  const dayInfoApts = panelDay ? {
    free: displayApts.filter(a => !getRez(a.id, panelDay)),
    busy: displayApts.filter(a =>  !!getRez(a.id, panelDay)).map(a=>({ apt:a, r:getRez(a.id,panelDay)! })),
  } : null

  // pe telefon coloana apartamentelor e ingusta (cod + nume pe doua randuri), ca sa ramana loc pentru zile
  const mobil   = latEcran>0 && latEcran<760
  // telefon (cerut direct): coloana apartamentelor mai ingusta (doar codul + numele mic) si randuri mai joase -> mai multe pe ecran
  const LABEL_W = mobil ? 66 : 160
  // derulare la ziua de azi: 2 zile inainte raman vizibile, langa coloana cu apartamentele (care e lipita in stanga)
  useEffect(()=>{
    if(!cereScrollAzi) return
    if(loading || !latEcran) return
    const t=setTimeout(()=>{ const g=gridRef.current; if(!g) return
      // ziua tinta: cea aleasa in „Alege data” (daca e in luna afisata), altfel azi (doar in luna de azi; alta luna -> de la inceput)
      const eTinta=scrollTinta&&Number(scrollTinta.slice(0,4))===year&&Number(scrollTinta.slice(5,7))-1===month
      const eLunaAzi=year===todayYear&&month===todayMon
      const zi=eTinta?Number(scrollTinta!.slice(8,10)):eLunaAzi?todayDay:1
      const x=Math.max(0,(zi-3)*COL_W)
      // prima deschidere: direct, fara animatie; dupa aceea (Vezi azi / Alege data): derulare lina
      g.scrollTo({left:x,behavior:scrollFacut.current?'smooth':'auto'}); scrollFacut.current=true },60)
    return ()=>clearTimeout(t)
  },[cereScrollAzi,month,year,loading,latEcran])  // eslint-disable-line react-hooks/exhaustive-deps
  // inchide calendarul „Alege data” la click in afara lui
  useEffect(()=>{
    if(!pickerData) return
    const f=(e:MouseEvent)=>{ if(pickerRef.current&&!pickerRef.current.contains(e.target as Node)) setPickerData(false) }
    document.addEventListener('mousedown',f); return ()=>document.removeEventListener('mousedown',f)
  },[pickerData])
  // „cum stăm” in perioada aleasa: apartamente libere toata perioada + grad de ocupare (direct din baza, orice luna)
  useEffect(()=>{
    setRezumatPer(null)
    if(!perioada?.end||!apts.length) return
    let anulat=false
    const {start,end}=perioada
    supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,camera_semnalata').neq('status_rezervare','anulata').lt('data_checkin',end).gt('data_checkout',start).limit(2000).then(({data})=>{
      if(anulat) return
      const zi=(a:string,b:string)=>Math.round((new Date(b+'T12:00:00').getTime()-new Date(a+'T12:00:00').getTime())/86400000)
      const nopti=zi(start,end), ids=new Set(apts.map(a=>a.id)), ocup:Record<string,number>={}
      for(const r of (data||[]) as any[]){ if(r.camera_semnalata==='NEALOCAT'||!ids.has(r.apartament_id)) continue
        const a=r.data_checkin>start?r.data_checkin:start, b=r.data_checkout<end?r.data_checkout:end
        ocup[r.apartament_id]=Math.min(nopti,(ocup[r.apartament_id]||0)+Math.max(0,zi(a,b))) }
      const libere=apts.filter(a=>!ocup[a.id]).map(a=>a.nota||a.nume)
      const tot=Object.values(ocup).reduce((x,y)=>x+y,0)
      setRezumatPer({nopti,libere,total:apts.length,ocupare:nopti*apts.length?Math.round(tot/(nopti*apts.length)*100):0})
    })
    return ()=>{anulat=true}
  },[perioada?.start,perioada?.end,apts.length])  // eslint-disable-line react-hooks/exhaustive-deps
  const inPerioada=(ds:string)=>!!perioada&&ds>=perioada.start&&ds<=(perioada.end?isoDate(+perioada.end.slice(0,4),+perioada.end.slice(5,7)-1,+perioada.end.slice(8,10)-1):perioada.start)
  // zilele mai late pe ecran mare (cerut direct: „puțin mai late secțiunile pe zile, să vedem detalii mai avansate”); pe telefon raman 44
  // telefon: zilele la fel de late ca pe PC (cerut direct: „mai lungă fiecare secțiune de zi, să vedem mai multe detalii”)
  const COL_W   = 66
  const ROW_H   = viewMode==='sume' ? (mobil ? 64 : 76) : (mobil ? 44 : 56)
  const HDR_H   = 52

  // telefon: prima apasare -> fisa scurta; a doua pe aceeasi rezervare in 400 ms -> rezervarea (fereastra de editare)
  const atingeRez=(r:Rez,x:number,y:number)=>{
    const acum=Date.now(), u=ultimaAtingere.current
    if(u&&u.id===r.id&&acum-u.t<400){ ultimaAtingere.current=null; setPreviz(null); setTooltip(null); setEditId(r.id); return }
    ultimaAtingere.current={id:r.id,t:acum}
    setTooltip(null); setPreviz({rez:r,x,y})
  }
  // calculator: dublu-clic pe o rezervare -> direct fereastra rezervării (cerut direct: „când dau dublu click pe o rezervare,
  // să se deschidă direct”). Cele două clicuri de dinainte au comutat de 2 ori selecția / fișa scurtă, deci rămân ca înainte.
  const dubluClicRez=(e:React.MouseEvent,r:Rez)=>{ e.stopPropagation(); if(mobil) return; setTooltip(null); setHover(null); setEditId(r.id) }

  if(loadError) return <ConnectionError onRetry={()=>load()}/>

  return (
    <>
      {/* ── Nav bar ── */}
      <div className="cal-nav" style={{ display:'flex', alignItems:'center', flexWrap:'wrap', gap:10, padding:'10px 20px', borderBottom:'1px solid rgba(159,215,255,0.08)', background:'rgba(6,14,26,0.9)', position:'sticky', top:0, zIndex:20, flexShrink:0 }}>
        <button onClick={prevMonth} style={{ width:34,height:34,borderRadius:8,background:'rgba(77,163,255,0.12)',border:'1px solid rgba(77,163,255,0.25)',cursor:'pointer',color:'#7BC8FF',display:'flex',alignItems:'center',justifyContent:'center' }}><ChevronLeft size={16}/></button>
        <span className="cal-luna" style={{ fontSize:16,fontWeight:600,color:'#fff',minWidth:190,textAlign:'center' }}>{MONTHS[month]} {year}</span>
        <button onClick={nextMonth} style={{ width:34,height:34,borderRadius:8,background:'rgba(77,163,255,0.12)',border:'1px solid rgba(77,163,255,0.25)',cursor:'pointer',color:'#7BC8FF',display:'flex',alignItems:'center',justifyContent:'center' }}><ChevronRight size={16}/></button>
        {/* „Vezi azi” (cerut direct: „un buton sus, Vezi azi, să ne ducă în dreptul zilei din calendar, cu bara de jos
            deja setată, să vedem cum stăm”) - trece pe luna curenta si deruleaza grila orizontal pana la ziua de azi */}
        <button data-vezi-azi onClick={()=>{setYear(todayYear);setMonth(todayMon);clearSel();setScrollTinta(null);setPerioada(null);setCereScrollAzi(n=>n+1)}} title="Du-te la ziua de azi" style={{ fontSize:12,fontWeight:700,padding:'6px 14px',borderRadius:7,background:'rgba(74,222,128,0.14)',border:'1px solid rgba(74,222,128,0.45)',color:'#4ADE80',cursor:'pointer',whiteSpace:'nowrap' }}>📍 Vezi azi</button>
        <button data-oferta-btn onClick={()=>setOferta('lista')} title="Trimite clientului o ofertă prin link — o completează și confirmă singur" style={{ fontSize:12,fontWeight:700,padding:'6px 14px',borderRadius:7,background:'rgba(56,189,248,0.12)',border:'1px solid rgba(56,189,248,0.45)',color:'#7DD3FC',cursor:'pointer',whiteSpace:'nowrap' }}>🔗 Ofertă prin link</button>
        <div ref={pickerRef} style={{ position:'relative' }}>
          <button data-alege-data onClick={()=>setPickerData(o=>!o)} title="Alege o zi sau o perioadă din orice lună" style={{ fontSize:12,fontWeight:700,padding:'6px 14px',borderRadius:7,background:perioada?'rgba(167,139,250,0.2)':'rgba(167,139,250,0.12)',border:'1px solid rgba(167,139,250,0.45)',color:'#C4B5FD',cursor:'pointer',whiteSpace:'nowrap' }}>📅 Alege data</button>
          {pickerData&&(
            <div data-picker-data style={{ position:'absolute',top:'calc(100% + 8px)',left:0,zIndex:60,width:330,maxWidth:'calc(100vw - 32px)',padding:14,borderRadius:12,background:'rgba(8,18,36,0.98)',border:'1px solid rgba(167,139,250,0.35)',boxShadow:'0 16px 48px rgba(0,0,0,0.6)' }}>
              <RangeCalendar checkin={perioada?.start||''} checkout={perioada?.end||''} onPick={(a,b)=>{
                setPerioada({start:a,end:b}); setScrollTinta(a)
                setYear(+a.slice(0,4)); setMonth(+a.slice(5,7)-1); clearSel(); setCereScrollAzi(n=>n+1)
                if(b) setPickerData(false)
              }}/>
              <div style={{ fontSize:11,color:'rgba(159,215,255,0.45)',marginTop:8,lineHeight:1.45 }}>O zi = sari acolo · a doua zi (plecarea) = vezi cum stai pe toată perioada.</div>
            </div>
          )}
        </div>

        {/* toggle view */}
        <div style={{ display:'flex',borderRadius:7,overflow:'hidden',border:'1px solid rgba(77,163,255,0.25)',flexShrink:0 }}>
          {(['rez','sume','pret'] as const).map(m=>(
            <button key={m} data-vedere={m} onClick={()=>{ setViewMode(m); if(m!=='pret') setPanouPret(null) }} style={{ padding:'5px 12px',fontSize:11,fontWeight:600,cursor:'pointer',border:'none',background:viewMode===m?'rgba(77,163,255,0.35)':'transparent',color:viewMode===m?'#7BC8FF':'rgba(159,215,255,0.4)',transition:'all .15s' }}>
              {m==='rez'?'Rezervări':m==='sume'?'Sume':'💰 Prețuri'}
            </button>
          ))}
        </div>

        {/* hint drag */}
        {!selRange && <span className="cal-hint" style={{ fontSize:11,color:'rgba(159,215,255,0.3)',marginLeft:4 }}>Trage pe un apartament pentru a adăuga rezervare</span>}

        {/* actiune selectie */}
        {selRange && (
          <div style={{ display:'flex',alignItems:'center',gap:8,padding:'5px 12px',borderRadius:7,background:'rgba(124,58,237,0.15)',border:'1px solid rgba(124,58,237,0.4)' }}>
            <span style={{ fontSize:11,color:'#A78BFA' }}>
              <strong>{apts.find(a=>a.id===selRange.aptId)?.nota||''} {apts.find(a=>a.id===selRange.aptId)?.nume}</strong>
              {' · '}{(()=>{ const a=new Date(year,month,selRange.from), b=new Date(year,month,selRange.to); const z=(t:Date)=>`${t.getDate()} ${MONTHS[t.getMonth()].slice(0,3).toLowerCase()}`; return `${z(a)} – ${z(b)}` })()} ({selRange.to-selRange.from+1}n)
            </span>
            <button onClick={()=>openNewRez(selRange.aptId,selRange.from,selRange.to)}
              style={{ display:'flex',alignItems:'center',gap:5,padding:'4px 10px',borderRadius:6,border:'none',background:'rgba(124,58,237,0.7)',color:'#fff',fontSize:11,fontWeight:600,cursor:'pointer' }}>
              <Plus size={12}/>Rezervare
            </button>
            <button onClick={clearSel} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex',padding:0 }}><X size={13}/></button>
          </div>
        )}

        <div className="cal-legenda" style={{ marginLeft:'auto', display:'flex', alignItems:'center', gap:14 }}>
          {(['airbnb','booking','direct','intern'] as const).map(k=>(
            <div key={k} style={{ display:'flex',alignItems:'center',gap:5,fontSize:11,color:'rgba(159,215,255,0.45)' }}>
              <div style={{ width:14,height:10,borderRadius:3,background:cs(k).bg }}/>{k==='intern'?'Intern':k.charAt(0).toUpperCase()+k.slice(1)}
            </div>
          ))}
          <div data-legenda-mentenanta style={{ display:'flex',alignItems:'center',gap:5,fontSize:11,color:'rgba(159,215,255,0.45)',whiteSpace:'nowrap' }}>
            <div style={{ width:14,height:10,borderRadius:3,background:'repeating-linear-gradient(135deg,rgba(148,163,184,0.6) 0 3px,rgba(239,68,68,0.5) 3px 6px)' }}/>Mentenanță
          </div>
          {(Object.keys(CULORI_REZ) as CuloareRez[]).map(k=>(
            <div key={k} data-legenda-culoare={k} title={CULORI_REZ[k].sens} style={{ display:'flex',alignItems:'center',gap:5,fontSize:11,color:'rgba(159,215,255,0.45)',whiteSpace:'nowrap' }}>
              <div style={{ width:14,height:10,borderRadius:3,background:CULORI_REZ[k].bg }}/>{CULORI_REZ[k].scurt}
            </div>
          ))}
          <div style={{ width:1,height:20,background:'rgba(159,215,255,0.1)' }}/>
          {isCurrentMonth && (
            <span style={{ fontSize:12,color:'rgba(159,215,255,0.5)' }}>
              <span style={{ color:'#4ADE80',fontWeight:700 }}>{occupiedToday}</span>/{apts.length} ocupate azi
            </span>
          )}
          <select value={selApt} onChange={e=>setSelApt(e.target.value)} style={{ fontSize:12,padding:'5px 10px',borderRadius:7 }}>
            <option value="">Toate ({apts.length})</option>
            {apts.map(a=><option key={a.id} value={a.id}>{a.nota?`[${a.nota}] `:''}{a.nume}</option>)}
          </select>
        </div>
      </div>

      {perioada&&(()=>{
        const fz=(d:string)=>`${+d.slice(8,10)} ${MONTHS[+d.slice(5,7)-1].slice(0,3).toLowerCase()} ${d.slice(0,4)}`
        return (
          <div data-rezumat-perioada style={{ display:'flex',alignItems:'center',gap:10,flexWrap:'wrap' as const,padding:'8px 20px',borderBottom:'1px solid rgba(167,139,250,0.25)',background:'rgba(167,139,250,0.08)',fontSize:12.5,color:'rgba(214,228,244,0.85)' }}>
            <b style={{ color:'#C4B5FD' }}>📅 {perioada.end?`${fz(perioada.start)} → ${fz(perioada.end)}`:fz(perioada.start)}</b>
            {!perioada.end&&<span style={{ color:'rgba(159,215,255,0.5)' }}>alege și ziua plecării ca să vezi cum stai pe perioadă</span>}
            {perioada.end&&!rezumatPer&&<span style={{ color:'rgba(159,215,255,0.5)' }}>se calculează…</span>}
            {perioada.end&&rezumatPer&&<>
              <span>{rezumatPer.nopti} {rezumatPer.nopti===1?'noapte':'nopți'}</span>
              <span>· ocupare <b style={{ color:rezumatPer.ocupare>=60?'#4ADE80':'#FBBF24' }}>{rezumatPer.ocupare}%</b></span>
              <span title={rezumatPer.libere.join(', ')}>· libere toată perioada: <b style={{ color:'#4ADE80' }}>{rezumatPer.libere.length}/{rezumatPer.total}</b>{rezumatPer.libere.length>0&&<span style={{ color:'rgba(159,215,255,0.55)' }}> ({rezumatPer.libere.join(', ')})</span>}</span>
            </>}
            <button data-sterge-perioada onClick={()=>{setPerioada(null);setScrollTinta(null)}} title="Șterge selecția" style={{ marginLeft:'auto',background:'none',border:'none',color:'rgba(159,215,255,0.55)',cursor:'pointer',display:'flex' }}><X size={15}/></button>
          </div>
        )
      })()}
      {/* Update 389: rezervările scoase de pe orice apartament (invizibile în grilă) - aici se găsesc și se pun înapoi */}
      <FaraApartamentPanel apts={apts} onAlocat={load} onDeschide={id=>setEditId(id)} semnal={versFara}/>
      <NealocatePanel apts={apts} onAlocat={load}/>

      {/* ── Layout ── */}
      <div style={{ display:'flex', flex:1, overflow:'hidden', minHeight:0 }}>

        {/* ── Grid ── */}
        <div ref={gridRef} data-grila-calendar style={{ flex:1, overflowX:'auto', overflowY:'auto', userSelect:'none', WebkitUserSelect:'none', WebkitTouchCallout:'none' }}
          onClick={e=>{ if(!(e.target as HTMLElement).closest('[data-rez]')){ setTooltip(null); setPreviz(null) } if(!(e.target as HTMLElement).closest('[data-mentenanta]')) setMentSel(null) }}>
          <div style={{ minWidth: LABEL_W + zileVizibile*COL_W + (viewMode==='sume'?90:0) }}>

            {/* Day headers */}
            <div style={{ display:'flex', position:'sticky', top:0, zIndex:15, background:'rgba(6,14,26,0.98)', borderBottom:'2px solid rgba(159,215,255,0.1)' }}>
              <div style={{ width:LABEL_W, flexShrink:0, height:HDR_H, borderRight:'1px solid rgba(159,215,255,0.1)', position:'sticky', left:0, zIndex:16, background:'rgb(6,14,26)' }}/>


              {Array.from({length:zileVizibile},(_,i)=>{
                const d   = i+1
                const ds  = isoDate(year,month,d)
                const dow = getDow(year,month,d)
                const isWk= dow===5||dow===6
                const isT = ds===today

                const extra = d>days   // zi din luna urmatoare
                const nrZi  = extra ? d-days : d
                const numColor = isT?'#4ADE80':isWk?'#6B8EFF':'rgba(214,228,244,0.75)'
                const dayColor = isT?'rgba(74,222,128,0.5)':isWk?'rgba(107,142,255,0.5)':'rgba(159,215,255,0.25)'
                const hdrBg   = isT?'rgba(74,222,128,0.08)':isWk?'rgba(107,142,255,0.06)':'transparent'

                return (
                  <div key={d} data-zi-azi={isT?'1':undefined}
                    onClick={()=>{ if(!isDragging) openDayInfo(d) }}
                    style={{ width:COL_W, flexShrink:0, height:HDR_H, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:2,
                      background: selectedDay===d ? 'rgba(123,200,255,0.15)' : inPerioada(ds) ? 'rgba(167,139,250,0.22)' : hdrBg,
                      borderRight:'1px solid rgba(159,215,255,0.06)',
                      borderLeft: d===days+1 ? '2px solid rgba(167,139,250,0.55)' : undefined,
                      borderBottom: selectedDay===d ? '2px solid #7BC8FF' : inPerioada(ds) ? '2px solid #A78BFA' : '2px solid transparent',
                      opacity: extra && selectedDay!==d ? 0.62 : 1,
                      cursor:'pointer', transition:'background .12s', userSelect:'none',
                      position:'relative' as const }}>
                    {d===days+1 && <span style={{ position:'absolute', top:2, left:4, fontSize:8, fontWeight:800, color:'#A78BFA', letterSpacing:'.04em', textTransform:'uppercase' as const }}>{MONTHS[(month+1)%12].slice(0,3)}</span>}
                    <span style={{ fontSize:18, fontWeight:700, color: selectedDay===d ? '#FFFFFF' : numColor, lineHeight:1 }}>{nrZi}</span>
                    <span style={{ fontSize:10, fontWeight:500, color: selectedDay===d ? '#7BC8FF' : dayColor, letterSpacing:'.04em' }}>
                      {['L','M','M','J','V','S','D'][dow]}
                    </span>
                  </div>
                )
              })}
              {/* TOTAL la final, ca pe randuri (era la inceput si decala zilele din antet cu 2 coloane fata de rezervari) */}
              {viewMode==='sume'&&<div style={{ width:90,flexShrink:0,height:HDR_H,display:'flex',alignItems:'center',justifyContent:'flex-end',paddingRight:12,borderLeft:'1px solid rgba(74,222,128,0.2)',background:'rgba(74,222,128,0.04)' }}><span style={{ fontSize:10,fontWeight:700,color:'rgba(74,222,128,0.6)',letterSpacing:'.08em' }}>TOTAL</span></div>}
            </div>

            {/* Apt rows */}
            {loading ? (
              <div style={{ padding:'80px',textAlign:'center',color:'rgba(159,215,255,0.3)',fontSize:14 }}>Se încarcă...</div>
            ) : displayApts.map((apt, ai) => {
              const isOccToday = isCurrentMonth && !!getRez(apt.id, todayDay)
              return (
                <div key={apt.id} style={{ display:'flex', borderBottom:'1px solid rgba(159,215,255,0.07)', background:ai%2===0?'rgba(255,255,255,0.015)':'transparent', height:ROW_H }}>

                  {/* Label */}
                  <div title={apt.nume} style={{ width:LABEL_W, flexShrink:0, height:ROW_H, display:'flex', flexDirection:mobil?'column':'row', alignItems:mobil?'flex-start':'center', justifyContent:'center', gap:mobil?2:10, padding:mobil?'0 5px':'0 14px', borderRight:'1px solid rgba(159,215,255,0.1)', borderLeft:`3px solid ${isOccToday?'rgba(74,222,128,0.6)':'rgba(77,163,255,0.2)'}`, position:'sticky', left:0, background:ai%2===0?'rgba(8,18,36,0.98)':'rgba(6,14,26,0.98)', zIndex:5 }}>
                    {apt.nota && <span style={{ fontSize:mobil?10:11, fontWeight:700, color:'#4DA3FF', background:'rgba(77,163,255,0.15)', padding:mobil?'1px 5px':'3px 8px', borderRadius:6, flexShrink:0, fontFamily:'monospace' }}>{apt.nota}</span>}
                    <span style={{ fontSize:mobil?9.5:13, fontWeight:500, color:'rgba(214,228,244,0.9)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:'100%' }}>{apt.nume}</span>
                  </div>

                  {/* Cells */}
                  {Array.from({length:zileVizibile},(_,i)=>{
                    const d   = i+1
                    const ds  = isoDate(year,month,d)
                    const r   = getRez(apt.id,d)
                    const dow = getDow(year,month,d)
                    const isWk= dow===5||dow===6
                    const isT = ds===today
                    const inSel = isInSel(apt.id,d)

                    const tail    = d===1 && !r ? getRezTail(apt.id) : null
                    const rOrTail = r || tail
                    const isStart = r && (r.data_checkin===ds || d===1)
                    const nextR   = d<zileVizibile ? getRez(apt.id,d+1) : null
                    const isEnd   = r && nextR?.id!==r.id
                    const style   = csR(rOrTail)

                    let cellBg = 'transparent'
                    if(inSel)    cellBg = 'rgba(124,58,237,0.2)'
                    else if(isT) cellBg = 'rgba(74,222,128,0.05)'
                    else if(isWk)cellBg = 'rgba(107,142,255,0.04)'
                    if(!inSel && d>days) cellBg = 'rgba(167,139,250,0.035)'

                    return (
                      <div key={d}
                        onMouseDown={e=>{
                          if(r){return} // nu incep drag pe rezervare existenta
                          if(mobil&&(previz||tooltip)){ e.preventDefault(); setPreviz(null); setTooltip(null); return }
                          // modul Prețuri: apăsarea deschide direct panoul de preț pe ziua aceea; pe calculator, trăgând peste
                          // zilele următoare se extinde perioada (pe telefon - din panou). Fără selecția de rezervare nouă (Update 334)
                          if(viewMode==='pret'){ e.preventDefault()
                            // clicul emulat de browser după o selecție cu degetul (apăsare lungă / două degete) nu o mai strică
                            if(Date.now() < faraMouseLaPret.current) return
                            // mod „mai multe apartamente” (sau Shift / ⌘ / Ctrl + clic): apartamentul se adaugă / se scoate, zilele rămân
                            if(panouPret && (panouPret.multi || e.shiftKey || e.metaKey || e.ctrlKey)){ const pp=panouPret; const are=pp.aptIds.includes(apt.id); const ids=are?pp.aptIds.filter(x=>x!==apt.id):[...pp.aptIds,apt.id]; if(ids.length) setPanouPret({...pp,aptIds:ids}); return }
                            setPanouPret({aptIds:[apt.id],de:ds,pana:ds}); tragPret.current={aptId:apt.id,de:ds,ai}; setTragAtingere(true); return }
                          e.preventDefault()
                          setDragStart({aptId:apt.id,day:d})
                          setDragEnd(d)
                          setIsDragging(true)
                          setPanel(null)
                        }}
                        onMouseEnter={()=>{
                          const tp=tragPret.current; if(viewMode==='pret' && tp){
                            // trăgând în jos / în sus se adaugă apartamentele dintre rânduri; în stânga / dreapta - zilele (Update 376: în orice direcție)
                            const ids=displayApts.slice(Math.min(tp.ai,ai),Math.max(tp.ai,ai)+1).map(a=>a.id)
                            setPanouPret(p=>p&&{...p,de:ds<tp.de?ds:tp.de,pana:ds<tp.de?tp.de:ds,aptIds:ids}); return }
                          if(isDragging && dragStart?.aptId===apt.id) setDragEnd(d)
                        }}
                        onMouseUp={()=>{
                          if(isDragging && dragStart?.aptId===apt.id && dragEnd){
                            const from=Math.min(dragStart.day,dragEnd)
                            const to=Math.max(dragStart.day,dragEnd)
                            // modul Prețuri: selecția deschide panoul de preț (nu rezervare nouă)
                            if(viewMode==='pret'){ setPanouPret({aptIds:[apt.id],de:isoDate(year,month,from),pana:isoDate(year,month,to)}); setDragStart(null); setDragEnd(null); setIsDragging(false); return }
                            openNewRez(apt.id,from,to)
                          }
                          setIsDragging(false)
                        }}
                        data-celula={`${apt.id}|${ds}`} data-ocupat={r ? '1' : undefined}
                        style={{ width:COL_W, flexShrink:0, height:ROW_H, position:'relative', background:cellBg, borderRight:`1px solid rgba(159,215,255,${isWk?'0.08':'0.04'})`, borderLeft: d===days+1 ? '2px solid rgba(167,139,250,0.45)' : isT ? '2px solid rgba(74,222,128,0.55)' : undefined, cursor:r?'default':'crosshair', transition:'background .05s' }}>

                        {/* modul Prețuri: prețul de pe Booking pe zilele libere, de azi încolo */}
                        {viewMode==='pret' && !r && ds>=today && preturi[apt.id]?.[ds]?.stare==='liber' && <CelulaPret p={preturi[apt.id][ds]} mobil={mobil} stanga={tail ? COL_W/2 : 0}/>}
                        {viewMode==='pret' && panouPret?.aptIds.includes(apt.id) && ds>=panouPret.de && ds<=panouPret.pana && <div data-pret-sel style={{ position:'absolute', inset:2, border:'2px solid #FCD34D', borderRadius:8, pointerEvents:'none', zIndex:6 }}/>}

                        {/* Reservation bar */}
                        {r && isStart && (()=>{
                          let span=0
                          for(let dd=d;dd<=zileVizibile;dd++){
                            if(getRez(apt.id,dd)?.id===r.id) span++
                            else break
                          }
                          return(
                            <div data-rez="1" data-culoare={culoareAfisata(r as any,aziCal())?.cheie||undefined} title={culoareAfisata(r as any,aziCal())?.sens}
                              onDoubleClick={e=>dubluClicRez(e,r)}
                              onClick={e=>{
                                e.stopPropagation()
                                if(mobil){ atingeRez(r,e.clientX,e.clientY); return }
                                setCalcSel(prev=>{const n=new Map(prev);n.has(r.id)?n.delete(r.id):n.set(r.id,r);return n})
                                if(viewMode==='rez') setTooltip(t=>t?.rez.id===r.id?null:{rez:r,x:e.clientX,y:e.clientY})
                              }}
                              style={{ position:'absolute', top:viewMode==='sume'?4:8, bottom:viewMode==='sume'?4:8, left:4, width:span*COL_W-8, background:style.fill, textShadow:style.umbra, borderRadius:8, display:'flex', flexDirection:'column', alignItems:'flex-start', justifyContent:'center', paddingLeft:12, overflow:'hidden', cursor:'pointer', zIndex:4, touchAction:'manipulation', outline:calcSel.has(r.id)||previz?.rez.id===r.id?'3px solid #fff':'none', opacity:calcSel.size>0&&!calcSel.has(r.id)?0.55:1, transition:'opacity .15s,outline .1s' }}
                              onMouseEnter={e=>{ if(mobil) return; e.currentTarget.style.filter='brightness(1.15)'; if(!isDragging) setHover({rez:r,x:e.clientX,y:e.clientY}) }}
                              onMouseMove={e=>{ if(!mobil&&!isDragging) setHover({rez:r,x:e.clientX,y:e.clientY}) }}
                              onMouseLeave={e=>{ e.currentTarget.style.filter=''; setHover(h=>h?.rez.id===r.id?null:h) }}>
                              {viewMode==='sume'
                                ? (()=>{
                                    const brut=d>days ? proRataMonth(r,year,month+1) : proRataMonth(r,year,month)
                                    const net=netAprox(brut,r.canal)
                                    const isPlatf=esteplatforma(r.canal)
                                    return <>
                                      <span style={{ fontSize:14, fontWeight:800, color:style.text, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', fontFamily:'monospace', lineHeight:1.2 }}>{brut.toLocaleString('ro-RO')} RON</span>
                                      {isPlatf && <span style={{ fontSize:10, color:style.sub, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', lineHeight:1.2, fontFamily:'monospace' }}>≈{net.toLocaleString('ro-RO')} net</span>}
                                      <span style={{ fontSize:10, color:style.sub, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', lineHeight:1.2, marginTop:1 }}>{style.icon?`${style.icon} `:''}{r.nr_nopti||'?'}n · {r.canal}</span>
                                    </>
                                  })()
                                : <span style={{ fontSize:13, fontWeight:700, color:style.text, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{style.icon&&<b style={{ marginRight:5 }}>{style.icon}</b>}{grupDin(r.observatii)&&<span title={`Grup ${grupDin(r.observatii)!.firma}: ${grupDin(r.observatii)!.apts}`} style={{ marginRight:4 }}>👥</span>}{combinataDin(r.observatii)&&<span data-comb-bara title={`Rezervare combinată: ${combinataDin(r.observatii)!.parti}`} style={{ marginRight:4 }}>🔗</span>}{firme[r.id]&&<span data-firma-bara title={`Pe firmă: ${firme[r.id]}`} style={{ marginRight:4 }}>🏢</span>}{r.nume_client}{firme[r.id]&&<span style={{ fontWeight:500, opacity:0.7 }}> · {firme[r.id]}</span>}</span>
                              }
                            </div>
                          )
                        })()}

                        {/* Rezervare de zi (Update 317: check-out în aceeași zi, cu orele de stat la locație) - pastilă în celula zilei */}
                        {(()=>{
                          const zi = rez.filter(x=>x.apartament?.id===apt.id && x.data_checkin===ds && x.data_checkout===ds)
                          if(!zi.length) return null
                          return zi.slice(0,2).map((x,i)=>(
                            <div key={x.id} data-rez="1" data-rez-de-zi={x.id} title={`☀ Rezervare de zi · ${x.nume_client||''}${textOre(x)?' · '+textOre(x):''}`}
                              onMouseDown={e=>e.stopPropagation()} onTouchStart={e=>e.stopPropagation()}
                              onDoubleClick={e=>dubluClicRez(e,x)} onClick={e=>{ e.stopPropagation(); if(mobil){ atingeRez(x,e.clientX,e.clientY); return } if(viewMode==='rez') setTooltip(t=>t?.rez.id===x.id?null:{rez:x,x:e.clientX,y:e.clientY}) }}
                              onMouseEnter={e=>{ if(!mobil&&!isDragging) setHover({rez:x,x:e.clientX,y:e.clientY}) }}
                              onMouseLeave={()=>setHover(h=>h?.rez.id===x.id?null:h)}
                              style={{ position:'absolute', left:3, right:3, bottom:3+i*19, height:17, borderRadius:6, background:'linear-gradient(135deg,rgba(251,191,36,0.9),rgba(245,158,11,0.8))', color:'#1F1400', fontSize:10, fontWeight:800, display:'flex', alignItems:'center', justifyContent:'center', gap:2, overflow:'hidden', whiteSpace:'nowrap', cursor:'pointer', zIndex:6, outline:previz?.rez.id===x.id?'2px solid #fff':'none' }}>
                              ☀ {textOre(x) ? textOre(x)!.replace(/:00/g,'') : (x.nume_client||'').split(' ')[0]}
                            </div>
                          ))
                        })()}

                        {/* Mentenanta (blocare pana la „rezolvata”) - hasurat gri-rosu cu 🔧, click = detalii / rezolvata */}
                        {!r && (()=>{
                          const m = mentActiveLista.find(x => x.apt===apt.id && inMentenanta(x, ds))
                          if (!m) return null
                          // o singura bara, ca rezervarile: se deseneaza doar in prima zi vizibila (sau dupa o rezervare)
                          const inM=(dd:number)=>dd>=1&&dd<=zileVizibile&&inMentenanta(m,isoDate(year,month,dd))&&!getRez(apt.id,dd)
                          if (inM(d-1)) return null
                          let span=0; while(inM(d+span)) span++
                          const inceput = true, sfarsit = true
                          return (
                            <div data-mentenanta={m.id} data-temporar={eTemporara(m)?'1':undefined} title={eTemporara(m)?`⏳ Ținut temporar${m.client?` pentru ${m.client}`:''} · expiră în ${ramas(m.expira_la||'',acum)}${m.nota?` · ${m.nota}`:''}`:`🔧 Mentenanță: ${m.de_la} → ${m.pana_la}${m.nota?` · ${m.nota}`:''}`}
                              onMouseDown={e=>e.stopPropagation()}
                              onClick={e=>{ e.stopPropagation(); setTooltip(null); setMentNota(m.nota||''); setMentStergere(false); setMentEroare(null); setMentSel(v=>v?.id===m.id?null:{id:m.id,x:e.clientX,y:e.clientY}) }}
                              style={{ position:'absolute', top:8, bottom:8, left:4, width:span*COL_W-8, borderRadius:8, background:eTemporara(m)?'repeating-linear-gradient(135deg,rgba(245,158,11,0.32) 0 6px,rgba(245,158,11,0.12) 6px 12px)':'repeating-linear-gradient(135deg,rgba(148,163,184,0.34) 0 6px,rgba(239,68,68,0.16) 6px 12px)', border:eTemporara(m)?'1px dashed rgba(251,191,36,0.85)':'1px solid rgba(248,113,113,0.65)', display:'flex', alignItems:'center', paddingLeft:6, overflow:'hidden', zIndex:3, cursor:'pointer', touchAction:'manipulation' }}>
                              {inceput && sfarsit && (eTemporara(m)
                                ? <span style={{ fontSize:11, fontWeight:700, color:'#FDE68A', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>⏳ {ramas(m.expira_la||'',acum)}{m.client?` · ${m.client}`:''}</span>
                                : <span style={{ fontSize:11, fontWeight:700, color:'#FECACA', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>🔧 Mentenanță{m.nota?` · ${m.nota}`:''}</span>)}
                            </div>
                          )
                        })()}

                        {/* Zi blocata de proprietar (din calendarul lui) - hasurat portocaliu, cu numele la inceputul perioadei */}
                        {!r && (()=>{
                          const b = blocari.find(x => x.apt===apt.id && blocataIn(x, ds))
                          if (!b) return null
                          const inceput = b.de_la===ds || d===1
                          return (
                            <div data-blocare="1" title={`🔒 Blocat de ${b.nume}: ${b.de_la} → ${b.pana_la}${b.nota?` · ${b.nota}`:''}`}
                              style={{ position:'absolute', top:8, bottom:8, left:inceput?4:0, right:b.pana_la===ds?4:0, borderRadius:`${inceput?7:0}px ${b.pana_la===ds?7:0}px ${b.pana_la===ds?7:0}px ${inceput?7:0}px`, background:'repeating-linear-gradient(135deg,rgba(251,146,60,0.30) 0 6px,rgba(251,146,60,0.12) 6px 12px)', border:'1px dashed rgba(251,146,60,0.7)', display:'flex', alignItems:'center', paddingLeft:6, overflow:'hidden', zIndex:2, pointerEvents:'auto' }}>
                              {inceput && <span style={{ fontSize:11, fontWeight:700, color:'#FDBA74', whiteSpace:'nowrap' }}>🔒 {b.nume}</span>}
                            </div>
                          )
                        })()}

                        {/* Coada rezervare cross-luna: checkout exact pe ziua 1 */}
                        {tail && (()=>{
                          const tailStyle = csR(tail)
                          return (
                            <div data-rez="1"
                              onDoubleClick={e=>dubluClicRez(e,tail)} onClick={e=>{ e.stopPropagation(); if(mobil){ atingeRez(tail,e.clientX,e.clientY); return } if(viewMode==='rez') setTooltip(t=>t?.rez.id===tail.id?null:{rez:tail,x:e.clientX,y:e.clientY}) }}
                              style={{ position:'absolute', top:viewMode==='sume'?4:8, bottom:viewMode==='sume'?4:8, left:0, width:COL_W/2-2, background:tailStyle.fill, borderRadius:'0 6px 6px 0', display:'flex', alignItems:'center', justifyContent:'flex-end', paddingRight:4, overflow:'hidden', cursor:'pointer', zIndex:4, opacity:0.7 }}
                              onMouseEnter={e=>{ if(mobil) return; e.currentTarget.style.filter='brightness(1.2)'; setHover({rez:tail,x:e.clientX,y:e.clientY}) }}
                              onMouseMove={e=>{ if(!mobil) setHover({rez:tail,x:e.clientX,y:e.clientY}) }}
                              onMouseLeave={e=>{ e.currentTarget.style.filter=''; setHover(h=>h?.rez.id===tail.id?null:h) }}>
                              <span style={{ fontSize:9, color:tailStyle.text, whiteSpace:'nowrap' }}>CO</span>
                            </div>
                          )
                        })()}
                        {isT && <div style={{ position:'absolute', top:0, bottom:0, left:'50%', width:2, background:'rgba(74,222,128,0.5)', zIndex:10, pointerEvents:'none' }}/>}
                        {isWk && !isT && <div style={{ position:'absolute', top:0, bottom:0, left:0, width:1, background:'rgba(107,142,255,0.15)', zIndex:3, pointerEvents:'none' }}/>}
                        {selectedDay===d && <div style={{ position:'absolute', top:0, bottom:0, left:0, right:0, background:'rgba(123,200,255,0.07)', borderLeft:'2px solid rgba(123,200,255,0.5)', zIndex:8, pointerEvents:'none' }}/>}
                        {inPerioada(ds) && <div data-perioada-celula style={{ position:'absolute', top:0, bottom:0, left:0, right:0, background:'rgba(167,139,250,0.10)', zIndex:7, pointerEvents:'none' }}/>}
                      </div>
                    )
                  })}

                  {/* Coloana TOTAL per apartament (doar modul Sume) */}
                  {viewMode==='sume'&&(()=>{
                    const aptRez=rez.filter(r=>r.apartament?.id===apt.id)
                    const total=Math.round(aptRez.reduce((s,r)=>s+proRataMonth(r,year,month),0))
                    const totalNet=Math.round(aptRez.reduce((s,r)=>s+netAprox(proRataMonth(r,year,month),r.canal),0))
                    const areaPlatf=aptRez.some(r=>esteplatforma(r.canal))
                    return(
                      <div style={{ width:90,flexShrink:0,height:ROW_H,display:'flex',flexDirection:'column',alignItems:'flex-end',justifyContent:'center',paddingRight:12,borderLeft:'1px solid rgba(74,222,128,0.2)',background:'rgba(74,222,128,0.04)',gap:1 }}>
                        <span style={{ fontFamily:'monospace',fontSize:13,fontWeight:700,color:'#4ADE80' }}>{total.toLocaleString('ro-RO')}</span>
                        {areaPlatf&&<span style={{ fontFamily:'monospace',fontSize:10,fontWeight:600,color:'rgba(253,224,71,0.75)' }}>≈{totalNet.toLocaleString('ro-RO')}</span>}
                      </div>
                    )
                  })()}
                </div>
              )
            })}

            {/* Rând total general (modul Sume) */}
            {viewMode==='sume'&&!loading&&(()=>{
              const grandTotal=Math.round(rez.reduce((s,r)=>s+proRataMonth(r,year,month),0))
              const grandNet=Math.round(rez.reduce((s,r)=>s+netAprox(proRataMonth(r,year,month),r.canal),0))
              return(
                <div style={{ display:'flex',borderTop:'2px solid rgba(74,222,128,0.3)',background:'rgba(74,222,128,0.05)',position:'sticky',bottom:0,zIndex:6 }}>
                  <div style={{ width:LABEL_W,flexShrink:0,height:44,display:'flex',alignItems:'center',padding:'0 14px',position:'sticky',left:0,background:'rgba(8,18,36,0.98)',borderRight:'1px solid rgba(74,222,128,0.2)' }}>
                    <span style={{ fontSize:11,fontWeight:700,color:'rgba(74,222,128,0.8)',textTransform:'uppercase',letterSpacing:'.08em' }}>TOTAL LUNĂ</span>
                  </div>
                  <div style={{ flex:1 }}/>
                  <div style={{ width:90,flexShrink:0,height:44,display:'flex',flexDirection:'column',alignItems:'flex-end',justifyContent:'center',paddingRight:12,borderLeft:'1px solid rgba(74,222,128,0.3)',gap:1 }}>
                    <span style={{ fontFamily:'monospace',fontSize:15,fontWeight:700,color:'#4ADE80' }}>{grandTotal.toLocaleString('ro-RO')}</span>
                    {grandNet!==grandTotal&&<span style={{ fontFamily:'monospace',fontSize:11,fontWeight:600,color:'rgba(253,224,71,0.8)' }}>≈{grandNet.toLocaleString('ro-RO')} net</span>}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>

        {/* ── Panel lateral ── */}
        {/* Info pe zi = panou lateral; Rezervare noua = popup centrat peste calendar (cerut direct:
            "mai in stanga, mai mult ca pop up decat ca zona prestabilita") */}
        {panel && (
          <div style={panel==='new'||panel==='mentenanta'
              ? { position:'fixed', inset:0, zIndex:60, display:'flex', alignItems:'center', justifyContent:'center', padding:16, background:'rgba(4,10,20,0.62)', backdropFilter:'blur(6px)', WebkitBackdropFilter:'blur(6px)' }
              : { width:260, flexShrink:0, borderLeft:'1px solid rgba(159,215,255,0.1)', background:'rgba(8,18,36,0.95)', overflowY:'auto', display:'flex', flexDirection:'column' }}
            onMouseUp={()=>setIsDragging(false)}
            onClick={e=>{ if((panel==='new'||panel==='mentenanta') && e.target===e.currentTarget){ setPanel(null); setMentForm(null); clearSel() } }}>

            {/* ── PANEL: Zi info ── */}
            {panel==='info' && panelDay && dayInfoApts && (
              <div style={{ padding:'16px 14px', flex:1 }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
                  <div>
                    <div style={{ fontSize:14,fontWeight:700,color:'#7BC8FF' }}>{new Date(year,month,panelDay).getDate()} {MONTHS[new Date(year,month,panelDay).getMonth()]} {new Date(year,month,panelDay).getFullYear()}</div>
                    <div style={{ fontSize:11,color:'rgba(159,215,255,0.4)',marginTop:2 }}>{DAYS_RO[getDow(year,month,panelDay)]}</div>
                  </div>
                  <button onClick={()=>setPanel(null)} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex' }}><X size={15}/></button>
                </div>

                {dayInfoApts.free.length>0&&<>
                  <div style={{ fontSize:10,fontWeight:700,color:'#4ADE80',textTransform:'uppercase',letterSpacing:'.08em',marginBottom:8 }}>Disponibile — {dayInfoApts.free.length}</div>
                  {dayInfoApts.free.map(a=>(
                    <div key={a.id} style={{ display:'flex',alignItems:'center',gap:7,padding:'8px 10px',borderRadius:8,background:'rgba(74,222,128,0.07)',border:'1px solid rgba(74,222,128,0.15)',marginBottom:5,cursor:'pointer' }}
                      onClick={()=>openNewRez(a.id,panelDay,panelDay)}>
                      {a.nota&&<span style={{ fontSize:10,fontWeight:700,color:'#4DA3FF',background:'rgba(77,163,255,0.15)',padding:'2px 6px',borderRadius:4,flexShrink:0,fontFamily:'monospace' }}>{a.nota}</span>}
                      <span style={{ fontSize:12,color:'rgba(214,228,244,0.85)',flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>{a.nume}</span>
                      <Plus size={12} color="rgba(74,222,128,0.6)"/>
                    </div>
                  ))}
                </>}

                {dayInfoApts.busy.length>0&&<>
                  <div style={{ fontSize:10,fontWeight:700,color:'#F87171',textTransform:'uppercase',letterSpacing:'.08em',marginBottom:8,marginTop:dayInfoApts.free.length?14:0 }}>Ocupate — {dayInfoApts.busy.length}</div>
                  {dayInfoApts.busy.map(({apt,r})=>{
                    const phone=r.telefon_client||''
                    return(
                      <div key={apt.id} style={{ padding:'10px',borderRadius:8,background:`${csR(r).bg}22`,border:`1px solid ${csR(r).bg}55`,marginBottom:7 }}>
                        <div style={{ display:'flex',alignItems:'center',gap:6,marginBottom:4 }}>
                          {apt.nota&&<span style={{ fontSize:10,fontWeight:700,color:'#4DA3FF',background:'rgba(77,163,255,0.15)',padding:'2px 6px',borderRadius:4,fontFamily:'monospace' }}>{apt.nota}</span>}
                          <span style={{ fontSize:12,color:'rgba(214,228,244,0.8)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' }}>{apt.nume}</span>
                        </div>
                        <div style={{ fontSize:13,fontWeight:600,color:'#fff',marginBottom:3 }}>{r.nume_client}{firme[r.id]&&<span style={{ fontWeight:500,color:'#93C5FD' }}> · 🏢 {firme[r.id]}</span>}</div>
                        <div style={{ fontSize:10,color:'rgba(159,215,255,0.4)',marginBottom:phone?7:0 }}>CI: {r.data_checkin?.slice(5)} · CO: {r.data_checkout?.slice(5)}{r.nr_persoane?` · 👥 ${r.nr_persoane}`:''}</div>
                        {phone&&<a href={`https://wa.me/${phone.replace(/\D/g,'')}`} target="_blank" rel="noreferrer"
                          style={{ display:'inline-flex',alignItems:'center',gap:5,fontSize:11,fontWeight:600,color:'#4ADE80',textDecoration:'none',background:'rgba(74,222,128,0.1)',border:'1px solid rgba(74,222,128,0.25)',padding:'4px 9px',borderRadius:6 }}>
                          <MessageCircle size={11}/>{phone}
                        </a>}
                      </div>
                    )
                  })}
                </>}
              </div>
            )}

            {/* ── PANEL: Rezervare nouă ── */}
            {panel==='mentenanta' && mentForm && (()=>{
              const aptM=apts.find(a=>a.id===mentForm.aptId)
              const nopti=mentForm.pana_la>=mentForm.de_la ? nightsBetween(mentForm.de_la,mentForm.pana_la)+1 : 0
              const supr=rezSuprapuse(mentForm.aptId, mentForm.de_la, mentForm.pana_la)
              const lbl={ fontSize:11,color:'rgba(159,215,255,0.55)',marginBottom:4,display:'block' } as const
              const temp=mentForm.tip==='temporar'
              const expira=new Date(Date.now()+mentForm.ore*3600000)
              return (
              <div data-panou-mentenanta data-tip={mentForm.tip} style={{ padding:'20px 22px', width:440, maxWidth:'100%', maxHeight:'92vh', overflowY:'auto', display:'flex', flexDirection:'column', gap:12, background:'#0D1A2B', border:`1px solid ${temp?'rgba(251,191,36,0.4)':'rgba(248,113,113,0.35)'}`, borderRadius:16, boxShadow:'0 30px 80px rgba(0,0,0,0.6)' }}>
                <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10 }}>
                  <div>
                    <div style={{ fontSize:15,fontWeight:700,color:temp?'#FCD34D':'#FCA5A5' }}>{temp?'⏳ Ține zilele temporar':'🔧 Blocare pentru mentenanță'}</div>
                    <div style={{ fontSize:12,color:'rgba(214,228,244,0.7)',marginTop:3 }}>{aptM?.nota?`${aptM.nota} · `:''}{aptM?.nume||'—'}</div>
                  </div>
                  <button onClick={()=>{ setPanel(null); setMentForm(null); clearSel() }} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex' }}><X size={15}/></button>
                </div>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
                  <label><span style={lbl}>Prima noapte</span><input data-ment-de type="date" value={mentForm.de_la} onChange={e=>setMentForm(f=>f&&{...f,de_la:e.target.value})} style={{ width:'100%',colorScheme:'dark' }}/></label>
                  <label><span style={lbl}>Ultima noapte</span><input data-ment-pana type="date" value={mentForm.pana_la} min={mentForm.de_la} onChange={e=>setMentForm(f=>f&&{...f,pana_la:e.target.value})} style={{ width:'100%',colorScheme:'dark' }}/></label>
                </div>
                {temp ? <>
                  <div>
                    <span style={lbl}>Cât timp le ții? Apoi se eliberează singure</span>
                    <div style={{ display:'flex',gap:6,flexWrap:'wrap' as const }}>
                      {DURATE_TEMPORARE.map(o=><button key={o} type="button" data-hold-ore={o} onClick={()=>setMentForm(f=>f&&{...f,ore:o})} style={{ padding:'7px 11px',borderRadius:8,fontSize:12.5,fontWeight:700,cursor:'pointer',border:`1px solid ${mentForm.ore===o?'rgba(251,191,36,0.8)':'rgba(159,215,255,0.2)'}`,background:mentForm.ore===o?'rgba(245,158,11,0.2)':'transparent',color:mentForm.ore===o?'#FDE68A':'rgba(214,228,244,0.75)' }}>{o<24?`${o} ${o===1?'oră':'ore'}`:`${o/24} ${o===24?'zi':'zile'}`}</button>)}
                      {/* alt număr de ore (Update 316, cerut direct: „rezervări limitate ca timp, ex. 4 ore, și să setăm asta”) */}
                      <label style={{ display:'inline-flex',alignItems:'center',gap:5,fontSize:12,color:'rgba(214,228,244,0.7)' }}>sau
                        <input data-hold-ore-alt type="number" min={1} max={720} inputMode="numeric" value={DURATE_TEMPORARE.includes(mentForm.ore)?'':String(mentForm.ore||'')} placeholder="ore" onChange={e=>{ const v=Math.round(Number(e.target.value)); setMentForm(f=>f&&{...f,ore:v>0?Math.min(720,v):0}) }} style={{ width:64,padding:'6px 8px',fontSize:12.5 }}/> ore</label>
                    </div>
                    <div style={{ fontSize:12,color:'rgba(214,228,244,0.6)',marginTop:6 }}>{nopti>0?`${nopti} ${nopti===1?'noapte ținută':'nopți ținute'} până ${expira.toLocaleDateString('ro-RO',{weekday:'short',day:'numeric',month:'short'})} la ${expira.toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})} — apoi locația e din nou disponibilă.`:'—'}</div>
                  </div>
                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
                    <label><span style={lbl}>Pentru cine (opțional)</span><input data-hold-client value={mentForm.client} onChange={e=>setMentForm(f=>f&&{...f,client:e.target.value})} placeholder="ex. Ion Popescu" style={{ width:'100%' }}/></label>
                    <label><span style={lbl}>Telefon (opțional)</span><input data-hold-telefon value={mentForm.telefon} onChange={e=>setMentForm(f=>f&&{...f,telefon:e.target.value})} placeholder="+40…" style={{ width:'100%' }}/></label>
                  </div>
                </> : <div style={{ fontSize:12,color:'rgba(214,228,244,0.6)' }}>{nopti>0?`${nopti} ${nopti===1?'noapte blocată':'nopți blocate'} · liber din nou din ${isoDate(+mentForm.pana_la.slice(0,4),+mentForm.pana_la.slice(5,7)-1,+mentForm.pana_la.slice(8,10)+1).split('-').reverse().join('.')} (sau mai devreme, la „Mentenanță rezolvată”)`:'—'}</div>}
                <label><span style={lbl}>{temp?'Notă (opțional — ex. așteaptă confirmarea soției, revine diseară)':'Informații (ce e de reparat, cine vine, piese, cost…)'}</span>
                  <textarea data-ment-nota value={mentForm.nota} onChange={e=>setMentForm(f=>f&&{...f,nota:e.target.value})} rows={temp?2:4} placeholder={temp?'ex. revine până diseară cu confirmarea':'ex. Țeavă spartă la baie - vine instalatorul joi la 10'} style={{ width:'100%',resize:'vertical',fontSize:13 }}/></label>
                {supr.length>0 && <div data-ment-suprapus style={{ fontSize:12,color:'#FCD34D',padding:'8px 10px',borderRadius:8,background:'rgba(245,158,11,0.08)',border:'1px solid rgba(245,158,11,0.3)' }}>⚠ În aceste zile există {supr.length===1?'o rezervare':`${supr.length} rezervări`}: {supr.map(r=>`${r.nume_client} (${r.data_checkin.slice(8,10)}.${r.data_checkin.slice(5,7)}–${r.data_checkout.slice(8,10)}.${r.data_checkout.slice(5,7)})`).join(', ')}. Blocarea nu le anulează.</div>}
                <div style={{ fontSize:11.5,color:'rgba(159,215,255,0.5)',lineHeight:1.45 }}>{temp?'Zilele apar ocupate în calendar și pentru alte oferte; ofertele prin link pentru client merg în continuare. ':''}Pe Booking / Airbnb blocarea pleacă automat prin 5starDesk când PMS Connect trece din test în activ{temp?' (și se deblochează singură la expirare)':''}. Până atunci, blochează zilele și în 5starDesk.</div>
                {mentEroare && <div style={{ fontSize:12,color:'#F87171' }}>{mentEroare}</div>}
                <div style={{ display:'flex',gap:8 }}>
                  <button type="button" onClick={()=>{ setPanel('new'); setMentForm(null) }} style={{ flex:1,padding:'10px',borderRadius:8,border:'1px solid rgba(159,215,255,0.2)',background:'transparent',color:'rgba(214,228,244,0.75)',fontSize:13,cursor:'pointer' }}>← Rezervare</button>
                  <button type="button" data-ment-salveaza disabled={mentSalvez||nopti<=0} onClick={salveazaMentenanta} style={{ flex:2,padding:'10px',borderRadius:8,border:'none',background:temp?'linear-gradient(135deg,#D97706,#B45309)':'linear-gradient(135deg,#DC2626,#B91C1C)',color:'#fff',fontSize:13,fontWeight:700,cursor:'pointer',opacity:mentSalvez||nopti<=0?0.6:1 }}>{mentSalvez?'Se salvează…':temp?`⏳ Ține ${mentForm.ore<24?`${mentForm.ore} ${mentForm.ore===1?'oră':'ore'}`:`${mentForm.ore/24} ${mentForm.ore===24?'zi':'zile'}`}`:'🔧 Blochează pentru mentenanță'}</button>
                </div>
              </div>
            )})()}

            {panel==='new' && (
              <div style={{ padding:'20px 22px', width:480, maxWidth:'100%', maxHeight:'92vh', overflowY:'auto', display:'flex', flexDirection:'column', background:'#0D1A2B', border:'1px solid rgba(167,139,250,0.3)', borderRadius:16, boxShadow:'0 30px 80px rgba(0,0,0,0.55)', animation:'fadeIn .16s ease' }}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
                  <div>
                    <div style={{ fontSize:14,fontWeight:700,color:'#A78BFA' }}>Rezervare nouă</div>
                    <div style={{ fontSize:11,color:'rgba(159,215,255,0.4)',marginTop:2 }}>Canal intern — nu se sincronizează</div>
                  </div>
                  <button onClick={()=>{ setPanel(null); clearSel() }} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex' }}><X size={15}/></button>
                </div>

                {/* aceleasi zile selectate -> blocare pentru mentenanta in loc de rezervare */}
                <button type="button" data-spre-mentenanta onClick={()=>deschideMentenanta('mentenanta')}
                  style={{ marginBottom:12,width:'100%',padding:'9px',borderRadius:8,border:'1px solid rgba(248,113,113,0.4)',background:'rgba(239,68,68,0.08)',color:'#FCA5A5',fontSize:12.5,fontWeight:700,cursor:'pointer' }}>
                  🔧 Blochează aceste zile pentru mentenanță
                </button>
                {/* zilele tinute pentru o posibila rezervare, cu timp limitat - se elibereaza singure la expirare */}
                {!holdConvertit && <button type="button" data-spre-temporar onClick={()=>deschideMentenanta('temporar')}
                  style={{ marginTop:-4,marginBottom:12,width:'100%',padding:'9px',borderRadius:8,border:'1px solid rgba(251,191,36,0.45)',background:'rgba(245,158,11,0.08)',color:'#FCD34D',fontSize:12.5,fontWeight:700,cursor:'pointer' }}>
                  ⏳ Ține zilele temporar (posibilă rezervare)
                </button>}
                {(()=>{ if(!newRez.aptId||!newRez.checkin||!newRez.checkout) return null
                  const ultima=isoDate(+newRez.checkout.slice(0,4),+newRez.checkout.slice(5,7)-1,+newRez.checkout.slice(8,10)-1)
                  const h=mentActiveLista.filter(m=>m.apt===newRez.aptId&&m.id!==holdConvertit&&m.de_la<=ultima&&m.pana_la>=newRez.checkin)
                  return h.length?<div data-avert-blocare style={{ marginBottom:12,fontSize:12,color:'#FCD34D',padding:'8px 10px',borderRadius:8,background:'rgba(245,158,11,0.08)',border:'1px solid rgba(245,158,11,0.3)' }}>⚠ {h.map(m=>eTemporara(m)?`Zile ținute temporar${m.client?` pentru ${m.client}`:''} (expiră în ${ramas(m.expira_la||'',acum)})`:`Mentenanță ${m.de_la.slice(8,10)}.${m.de_la.slice(5,7)}–${m.pana_la.slice(8,10)}.${m.pana_la.slice(5,7)}`).join('; ')} în aceste zile.</div>:null })()}
                {holdConvertit && <div data-din-temporar style={{ marginBottom:12,fontSize:12,color:'#FDE68A',padding:'8px 10px',borderRadius:8,background:'rgba(245,158,11,0.08)',border:'1px solid rgba(245,158,11,0.3)' }}>⏳ Din zilele ținute temporar — la salvare blocarea se eliberează și rămâne rezervarea.</div>}

                {/* Import din screenshot (Airbnb/Booking) */}
                <div style={{ marginBottom:14,padding:'10px',borderRadius:9,border:'1px dashed rgba(167,139,250,0.35)',background:'rgba(167,139,250,0.05)' }}>
                  <input ref={rezScanRef} type="file" accept="image/*" multiple onChange={e=>{ const f=Array.from(e.target.files||[]); e.target.value=''; if(f.length) scanRezervare(f) }} style={{ display:'none' }}/>
                  {rezCapturi.length
                    ? <div style={{ position:'relative',borderRadius:8,overflow:'hidden',border:'1px solid rgba(167,139,250,0.3)',background:'rgba(0,0,0,0.3)',padding:6 }}>
                        <div style={{ display:'flex',gap:6,overflowX:'auto' }}>
                          {rezCapturi.map((c,i)=>(
                            <div key={c.url} data-captura style={{ position:'relative',flexShrink:0,width:52,height:92,borderRadius:6,overflow:'hidden',border:'1px solid rgba(167,139,250,0.35)' }}>
                              <img src={c.url} alt={`Captura ${i+1}`} style={{ width:'100%',height:'100%',objectFit:'cover',objectPosition:'top',display:'block' }}/>
                              <button onClick={()=>scanRezervare([], rezCapturi.filter((_,j)=>j!==i))} disabled={scanningRez} title="Scoate captura" style={{ position:'absolute',top:2,right:2,width:16,height:16,borderRadius:8,border:'none',background:'rgba(0,0,0,0.65)',color:'#fff',fontSize:10,lineHeight:'16px',padding:0,cursor:'pointer' }}>×</button>
                            </div>
                          ))}
                          {rezCapturi.length < MAX_CAPTURI && <button onClick={()=>rezScanRef.current?.click()} disabled={scanningRez} title="Adaugă încă o captură a aceleiași rezervări"
                            style={{ flexShrink:0,width:52,height:92,borderRadius:6,border:'1px dashed rgba(167,139,250,0.5)',background:'transparent',color:'#C4B5FD',fontSize:20,cursor:'pointer' }}>＋</button>}
                        </div>
                        {scanningRez && (
                          <div style={{ position:'absolute',inset:0,background:'rgba(0,0,0,0.55)',display:'flex',alignItems:'center',justifyContent:'center',gap:7,color:'#fff',fontSize:12,fontWeight:600 }}>
                            <Loader size={14} style={{ animation:'spin 1s linear infinite' }}/>Se citește...
                          </div>
                        )}
                        <button onClick={()=>{setRezCapturi([]);setRezScanError(null);setRezScanApt(null)}} style={{ position:'absolute',top:4,right:4,background:'rgba(0,0,0,0.6)',border:'none',borderRadius:4,color:'#fff',cursor:'pointer',padding:'2px 6px',fontSize:10 }}>✕</button>
                      </div>
                    : <button onClick={()=>rezScanRef.current?.click()}
                        style={{ width:'100%',padding:'9px',borderRadius:7,border:'none',background:'transparent',color:'rgba(167,139,250,0.75)',fontSize:12,fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:7 }}>
                        📸 Importă din screenshot-uri (Airbnb/Booking — poți pune mai multe)
                      </button>
                  }
                  {rezScanError && <div style={{ fontSize:11,color:'#F87171',marginTop:6 }}>{rezScanError}</div>}
                  {rezScanApt && <div style={{ fontSize:11,color:rezScanApt.startsWith('✓')?'#4ADE80':'#FCD34D',marginTop:6 }}>{rezScanApt}</div>}
                  {rezCapturi.length>0 && <div style={{ fontSize:10.5,color:'#C4B5FD',marginTop:5 }}>{rezCapturi.length===1?'1 captură':`${rezCapturi.length} capturi citite împreună`} · ＋ pentru încă o secțiune a rezervării (telefon, sumă…)</div>}
                  {!rezCapturi.length && <div style={{ fontSize:10,color:'rgba(159,215,255,0.3)',marginTop:5,textAlign:'center' }}>Completează automat câmpurile de mai jos — verifică înainte de salvare</div>}
                </div>

                {/* Apartament */}
                <div style={{ marginBottom:10 }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Apartament</div>
                  {/* key: când apartamentele se încarcă după deschiderea panoului (venit din Calculator preț), lista reafișează apartamentul ales */}
                  <select key={apts.length} data-rez-noua-apt value={newRez.aptId} onChange={e=>setNewRez({...newRez,aptId:e.target.value})}
                    style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}>
                    <option value="">— Alege apartament —</option>
                    {apts.map(a=><option key={a.id} value={a.id}>{a.nota?`${a.nota} · `:''}{a.nume}</option>)}
                  </select>
                </div>

                {/* Update 396: rezervare combinată - același client, se mută în alt apartament; câte o rezervare pe nopțile fiecăruia */}
                {!grup.length && <div data-comb style={{ marginBottom:10 }}>
                  {comb.length>0 && <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>🔗 Combinată · se mută în alt apartament din ziua aleasă</div>}
                  {comb.map((m,i)=>{
                    const set=(p:Partial<{aptId:string;de:string}>)=>setComb(l=>l.map((x,j)=>j===i?{...x,...p}:x))
                    const seg=combSegs[i+1], oc=seg&&seg.aptId&&seg.checkout>seg.checkin&&ocupatIn(seg.aptId,seg.checkin,seg.checkout)
                    const prev=i?comb[i-1].aptId:newRez.aptId
                    return (
                      <div key={i} data-comb-linie={i} style={{ marginBottom:6 }}>
                        <div style={{ display:'grid',gridTemplateColumns:'auto minmax(0,1fr) 128px 26px',gap:4,alignItems:'center' }}>
                          <span style={{ fontSize:11.5,color:'#C4B5FD',fontWeight:700 }}>apoi</span>
                          <select data-comb-apt value={m.aptId} onChange={e=>set({aptId:e.target.value})} style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:`1px solid ${oc?'rgba(248,113,113,0.6)':'rgba(100,160,255,0.2)'}`,borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 6px',outline:'none' }}>
                            <option value="">— Apartament —</option>
                            {apts.filter(a=>a.id!==prev).map(a=><option key={a.id} value={a.id}>{a.nota?`${a.nota} · `:''}{a.nume}</option>)}
                          </select>
                          <input data-comb-de type="date" value={m.de} min={i?comb[i-1].de:newRez.checkin} max={newRez.checkout} onChange={e=>set({de:e.target.value})} title="Ziua mutării (check-out din apartamentul anterior, check-in aici)"
                            style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'6px 6px',outline:'none',colorScheme:'dark' }}/>
                          <button type="button" aria-label="Scoate apartamentul" onClick={()=>setComb(l=>l.filter((_,j)=>j!==i))} style={{ background:'transparent',border:'1px solid rgba(159,215,255,0.15)',borderRadius:8,color:'rgba(214,228,244,0.6)',cursor:'pointer',fontSize:13,height:30 }}>✕</button>
                        </div>
                        {oc && <div style={{ fontSize:11,color:'#F87171',marginTop:3 }}>⚠ Ocupat în nopțile lui</div>}
                      </div>
                    )
                  })}
                  <button type="button" data-comb-adauga onClick={()=>setComb(l=>{
                      const de0=l.length?l[l.length-1].de:newRez.checkin, n=newRez.checkout&&de0?noptiSeg(de0,newRez.checkout):0
                      const d=new Date((de0||newRez.checkin)+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+Math.max(1,Math.floor(n/2)))
                      return [...l,{ aptId:'', de:newRez.checkin?d.toISOString().slice(0,10):'' }] })}
                    style={{ width:'100%',padding:'7px',borderRadius:8,border:'1px dashed rgba(56,189,248,0.35)',background:'rgba(56,189,248,0.05)',color:'#7DD3FC',fontSize:12,fontWeight:600,cursor:'pointer' }}>
                    🔗 ＋ {comb.length?'Încă o mutare':'Rezervare combinată — continuă în alt apartament'}
                  </button>
                </div>}

                {/* Rezervare de grup: inca un apartament, cu suma si persoanele lui */}
                <div data-grup style={{ marginBottom:10 }}>
                  {grup.length>0 && <>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>👥 Grup · oaspete pe fiecare apartament (primește datele de acces)</div>
                    <div data-grup-linie="0" style={{ marginBottom:8 }}>
                      <div style={{ fontSize:12,fontWeight:700,color:'#C4B5FD',marginBottom:3 }}>{apts.find(a=>a.id===newRez.aptId)?.nota||apts.find(a=>a.id===newRez.aptId)?.nume||'Primul apartament'} <span style={{ fontWeight:500,color:'rgba(159,215,255,0.45)' }}>· prețul și persoanele mai jos</span></div>
                      {campOaspete(oaspete0.oaspete, oaspete0.telefon, p=>setOaspete0(o=>({...o,...p})))}
                    </div>
                  </>}
                  {grup.map((g,i)=>{
                    const oc=g.aptId&&newRez.checkin&&newRez.checkout&&ocupatIn(g.aptId,newRez.checkin,newRez.checkout)
                    const set=(p:Partial<GrupLinie>)=>setGrup(l=>l.map((x,j)=>j===i?{...x,...p}:x))
                    return (
                      <div key={i} data-grup-linie={i} style={{ marginBottom:6 }}>
                        <div style={{ display:'grid',gridTemplateColumns:'minmax(0,1fr) 74px 50px 26px',gap:4 }}>
                          <select value={g.aptId} onChange={e=>set({aptId:e.target.value})} style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:`1px solid ${oc?'rgba(248,113,113,0.6)':'rgba(100,160,255,0.2)'}`,borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 6px',outline:'none' }}>
                            <option value="">— Apartament —</option>
                            {apts.filter(a=>a.id!==newRez.aptId).map(a=><option key={a.id} value={a.id}>{a.nota?`${a.nota} · `:''}{a.nume}</option>)}
                          </select>
                          <input type="number" min={0} value={g.pret} onChange={e=>set({pret:e.target.value})} placeholder={`Preț ${newRez.moneda}`} title="Prețul pentru acest apartament"
                            style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 6px',outline:'none' }}/>
                          <input type="number" min={1} value={g.persoane} onChange={e=>set({persoane:e.target.value})} placeholder="pers." title="Persoane în acest apartament"
                            style={{ minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12.5,padding:'7px 6px',outline:'none' }}/>
                          <button type="button" aria-label="Scoate din grup" onClick={()=>setGrup(l=>l.filter((_,j)=>j!==i))} style={{ background:'transparent',border:'1px solid rgba(159,215,255,0.15)',borderRadius:8,color:'rgba(214,228,244,0.6)',cursor:'pointer',fontSize:13 }}>✕</button>
                        </div>
                        {campOaspete(g.oaspete||'', g.telefon||'', p=>set(p))}
                        {oc && <div style={{ fontSize:11,color:'#F87171',marginTop:3 }}>⚠ Ocupat în perioada aleasă</div>}
                      </div>
                    )
                  })}
                  {!comb.length && <button type="button" data-grup-adauga onClick={()=>setGrup(l=>[...l,{aptId:'',pret:'',persoane:''}])}
                    style={{ width:'100%',padding:'7px',borderRadius:8,border:'1px dashed rgba(167,139,250,0.35)',background:'rgba(124,58,237,0.05)',color:'#C4B5FD',fontSize:12,fontWeight:600,cursor:'pointer' }}>
                    👥 ＋ {grup.length?'Încă un apartament':'Rezervare de grup — adaugă alt apartament'}
                  </button>}
                </div>

                {/* Perioada */}
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:10 }}>
                  <div>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Check-in</div>
                    <input type="date" value={newRez.checkin} onChange={e=>setNewRez({...newRez,checkin:e.target.value})}
                      style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
                  </div>
                  <div>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Check-out</div>
                    <input type="date" value={newRez.checkout} onChange={e=>setNewRez({...newRez,checkout:e.target.value})}
                      style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
                  </div>
                </div>

                {/* Nopti preview */}
                {newRez.checkin && newRez.checkout && nightsBetween(newRez.checkin,newRez.checkout)>0 && (
                  <div style={{ marginBottom:10,padding:'6px 10px',background:'rgba(124,58,237,0.1)',border:'1px solid rgba(124,58,237,0.25)',borderRadius:7,fontSize:12,color:'#A78BFA',display:'flex',alignItems:'center',gap:6 }}>
                    <span style={{ fontWeight:700 }}>{nightsBetween(newRez.checkin,newRez.checkout)}</span> nopți
                  </div>
                )}
                <div style={{ marginBottom:10 }}><AvertismentNealocate checkin={newRez.checkin} checkout={newRez.checkout} compact/></div>

                {/* Foto buletin */}
                <div style={{ marginBottom:12 }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:6,textTransform:'uppercase',letterSpacing:'.06em' }}>Foto buletin / pașaport (opțional)</div>
                  <input ref={ciRef} type="file" accept="image/*" onChange={e=>e.target.files?.[0]&&scanCI(e.target.files[0])} style={{ display:'none' }}/>
                  {ciPreview
                    ? <div style={{ position:'relative',borderRadius:8,overflow:'hidden',border:'1px solid rgba(124,58,237,0.3)' }}>
                        <img src={ciPreview} alt="CI" style={{ width:'100%',maxHeight:120,objectFit:'contain',background:'rgba(0,0,0,0.4)',display:'block' }}/>
                        {scanningCI && (
                          <div style={{ position:'absolute',inset:0,background:'rgba(0,0,0,0.55)',display:'flex',alignItems:'center',justifyContent:'center',gap:7,color:'#fff',fontSize:12,fontWeight:600 }}>
                            <Loader size={14} style={{ animation:'spin 1s linear infinite' }}/>Se scanează...
                          </div>
                        )}
                        <button onClick={()=>{setCiPreview(null);setCiScanError(null);setCiAct(null);setCiAvert([])}} style={{ position:'absolute',top:4,right:4,background:'rgba(0,0,0,0.6)',border:'none',borderRadius:4,color:'#fff',cursor:'pointer',padding:'2px 6px',fontSize:10 }}>✕</button>
                      </div>
                    : <button onClick={()=>ciRef.current?.click()}
                        style={{ width:'100%',padding:'9px',borderRadius:8,border:'1px dashed rgba(124,58,237,0.3)',background:'rgba(124,58,237,0.05)',color:'rgba(167,139,250,0.6)',fontSize:12,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:7 }}>
                        📷 Fotografiază buletin / pașaport
                      </button>
                  }
                  {ciScanError && <div style={{ fontSize:11,color:'#F87171',marginTop:5 }}>{ciScanError}</div>}
                  {!scanningCI && !ciScanError && newRez.cnp && ciPreview && <div style={{ fontSize:11,color:'#4ADE80',marginTop:5 }}>✓ Date citite din poză — verifică mai jos</div>}
                  {!scanningCI && ciAvert.length > 0 && <div data-ci-avert style={{ fontSize:11,color:'#FCD34D',marginTop:5,display:'flex',flexDirection:'column',gap:2 }}>{ciAvert.map((a,i)=><span key={i}>⚠ {a}</span>)}</div>}
                </div>

                {/* Cauta client existent */}
                <div style={{ marginBottom:10, position:'relative' }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Client existent (opțional)</div>
                  <input value={clientQuery}
                    onChange={e=>{ setClientQuery(e.target.value); setShowClientDropdown(true) }}
                    onFocus={()=>setShowClientDropdown(true)}
                    onBlur={()=>setTimeout(()=>setShowClientDropdown(false),150)}
                    placeholder="Caută după nume sau telefon..."
                    style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
                  {showClientDropdown && clientQuery.trim().length>=2 && (
                    <div style={{ position:'absolute',top:'100%',left:0,right:0,marginTop:4,background:'#101c33',border:'1px solid rgba(100,160,255,0.25)',borderRadius:8,maxHeight:220,overflowY:'auto',zIndex:20,boxShadow:'0 8px 24px rgba(0,0,0,0.4)' }}>
                      {searchingClient && <div style={{ padding:'10px 12px',fontSize:12,color:'rgba(159,215,255,0.4)' }}>Caut...</div>}
                      {!searchingClient && clientResults.length===0 && <div style={{ padding:'10px 12px',fontSize:12,color:'rgba(159,215,255,0.4)' }}>Niciun client găsit</div>}
                      {!searchingClient && clientResults.map((c,i)=>(
                        <button key={c.nume+i} onMouseDown={e=>e.preventDefault()} onClick={()=>pickClient(c)}
                          style={{ display:'block',width:'100%',textAlign:'left',padding:'8px 12px',background:'transparent',border:'none',borderBottom:i<clientResults.length-1?'1px solid rgba(159,215,255,0.06)':'none',cursor:'pointer' }}>
                          <div style={{ fontSize:13,fontWeight:600,color:'#E8F4FF' }}>{c.nume}</div>
                          {c.telefon && <div style={{ fontSize:11,color:'rgba(159,215,255,0.4)' }}>{c.telefon}</div>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Nume */}
                <div style={{ marginBottom:10 }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>{grup.length?'Firmă / client grup *':'Nume client *'}</div>
                  <input value={newRez.nume} onChange={e=>setNewRez({...newRez,nume:e.target.value})} placeholder="ex. Ion Popescu"
                    style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
                </div>

                {/* CNP */}
                {newRez.cnp && (
                  <div style={{ marginBottom:10 }}>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>CNP</div>
                    <input value={newRez.cnp} onChange={e=>setNewRez({...newRez,cnp:e.target.value})} placeholder="1234567890123"
                      style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none',fontFamily:'monospace' }}/>
                  </div>
                )}

                {/* Telefon */}
                <div style={{ marginBottom:10 }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>{grup.length?'Telefon firmă / persoană de contact':'Telefon'}</div>
                  <input value={newRez.telefon} onChange={e=>setNewRez({...newRez,telefon:e.target.value})} placeholder="+40 7xx xxx xxx"
                    style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
                </div>

                {/* Pret + Persoane */}
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:10 }}>
                  <div>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>{grup.length?`Preț ${apts.find(a=>a.id===newRez.aptId)?.nota||'primul apartament'}`:comb.length?'Preț total (se împarte pe nopți)':'Preț total'}</div>
                    <div style={{ display:'flex',gap:4 }}>
                    <input data-rez-noua-pret type="number" value={newRez.pret} onChange={e=>setNewRez({...newRez,pret:e.target.value})} placeholder="0" min={0}
                      style={{ flex:1,minWidth:0,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none',boxSizing:'border-box' }}/>
                    <select data-rez-noua-moneda value={newRez.moneda} onChange={e=>setNewRez({...newRez,moneda:e.target.value})} title="Moneda prețului"
                      style={{ width:66,background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:12,fontWeight:700,padding:'0 4px',outline:'none',colorScheme:'dark' }}>
                      {MONEDE_REZ.map(m=><option key={m} value={m}>{m}</option>)}
                    </select>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>{grup.length?`Persoane ${apts.find(a=>a.id===newRez.aptId)?.nota||''}`:'Persoane'}</div>
                    <input type="number" value={newRez.persoane} onChange={e=>setNewRez({...newRez,persoane:e.target.value})} placeholder="2" min={1}
                      style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none',boxSizing:'border-box' }}/>
                  </div>
                </div>

                {comb.length>0 && combSegs.length>1 && (()=>{ const nn=combSegs.map(x=>noptiSeg(x.checkin,x.checkout)), tot=parseFloat(newRez.pret)||0, sume=imparteTotal(tot,nn), N=nn.reduce((a,b)=>a+b,0), f=(v:number)=>v.toLocaleString('ro-RO',{maximumFractionDigits:2}), zz=(d:string)=>d.split('-').reverse().slice(0,2).join('.')
                  return <div data-comb-total style={{ marginBottom:10,padding:'8px 10px',background:'rgba(56,189,248,0.08)',border:'1px solid rgba(56,189,248,0.28)',borderRadius:7,fontSize:12,color:'#7DD3FC',lineHeight:1.55 }}>
                    {combSegs.map((x,i)=><div key={i} data-comb-seg={i}><b>{etAptId(x.aptId)}</b> · {zz(x.checkin)} → {zz(x.checkout)} · {nn[i]>0?`${nn[i]} ${nn[i]===1?'noapte':'nopți'}`:'—'}{tot>0&&nn[i]>0?<> · <b>{f(sume[i])} {newRez.moneda}</b></>:null}</div>)}
                    <div style={{ marginTop:3,paddingTop:3,borderTop:'1px solid rgba(56,189,248,0.2)' }}>🔗 Total <b>{tot>0?`${f(tot)} ${newRez.moneda}`:'—'}</b> · {N} nopți{tot>0&&N>0?` · ${f(Math.round(tot/N*100)/100)} ${newRez.moneda} / noapte`:''}</div>
                    {combProbleme() && <div style={{ color:'#FCA5A5',marginTop:3 }}>⚠ {combProbleme()}</div>}
                  </div> })()}
                {grup.length>0 && (()=>{ const t=[newRez.pret,...grup.map(g=>g.pret)].reduce((x,v)=>x+(parseFloat(v)||0),0), p=[newRez.persoane,...grup.map(g=>g.persoane)].reduce((x,v)=>x+(parseInt(v)||0),0)
                  return <div data-grup-total style={{ marginBottom:10,padding:'7px 10px',background:'rgba(124,58,237,0.1)',border:'1px solid rgba(124,58,237,0.25)',borderRadius:7,fontSize:12,color:'#C4B5FD' }}>👥 Grup: <b>{grup.length+1} apartamente</b> · total <b>{t.toLocaleString('ro-RO')} {newRez.moneda}</b>{p?` · ${p} persoane`:''}</div> })()}

                {/* Notite */}
                <div style={{ marginBottom:20 }}>
                  <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Notițe (opțional)</div>
                  <textarea value={newRez.notite} onChange={e=>setNewRez({...newRez,notite:e.target.value})} placeholder="ex. plată cash la sosire, alocă parcare..." rows={3}
                    style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none',resize:'vertical',fontFamily:'inherit',boxSizing:'border-box' }}/>
                </div>

                <button data-oferta-din-rez onClick={()=>setOferta({ aptId:newRez.aptId, checkin:newRez.checkin, checkout:newRez.checkout, total:newRez.pret, moneda:newRez.moneda, persoane:newRez.persoane, nume:newRez.nume, telefon:newRez.telefon })}
                  style={{ width:'100%',padding:'9px',marginBottom:8,borderRadius:10,border:'1px solid rgba(56,189,248,0.4)',background:'rgba(56,189,248,0.08)',color:'#7DD3FC',fontSize:13,fontWeight:700,cursor:'pointer' }}>🔗 Trimite ofertă prin link — clientul completează datele</button>
                {ocupatAvert && ocupatAvert.cheie===cheieAvert && !saveOk && (
                  <div data-rez-ocupat style={{ marginBottom:8,padding:'9px 11px',background:'rgba(251,191,36,0.08)',border:'1px solid rgba(251,191,36,0.35)',borderRadius:8,fontSize:12,color:'#FCD34D',lineHeight:1.45 }}>
                    ⚠ {ocupatAvert.text}. Salvezi totuși o a doua rezervare peste ea?
                    <div style={{ display:'flex',gap:8,marginTop:8 }}>
                      <button type="button" onClick={()=>setOcupatAvert(null)} style={{ flex:1,padding:'7px',borderRadius:8,border:'1px solid rgba(255,255,255,0.15)',background:'transparent',color:'rgba(214,228,244,0.8)',fontSize:12,fontWeight:600,cursor:'pointer' }}>Renunț</button>
                      <button type="button" data-rez-ocupat-forteaza disabled={saving} onClick={()=>void saveRez(true)} style={{ flex:1,padding:'7px',borderRadius:8,border:'none',background:'rgba(251,191,36,0.75)',color:'#1a1205',fontSize:12,fontWeight:700,cursor:'pointer' }}>Salvează totuși</button>
                    </div>
                  </div>
                )}
                <button data-rez-salveaza onClick={()=>void saveRez()} disabled={saving || saveOk || !newRez.aptId || !newRez.nume || !newRez.checkin || !newRez.checkout || !!grupProbleme() || !!combProbleme()}
                  style={{ width:'100%',padding:'11px',borderRadius:10,border:'none',background:saveOk?'rgba(74,222,128,0.8)':'rgba(124,58,237,0.8)',color:'#fff',fontSize:14,fontWeight:700,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:8,transition:'all .2s',opacity:(!newRez.aptId||!newRez.nume||!newRez.checkin||!newRez.checkout)&&!saving?0.5:1 }}>
                  {saving ? <Loader size={16} style={{ animation:'spin 1s linear infinite' }}/> : saveOk ? <><Check size={16}/>Salvat!</> : <><Plus size={16}/>{grup.length?`Salvează grupul (${grup.length+1} apartamente)`:comb.length?`Salvează rezervarea combinată (${comb.length+1} apartamente)`:'Salvează rezervarea'}</>}
                </button>

                {/* Confirmare dupa salvare */}
                {saveOk && lastNrRez && (
                  <div style={{ marginTop:10, padding:'12px', background:'rgba(74,222,128,0.08)', border:'1px solid rgba(74,222,128,0.3)', borderRadius:10 }}>
                    <div style={{ fontSize:11, color:'rgba(74,222,128,0.6)', marginBottom:4, textTransform:'uppercase', letterSpacing:'.06em' }}>Rezervare salvată</div>
                    <div style={{ fontSize:18, fontWeight:700, color:'#4ADE80', marginBottom:8, fontFamily:'monospace' }}>{lastNrRez}</div>
                    {newRez.telefon && (
                      <a href={waLink(newRez.telefon, `Bună ziua, ${newRez.nume}! 👋

Vă confirmăm rezervarea la *${apts.find(a=>a.id===newRez.aptId)?.nume||'apartament'}*.

📋 *Nr. rezervare:* ${lastNrRez}
📅 *Check-in:* ${newRez.checkin}
📅 *Check-out:* ${newRez.checkout}
🌙 *Nopți:* ${nightsBetween(newRez.checkin,newRez.checkout)}
💰 *Total:* ${newRez.pret||0} ${newRez.moneda||'RON'}

Vă vom trimite detaliile de acces în ziua sosirii.

Echipa AB Homes Iași`)}
                        target="_blank" rel="noreferrer"
                        style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:7, padding:'9px', borderRadius:8, background:'rgba(37,211,102,0.15)', border:'1px solid rgba(37,211,102,0.35)', color:'#4ADE80', textDecoration:'none', fontSize:13, fontWeight:700 }}>
                        <MessageCircle size={15}/>Trimite confirmare WhatsApp
                      </a>
                    )}
                  </div>
                )}

                {saveError && (
                  <div style={{ marginTop:8,padding:'8px 10px',background:'rgba(248,113,113,0.08)',border:'1px solid rgba(248,113,113,0.3)',borderRadius:7,fontSize:11,color:'#F87171' }}>
                    ⚠ {saveError}
                  </div>
                )}
                <div style={{ marginTop:10,padding:'8px 10px',background:'rgba(124,58,237,0.06)',border:'1px solid rgba(124,58,237,0.15)',borderRadius:7,fontSize:10,color:'rgba(167,139,250,0.6)',lineHeight:1.5 }}>
                  Canal <strong>intern</strong> — nu se trimite în 5starDesk.
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tooltip — card informativ despre rezervare (nu editarea, aia e alt buton mai jos) */}
      {mentSel && (()=>{
        const m=mentenante.find(x=>x.id===mentSel.id); if(!m) return null
        const aptM=apts.find(a=>a.id===m.apt)
        const nopti=nightsBetween(m.de_la,m.pana_la)+1
        const zi=(z:string)=>z.split('-').reverse().join('.')
        if(eTemporara(m)){
          const exp=m.expira_la?new Date(m.expira_la):null, expirat=!exp||exp.getTime()<=acum
          const bt=(c:string,bg:string)=>({ flex:1,padding:'8px',borderRadius:8,border:`1px solid ${c}`,background:bg,color:'#fff',fontSize:12.5,fontWeight:700,cursor:'pointer' }) as React.CSSProperties
          return (
          <div data-hold-detalii data-rez="1" onClick={e=>e.stopPropagation()} style={{ position:'fixed', left:Math.max(8,Math.min(mentSel.x+14,window.innerWidth-308)), top:Math.max(12,Math.min(mentSel.y-10,window.innerHeight-400)), zIndex:100, width:300, maxWidth:'calc(100vw - 16px)', background:'rgba(8,18,36,0.98)', border:'1px solid rgba(251,191,36,0.4)', borderTop:'3px solid #D97706', borderRadius:12, padding:'16px 18px', boxShadow:'0 16px 48px rgba(0,0,0,0.6)', display:'flex', flexDirection:'column', gap:10 }}>
            <div style={{ display:'flex',alignItems:'flex-start',gap:8 }}>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:15,fontWeight:700,color:'#FCD34D' }}>⏳ Ținut temporar</div>
                <div style={{ fontSize:12,color:'rgba(214,228,244,0.7)',marginTop:2 }}>{aptM?.nota?`${aptM.nota} · `:''}{aptM?.nume||'—'}</div>
              </div>
              <button onClick={()=>setMentSel(null)} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex' }}><X size={15}/></button>
            </div>
            <div style={{ fontSize:12.5,color:'#fff' }}>{zi(m.de_la)} → {zi(m.pana_la)} <span style={{ color:'rgba(159,215,255,0.55)' }}>· {nopti} {nopti===1?'noapte':'nopți'}</span></div>
            {(m.client||m.telefon)&&<div style={{ fontSize:12.5,color:'rgba(214,228,244,0.85)' }}>👤 {m.client||'—'}{m.telefon?<> · <a href={`tel:${m.telefon}`} style={{ color:'#7BC8FF',textDecoration:'none',fontFamily:'monospace' }}>{m.telefon}</a></>:null}</div>}
            {m.nota&&<div style={{ fontSize:12,color:'rgba(214,228,244,0.65)' }}>{m.nota}</div>}
            <div data-hold-expira style={{ fontSize:13,fontWeight:700,color:expirat?'#F87171':'#FDE68A' }}>{expirat?'A expirat — locația e din nou liberă':`Expiră în ${ramas(m.expira_la||'',acum)} (${exp!.toLocaleString('ro-RO',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})})`}</div>
            <button type="button" data-hold-rezervare onClick={()=>holdInRezervare(m)} style={{ padding:'9px',borderRadius:8,border:'none',background:'linear-gradient(135deg,#16A34A,#15803D)',color:'#fff',fontSize:13,fontWeight:700,cursor:'pointer' }}>✓ Fă rezervarea</button>
            <div style={{ display:'flex',gap:6 }}>
              <button type="button" data-hold-prelungeste="2" disabled={mentSalvez} onClick={()=>prelungesteHold(m.id,2)} style={bt('rgba(251,191,36,0.45)','rgba(245,158,11,0.12)')}>+2 ore</button>
              <button type="button" data-hold-prelungeste="24" disabled={mentSalvez} onClick={()=>prelungesteHold(m.id,24)} style={bt('rgba(251,191,36,0.45)','rgba(245,158,11,0.12)')}>+1 zi</button>
            </div>
            <button type="button" data-hold-elibereaza disabled={mentSalvez} onClick={()=>elibereazaHold(m.id)} style={{ padding:'7px',borderRadius:8,border:'1px solid rgba(248,113,113,0.45)',background:'rgba(239,68,68,0.1)',color:'#FCA5A5',fontSize:12.5,fontWeight:700,cursor:'pointer' }}>Eliberează acum</button>
            {mentEroare && <div style={{ fontSize:12,color:'#F87171' }}>{mentEroare}</div>}
          </div>
          )
        }
        return (
          <div data-mentenanta-detalii data-rez="1" onClick={e=>e.stopPropagation()} style={{ position:'fixed', left:Math.max(8,Math.min(mentSel.x+14,window.innerWidth-308)), top:Math.max(12,Math.min(mentSel.y-10,window.innerHeight-440)), zIndex:100, width:300, maxWidth:'calc(100vw - 16px)', background:'rgba(8,18,36,0.98)', border:'1px solid rgba(248,113,113,0.35)', borderTop:'3px solid #DC2626', borderRadius:12, padding:'16px 18px', boxShadow:'0 16px 48px rgba(0,0,0,0.6)', display:'flex', flexDirection:'column', gap:10 }}>
            <div style={{ display:'flex',alignItems:'flex-start',gap:8 }}>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:15,fontWeight:700,color:'#FCA5A5' }}>🔧 Mentenanță</div>
                <div style={{ fontSize:12,color:'rgba(214,228,244,0.7)',marginTop:2 }}>{aptM?.nota?`${aptM.nota} · `:''}{aptM?.nume||'—'}</div>
              </div>
              <button onClick={()=>setMentSel(null)} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',display:'flex' }}><X size={15}/></button>
            </div>
            <div style={{ fontSize:12.5,color:'#fff' }}>{zi(m.de_la)} → {zi(m.pana_la)} <span style={{ color:'rgba(159,215,255,0.55)' }}>· {nopti} {nopti===1?'noapte':'nopți'} · pusă {new Date(m.creat_la).toLocaleDateString('ro-RO')}</span></div>
            <textarea data-ment-nota-edit value={mentNota} onChange={e=>setMentNota(e.target.value)} rows={3} placeholder="Informații despre mentenanță…" style={{ width:'100%',resize:'vertical',fontSize:12.5 }}/>
            {mentNota.trim()!==(m.nota||'').trim() && <button type="button" data-ment-nota-salveaza disabled={mentSalvez} onClick={()=>salveazaNotaMentenanta(m.id)} style={{ padding:'7px',borderRadius:7,border:'1px solid rgba(77,163,255,0.4)',background:'rgba(77,163,255,0.12)',color:'#7BC8FF',fontSize:12,fontWeight:600,cursor:'pointer' }}>Salvează informațiile</button>}
            <button type="button" data-ment-rezolvata disabled={mentSalvez} onClick={()=>rezolvaMentenanta(m.id)} style={{ padding:'9px',borderRadius:8,border:'none',background:'linear-gradient(135deg,#16A34A,#15803D)',color:'#fff',fontSize:13,fontWeight:700,cursor:'pointer' }}>✓ Mentenanță rezolvată</button>
            <div style={{ fontSize:11,color:'rgba(159,215,255,0.45)' }}>„Rezolvată” eliberează zilele; mentenanța rămâne în istoric.</div>
            {mentStergere
              ? <div style={{ display:'flex',gap:6 }}><button type="button" data-ment-sterge-da onClick={()=>stergeMentenanta(m.id)} style={{ flex:1,padding:'6px',borderRadius:7,border:'1px solid rgba(248,113,113,0.5)',background:'rgba(239,68,68,0.15)',color:'#F87171',fontSize:12,fontWeight:700,cursor:'pointer' }}>Da, șterge</button><button type="button" onClick={()=>setMentStergere(false)} style={{ flex:1,padding:'6px',borderRadius:7,border:'1px solid rgba(159,215,255,0.2)',background:'transparent',color:'rgba(214,228,244,0.7)',fontSize:12,cursor:'pointer' }}>Renunță</button></div>
              : <button type="button" data-ment-sterge onClick={()=>setMentStergere(true)} style={{ padding:'5px',border:'none',background:'none',color:'rgba(248,113,113,0.7)',fontSize:11.5,cursor:'pointer' }}>Șterge (pusă din greșeală)</button>}
            {mentEroare && <div style={{ fontSize:12,color:'#F87171' }}>{mentEroare}</div>}
          </div>
        )
      })()}

      {(previz || (hover && !mobil)) && !tooltip && !isDragging && (()=>{
        const hv=(previz||hover)!, h=hv.rez, cul=culoareAfisata(h as any,aziCal())
        const w=260, left=Math.max(8,Math.min(hv.x+(previz?-w/2:16), window.innerWidth-w-8)), top=hv.y+18+150>window.innerHeight ? hv.y-160 : hv.y+18
        return (
          <div data-hover-rez data-previz-rez={previz?'1':undefined} style={{ position:'fixed', left, top, width:w, zIndex:90, pointerEvents:'none', background:'rgba(8,18,36,0.97)', border:'1px solid rgba(159,215,255,0.2)', borderLeft:`3px solid ${csR(h).bg}`, borderRadius:10, padding:'10px 12px', boxShadow:'0 10px 30px rgba(0,0,0,0.55)', fontSize:12, color:'rgba(214,228,244,0.85)', display:'flex', flexDirection:'column', gap:4 }}>
            <div style={{ fontSize:14, fontWeight:700, color:'#fff', lineHeight:1.25, wordBreak:'break-word' }}>{h.nume_client||'—'}</div>
            {firme[h.id] && <div data-firma-previz style={{ color:'#93C5FD', fontWeight:600, wordBreak:'break-word' }}>🏢 {firme[h.id]} <span style={{ color:'rgba(159,215,255,0.55)', fontWeight:400 }}>· plătitor</span></div>}
            <div style={{ fontFamily:'monospace' }}>📞 {h.telefon_client||'fără telefon'}</div>
            <div>📍 <b style={{ color:'#fff', fontWeight:600 }}>{h.apartament?.nume||'—'}</b>{h.apartament?.adresa?<span style={{ color:'rgba(159,215,255,0.55)' }}> · {h.apartament.adresa}</span>:null}</div>
            <div style={{ color:'rgba(159,215,255,0.55)' }}>{h.data_checkin?.slice(8,10)}.{h.data_checkin?.slice(5,7)} → {h.data_checkout?.slice(8,10)}.{h.data_checkout?.slice(5,7)} · {h.nr_nopti||nightsBetween(h.data_checkin,h.data_checkout)} nopți{h.nr_persoane?` · ${h.nr_persoane} pers.`:''} · {h.canal}</div>
            {cul && <div data-hover-culoare style={{ color:cul.cheie==='rosu'?'#FCA5A5':'#FDE047', fontWeight:600 }}>{cul.icon} {cul.sens}</div>}
            {previz && <div style={{ fontSize:11, color:'rgba(159,215,255,0.45)', marginTop:2 }}>Apasă de două ori pe rezervare ca s-o deschizi</div>}
          </div>
        )
      })()}

      {tooltip && (
        <div data-rez="1" onClick={e=>e.stopPropagation()} style={{ position:'fixed', left:Math.min(tooltip.x+14,window.innerWidth-300), top:Math.max(12,Math.min(tooltip.y-10,window.innerHeight-560)), zIndex:100, background:'rgba(8,18,36,0.98)', backdropFilter:'blur(20px)', WebkitBackdropFilter:'blur(20px)', border:'1px solid rgba(159,215,255,0.2)', borderTop:`3px solid ${csR(tooltip.rez).bg}`, borderRadius:12, padding:'18px 20px', width:290, boxShadow:'0 16px 48px rgba(0,0,0,0.6)', maxHeight:'calc(100vh - 24px)', overflowY:'auto' as const }}>
          <div style={{ display:'flex',alignItems:'flex-start',gap:8,marginBottom:6 }}>
            <div style={{ flex:1,minWidth:0,fontSize:17,fontWeight:700,color:'#fff' }}>{tooltip.rez.nume_client}{firme[tooltip.rez.id]&&<div data-firma-tooltip style={{ fontSize:12.5,fontWeight:600,color:'#93C5FD',marginTop:2 }}>🏢 {firme[tooltip.rez.id]} · pe firmă</div>}</div>
            <button onClick={()=>{ setEditId(tooltip.rez.id); setTooltip(null) }} title="Editează rezervarea"
              style={{ display:'flex',alignItems:'center',gap:5,flexShrink:0,padding:'5px 10px',borderRadius:8,border:'1px solid rgba(77,163,255,0.45)',background:'rgba(77,163,255,0.16)',color:'#7BC8FF',fontSize:12,fontWeight:700,cursor:'pointer' }}>
              <Pencil size={12}/> Editează
            </button>
          </div>
          <div style={{ display:'flex',alignItems:'center',gap:6,marginBottom:14 }}>
            {tooltip.rez.apartament?.nota&&<span style={{ fontSize:10,fontWeight:700,color:'#4DA3FF',background:'rgba(77,163,255,0.15)',padding:'2px 7px',borderRadius:5,fontFamily:'monospace' }}>{tooltip.rez.apartament.nota}</span>}
            <span style={{ fontSize:13,color:'rgba(159,215,255,0.6)' }}>{tooltip.rez.apartament?.nume||'—'}</span>
          </div>

          <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:10 }}>
            {[['Check-in',tooltip.rez.data_checkin],['Check-out',tooltip.rez.data_checkout]].map(([lbl,val])=>(
              <div key={lbl} style={{ background:'rgba(255,255,255,0.04)',borderRadius:7,padding:'8px 10px' }}>
                <div style={{ fontSize:9,color:'rgba(159,215,255,0.35)',marginBottom:3,textTransform:'uppercase',letterSpacing:'.06em' }}>{lbl}</div>
                <div style={{ fontSize:13,color:'#fff',fontFamily:'monospace',fontWeight:600 }}>{val}</div>
              </div>
            ))}
          </div>

          <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:8,marginBottom:12 }}>
            <div style={{ textAlign:'center',background:'rgba(255,255,255,0.03)',borderRadius:7,padding:'8px 4px' }}>
              {tooltip.rez.data_checkin===tooltip.rez.data_checkout
                ? <><div data-tooltip-ore style={{ fontSize:13,fontWeight:700,color:'#FCD34D' }}>☀ {textOre(tooltip.rez)||'—'}</div>
                    <div style={{ fontSize:9,color:'rgba(159,215,255,0.4)',textTransform:'uppercase',letterSpacing:'.04em' }}>de zi</div></>
                : <><div style={{ fontSize:14,fontWeight:700,color:'#fff' }}>{tooltip.rez.nr_nopti||'?'}</div>
                    <div style={{ fontSize:9,color:'rgba(159,215,255,0.4)',textTransform:'uppercase',letterSpacing:'.04em' }}>nopți</div></>}
            </div>
            <div style={{ textAlign:'center',background:'rgba(255,255,255,0.03)',borderRadius:7,padding:'8px 4px' }}>
              <div style={{ fontSize:14,fontWeight:700,color:'#fff' }}>{tooltip.rez.nr_persoane||'?'}</div>
              <div style={{ fontSize:9,color:'rgba(159,215,255,0.4)',textTransform:'uppercase',letterSpacing:'.04em' }}>oaspeți</div>
            </div>
            <div style={{ textAlign:'center',background:'rgba(74,222,128,0.06)',borderRadius:7,padding:'8px 4px' }}>
              <div style={{ fontSize:14,fontWeight:700,color:'#4ADE80' }}>{tooltip.rez.suma_incasata?Number(tooltip.rez.suma_incasata).toLocaleString('ro-RO'):'?'}</div>
              <div style={{ fontSize:9,color:'rgba(159,215,255,0.4)',textTransform:'uppercase',letterSpacing:'.04em' }}>{tooltip.rez.moneda||'RON'}</div>
            </div>
          </div>

          <div style={{ display:'flex',alignItems:'center',gap:8,marginBottom:10 }}>
            <div style={{ width:10,height:10,borderRadius:3,background:cs(tooltip.rez.canal).bg,flexShrink:0 }}/>
            <span style={{ fontSize:12,color:'rgba(214,228,244,0.6)',textTransform:'capitalize' }}>{tooltip.rez.canal}</span>
          </div>
          {grupDin(tooltip.rez.observatii) && (()=>{ const g=grupDin(tooltip.rez.observatii)!; return (
            <div data-grup-info style={{ marginBottom:10,padding:'7px 10px',borderRadius:8,background:'rgba(124,58,237,0.1)',border:'1px solid rgba(124,58,237,0.25)',fontSize:12,color:'#C4B5FD',lineHeight:1.45 }}>
              👥 <b>Rezervare de grup</b>{g.firma?<> · {g.firma}</>:null}<div style={{ color:'rgba(214,228,244,0.6)' }}>{g.apts}</div>
            </div>) })()}

          {combinataDin(tooltip.rez.observatii) && (()=>{ const g=combinataDin(tooltip.rez.observatii)!; return (
            <div data-comb-info style={{ marginBottom:10,padding:'7px 10px',borderRadius:8,background:'rgba(56,189,248,0.08)',border:'1px solid rgba(56,189,248,0.28)',fontSize:12,color:'#7DD3FC',lineHeight:1.45 }}>
              🔗 <b>Rezervare combinată</b> · {g.cod}{g.total?<> · total <b>{g.total.toLocaleString('ro-RO')} {g.moneda}</b></>:null}<div style={{ color:'rgba(214,228,244,0.6)' }}>{g.parti}</div>
            </div>) })()}

          {/* culoarea din calendar, schimbata direct de aici (la Airbnb / Booking: jumatate din bara) */}
          {(
            <div data-culoare-rapida style={{ marginBottom:10 }}>
              <div style={{ display:'flex',gap:6 }}>
                {([['',"Normală"],['rosu','Mutată'],['galben','De plată']] as const).map(([k,l])=>{
                  const on=(culoareRez(tooltip.rez)||'')===k
                  const c=k?CULORI_REZ[k]:null
                  return (
                    <button key={k||'normal'} type="button" data-culoare-btn={k||'normal'} aria-pressed={on} disabled={culoareSalvez} onClick={()=>schimbaCuloare(tooltip.rez,k||null)}
                      style={{ flex:1,display:'flex',alignItems:'center',justifyContent:'center',gap:5,padding:'6px 4px',borderRadius:7,fontSize:11,fontWeight:on?700:500,cursor:'pointer',
                        border:`1px solid ${on?(c?c.bg:'rgba(203,213,225,0.6)'):'rgba(159,215,255,0.15)'}`,background:on?(c?`${c.bg}33`:'rgba(148,163,184,0.16)'):'transparent',color:on?'#fff':'rgba(214,228,244,0.6)' }}>
                      <span style={{ width:9,height:9,borderRadius:3,background:c?c.bg:cs(tooltip.rez.canal).bg,flexShrink:0 }}/>{l}
                    </button>
                  )
                })}
              </div>
              {culoareAfisata(tooltip.rez as any,aziCal()) && <div data-culoare-sens style={{ fontSize:11,color:'rgba(214,228,244,0.55)',marginTop:5 }}>{culoareAfisata(tooltip.rez as any,aziCal())!.auto?'Automat · ':''}{culoareAfisata(tooltip.rez as any,aziCal())!.sens}</div>}
              {culoareEroare && <div style={{ fontSize:11,color:'#F87171',marginTop:5 }}>{culoareEroare}</div>}
            </div>
          )}

          {tooltip.rez.telefon_client&&(
            <div style={{ display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8,padding:'8px 10px',background:'rgba(255,255,255,0.03)',borderRadius:7 }}>
              <span style={{ fontSize:12,color:'rgba(214,228,244,0.8)',fontFamily:'monospace' }}>{tooltip.rez.telefon_client}</span>
              <a href={`https://wa.me/${tooltip.rez.telefon_client.replace(/[^0-9]/g,'')}`} target="_blank" rel="noopener"
                style={{ display:'flex',alignItems:'center',gap:5,padding:'5px 8px',borderRadius:7,background:'rgba(37,211,102,0.15)',border:'1px solid rgba(37,211,102,0.3)',color:'#4ADE80',textDecoration:'none',fontSize:11,fontWeight:600,flexShrink:0 }}>
                <MessageCircle size={12}/> WA
              </a>
            </div>
          )}

          {tooltip.rez.telefon_client&&(
            <a href={waLink(tooltip.rez.telefon_client, msgConfirmareRezervare(tooltip.rez))} target="_blank" rel="noreferrer"
              style={{ display:'flex',alignItems:'center',justifyContent:'center',gap:6,width:'100%',padding:'7px',marginBottom:10,borderRadius:7,border:'1px solid rgba(167,139,250,0.3)',background:'rgba(167,139,250,0.08)',color:'#A78BFA',textDecoration:'none',fontSize:12,fontWeight:600 }}>
              📋 Mesaj confirmare (dată, perioadă, sumă)
            </a>
          )}
          {/* confirmarea premium (poza / PDF) si din fereastra rapida a calendarului - cerut direct */}
          {tooltip.rez.id&&(
            <button type="button" onClick={()=>{ setConfirmareId(tooltip.rez.id); setTooltip(null) }}
              style={{ display:'flex',alignItems:'center',justifyContent:'center',gap:6,width:'100%',padding:'7px',marginBottom:10,borderRadius:7,border:'1px solid rgba(56,189,248,0.35)',background:'linear-gradient(135deg,rgba(37,99,235,0.14),rgba(124,58,237,0.14))',color:'#7DD3FC',fontSize:12,fontWeight:700,cursor:'pointer' }}>
              ✦ Confirmare client (poză / PDF)
            </button>
          )}

          <Unire5sdInfo rez={tooltip.rez}/>
          {tooltip.rez.observatii&&(
            <div style={{ marginBottom:14,padding:'8px 10px',background:'rgba(252,211,77,0.06)',border:'1px solid rgba(252,211,77,0.15)',borderRadius:7 }}>
              <div style={{ fontSize:9,color:'rgba(252,211,77,0.6)',marginBottom:3,textTransform:'uppercase',letterSpacing:'.06em' }}>Observații</div>
              <div style={{ fontSize:12,color:'rgba(214,228,244,0.8)',whiteSpace:'pre-wrap' as const,lineHeight:1.4 }}>{tooltip.rez.observatii}</div>
            </div>
          )}

          {tooltip.rez.apartament?.proprietar_id && areDecontProprietar(tooltip.rez.apartament as any) && (
            <div style={{ display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:10,padding:'7px 10px',borderRadius:7,background: tooltip.rez.platit_proprietar?'rgba(74,222,128,0.06)':'rgba(248,113,113,0.06)',border:`1px solid ${tooltip.rez.platit_proprietar?'rgba(74,222,128,0.2)':'rgba(248,113,113,0.15)'}` }}>
              <span style={{ fontSize:11,color: tooltip.rez.platit_proprietar?'#4ADE80':'rgba(248,113,113,0.75)',fontWeight:600 }}>
                {tooltip.rez.platit_proprietar ? `✓ Plătit proprietar${tooltip.rez.suma_platita_proprietar!=null?` (${Number(tooltip.rez.suma_platita_proprietar).toLocaleString('ro-RO')} RON)`:''}` : '✕ Neplătit proprietar'}
              </span>
            </div>
          )}

          <button onClick={()=>{ setEditId(tooltip.rez.id); setTooltip(null) }} style={{ width:'100%',padding:'7px',borderRadius:7,border:'1px solid rgba(77,163,255,0.25)',background:'rgba(77,163,255,0.08)',color:'#7BC8FF',fontSize:12,fontWeight:600,cursor:'pointer' }}>
            ✏️ Editează rezervarea
          </button>
        </div>
      )}

      {confirmareId&&<ConfirmareClient rezervareId={confirmareId} onClose={()=>setConfirmareId(null)}/>}
      {viewMode==='pret' && panouPret && !tragAtingere && (()=>{ const sel=displayApts.filter(x=>panouPret.aptIds.includes(x.id)); return sel.length ? <PanouPret apts={sel} toate={displayApts.filter(x=>preturi[x.id])} setAptIds={ids=>setPanouPret(p=>p&&(ids.length?{...p,aptIds:ids}:p))} multi={!!panouPret.multi} setMulti={m=>setPanouPret(p=>p&&{...p,multi:m})} de={panouPret.de} pana={panouPret.pana} setPana={z=>setPanouPret(p=>p&&{...p,pana:z<p.de?p.de:z})} preturi={preturi} mod={modPms} onInchide={()=>setPanouPret(null)} onSalvat={()=>setVersPret(v=>v+1)}/> : null })()}
      {oferta&&<OfertaLink apts={apts} initial={oferta==='lista'?undefined:oferta} onClose={()=>{ setOferta(null); load() }}/>}
      {/* Editare - formularul complet de rezervare (comun cu pagina Rezervari) */}
      {editId&&(
        <RezervareEditor rezervareId={editId} onClose={()=>setEditId(null)} onSaved={load}
          extra={(r:any)=>{
            return (
              <div>
                {/* mesajele WhatsApp sunt acum in tabul „WhatsApp” al ferestrei (components/WhatsappRezervare.tsx), la fel din orice pagina */}
                {r.status_rezervare!=='anulata' && (
                  <button type="button" onClick={()=>cancelRez(r)}
                    style={{ padding:'7px 12px',borderRadius:8,border:'1px solid rgba(248,113,113,0.3)',background:'transparent',color:'rgba(248,113,113,0.8)',fontSize:12,fontWeight:600,cursor:'pointer' }}>
                    🗑 Anulează rezervarea
                  </button>
                )}
              </div>
            )
          }}/>
      )}

      {/* ── Calculator panel ── */}
      {calcSel.size>0&&!mobil&&(()=>{
        const items=Array.from(calcSel.values())
        const total=Math.round(items.reduce((s,r)=>s+proRataMonth(r,year,month),0))
        const totalNet=Math.round(items.reduce((s,r)=>s+netAprox(proRataMonth(r,year,month),r.canal),0))
        // Repozitionat sus-dreapta (nu jos-dreapta) - raportat direct ca se suprapunea peste rezervari
        // in grid si nu se mai putea lucra; sus, sub clopotel, e mult mai putin folosit activ
        return(
          <div style={{ position:'fixed',top:64,right:20,zIndex:500,background:'rgba(6,14,26,0.97)',backdropFilter:'blur(24px)',WebkitBackdropFilter:'blur(24px)',border:'1px solid rgba(74,222,128,0.45)',borderRadius:14,padding:'14px 16px',minWidth:280,maxWidth:340,maxHeight:'calc(100vh - 100px)',overflowY:'auto' as const,boxShadow:'0 12px 40px rgba(0,0,0,0.7)' }}>
            <div style={{ display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10 }}>
              <span style={{ fontSize:11,fontWeight:700,color:'rgba(74,222,128,0.7)',textTransform:'uppercase',letterSpacing:'.1em' }}>🧮 Calculator</span>
              <button onClick={()=>setCalcSel(new Map())} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.35)',fontSize:18,lineHeight:1,padding:'0 2px' }}>✕</button>
            </div>
            <div style={{ display:'flex',flexDirection:'column',gap:5,maxHeight:260,overflowY:'auto',marginBottom:10 }}>
              {items.map(r=>{
                const brut=proRataMonth(r,year,month)
                const net=netAprox(brut,r.canal)
                return(
                  <div key={r.id} style={{ display:'flex',alignItems:'center',gap:8,padding:'6px 8px',borderRadius:7,background:'rgba(255,255,255,0.04)' }}>
                    <span style={{ fontSize:11,fontWeight:700,color:'#7BC8FF',fontFamily:'monospace',flexShrink:0 }}>{r.apartament?.nota||'—'}</span>
                    <span style={{ fontSize:10,color:'rgba(159,215,255,0.45)',flex:1,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis' }}>{r.data_checkin?.slice(5)} → {r.data_checkout?.slice(5)}</span>
                    <div style={{ display:'flex',flexDirection:'column',alignItems:'flex-end',flexShrink:0 }}>
                      <span style={{ fontSize:12,fontWeight:700,fontFamily:'monospace',color:'#4ADE80' }}>{brut.toLocaleString('ro-RO')}</span>
                      {esteplatforma(r.canal)&&<span style={{ fontSize:10,fontFamily:'monospace',color:'rgba(253,224,71,0.7)' }}>≈{net.toLocaleString('ro-RO')}</span>}
                    </div>
                    <button onClick={()=>setCalcSel(p=>{const n=new Map(p);n.delete(r.id);return n})} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.25)',fontSize:15,lineHeight:1,padding:'0 2px',flexShrink:0 }}>×</button>
                  </div>
                )
              })}
            </div>
            <div style={{ borderTop:'1px solid rgba(74,222,128,0.25)',paddingTop:10,display:'flex',alignItems:'center',justifyContent:'space-between' }}>
              <span style={{ fontSize:11,color:'rgba(159,215,255,0.4)' }}>{items.length} rezervări selectate</span>
              <div style={{ display:'flex',flexDirection:'column',alignItems:'flex-end',gap:1 }}>
                <span style={{ fontSize:20,fontWeight:800,fontFamily:'monospace',color:'#4ADE80' }}>{total.toLocaleString('ro-RO')} <span style={{ fontSize:12,fontWeight:600,color:'rgba(74,222,128,0.6)' }}>RON</span></span>
                {totalNet!==total&&<span style={{ fontSize:13,fontWeight:700,fontFamily:'monospace',color:'rgba(253,224,71,0.85)' }}>≈{totalNet.toLocaleString('ro-RO')} <span style={{ fontSize:10,fontWeight:600,color:'rgba(253,224,71,0.5)' }}>net</span></span>}
              </div>
            </div>
          </div>
        )
      })()}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        input[type=number]::-webkit-inner-spin-button { -webkit-appearance:none; }
        /* telefon: bara de sus trece pe mai multe randuri, fara indiciu si legenda (iesea din ecran) */
        @media (max-width: 700px) {
          .cal-nav { padding: 8px 12px !important; gap: 6px !important; }
          .cal-luna { min-width: 0 !important; font-size: 14px !important; }
          .cal-hint, .cal-legenda { display: none !important; }
        }
      `}</style>
    </>
  )
}

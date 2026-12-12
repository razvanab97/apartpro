'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase, aziLocal, normalizeWaPhone, notificaProprietar, pretRezervareText, CANALE_LABEL } from '@/lib/supabase'
import { aptCuGhid, cuLinkGhid, cuLinkFisa, type InfoGhid } from '@/lib/ghidLink'
import { PageHeader } from '@/components/Layout'
import { textMultumireImplicit, MSG_RECENZIE_FB } from '@/lib/sugestii'
import MesajePeRand, { filaMesaj, type FilaMesaje, type NumarLipsa } from '@/components/MesajePeRand'
import { CanalBadge, PageLoading, ConnectionError } from '@/components/ui'
import { Building2, CalendarCheck, TrendingUp, DollarSign, AlertCircle, CheckSquare, ArrowUpRight, LogIn, LogOut, Activity, Percent, Check, ChevronDown, AlertTriangle, MessageCircle, Key, BedDouble, Phone , RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { format } from 'date-fns'
import { ro } from 'date-fns/locale'
import FataDeAnulTrecut from '@/components/FataDeAnulTrecut'
import SanatateRezervari from '@/components/SanatateRezervari'
import { useEvolutieLunara, GraficVenituri } from '@/components/EvolutieLunara'
import { laLei } from '@/lib/moneda'
import { verificaPeriodic } from '@/lib/verificarePeriodica'

// pastreaza o singura rezervare per apartament (evita duplicate din import/sync), preferand-o pe cea cu telefon
// ultima zi a lunii, in local time (YYYY-MM-DD) - .toISOString() ar muta data cu o zi
// in urma pentru fusele est de UTC (ex: Romania), taind ultima zi din intervalele gte/lte
function ultimaZiLunaStr(an: number, luna1: number): string {
  const d = new Date(an, luna1, 0)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dedupeByApt(rows: any[]): any[] {
  const byKey = new Map<string, any>()
  const order: string[] = []
  for (const r of rows) {
    const key = r.apartament?.id || r.apartament_id || r.id
    if (!byKey.has(key)) { byKey.set(key, r); order.push(key) }
    else if (!byKey.get(key).telefon_client && r.telefon_client) { byKey.set(key, r) }
  }
  return order.map(key => byKey.get(key))
}

/* ── helpers grafice ─────────────────────────────────────────────────────── */
function Sparkline({ data, color }: { data: number[]; color: string }) {
  const max = Math.max(...data), min = Math.min(...data), range = max - min || 1
  const w = 80, h = 28
  const pts = data.map((v, i) => `${(i/(data.length-1))*w},${h-((v-min)/range)*(h-4)-2}`).join(' ')
  // se intinde pe toata latimea panoului (viewBox + preserveAspectRatio none), cu o zona umpluta discret sub linie
  return <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display:'block', width:'100%', height:44 }}><polygon points={`0,${h} ${pts} ${w},${h}`} fill={color} opacity="0.08"/><polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" opacity="0.85" vectorEffect="non-scaling-stroke"/></svg>
}


const UTIL_COLS = [
  {key:'chirie',label:'Chirie',due:1},{key:'asociatie',label:'Asociație',due:15},
  {key:'eon_curent',label:'E.ON Curent',due:20},{key:'eon_gaz',label:'E.ON Gaz',due:20},
  {key:'internet',label:'Internet',due:10},{key:'salubris',label:'Salubris',due:5},
]
const FISCAL_ROWS = [
  {key:'tva_intracomunitar',label:'TVA Intracomunitar',due:25},
  {key:'impozit_profit',label:'Impozit pe profit',due:25},
  {key:'taxa_proprietati',label:'Taxă pe proprietăți',due:31},
]

function daysUntil(dueDay:number,luna:number,an:number){
  const now=new Date(); const d=new Date(an,luna-1,dueDay)
  return Math.ceil((d.getTime()-now.getTime())/(1000*60*60*24))
}
function dueColor(days:number,paid:boolean){
  if(paid) return{text:'#7FCFA0',bg:'rgba(74,222,128,0.1)',border:'rgba(74,222,128,0.25)'}
  if(days<=0) return{text:'#E08E8E',bg:'rgba(248,113,113,0.1)',border:'rgba(248,113,113,0.35)'}
  if(days<=3) return{text:'#E08E8E',bg:'rgba(248,113,113,0.07)',border:'rgba(248,113,113,0.25)'}
  if(days<=7) return{text:'#E3C77A',bg:'rgba(252,211,77,0.07)',border:'rgba(252,211,77,0.25)'}
  return{text:'rgba(159,215,255,0.5)',bg:'rgba(100,160,255,0.05)',border:'rgba(100,160,255,0.15)'}
}

/* ── mesaje WhatsApp ─────────────────────────────────────────────────────── */
function firstName(name:string){ return (name||'').split(' ')[0] }
function waLink(phone:string, msg:string){
  const nr = normalizeWaPhone(phone)
  // Normalizeaza emoji-urile pentru compatibilitate WhatsApp
  // Adauga variation selector \uFE0F la TOATE emoji-urile pentru compatibilitate WhatsApp iOS/Android
  const cleanMsg = msg
    .replace(/◆/g, '🔹').replace(/◇/g, '▫️')
    .replace(/★/g, '⭐').replace(/●/g, '•')
    .replace(/✦/g, '✨').replace(/►/g, '▶️')
    .replace(/■/g, '▪️').replace(/□/g, '▫️')
    .replace(/❖/g, '🔷').replace(/◈/g, '🔶')
    // Variation selector FE0F garanteaza afisarea ca emoji grafic pe toate platformele
    .replace(/([\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}])/gu, '$1\uFE0F')
    .replace(/\uFE0F\uFE0F/gu, '\uFE0F') // evita duplicate
    .normalize('NFC')
  // Encoding corect pentru emoji-uri - folosim Array.from pentru surrogate pairs
  const encoded = encodeURIComponent(cleanMsg)
  return `https://wa.me/${nr}?text=${encoded}`
}

function fillVars(tmpl:string, vals:{nume?:string;apartament?:string;data_checkin?:string;data_checkout?:string}){
  return tmpl
    .replace(/\{nume\}/gi, vals.nume||'')
    .replace(/\{apartament\}/gi, vals.apartament||'')
    .replace(/\{data_checkin\}/gi, vals.data_checkin||'')
    .replace(/\{data_checkout\}/gi, vals.data_checkout||'')
}

function msgCheckin(r:any, tmplGlobal?:string){
  const apt = String(r.apartament?.nume || 'apartament').trim()
  const ci  = r.data_checkin ? format(new Date(r.data_checkin),'dd MMMM yyyy',{locale:ro}) : ''
  const nume = firstName(r.nume_client)
  // Mesajul personalizat pe apartament (setat din Editează apartament → Mesaje) are prioritate
  // fata de sablonul global din Setari — la fel ca la msgCheckoutGen mai jos.
  const tmpl = r.apartament?.mesaj_checkin || tmplGlobal
  if(tmpl) return fillVars(tmpl,{nume,apartament:apt,data_checkin:ci})
  return `Bună ziua, ${nume}! 👋\n\nVă confirmăm rezervarea la *${apt}* pentru data de *${ci}*.\n\nVă așteptăm cu drag! La sosire, vă rugăm să ne anunțați și vă transmitem detaliile de acces.\n\nEchipa AB Homes Iași`
}

function msgAcces(r:any, tmpl?:string){
  const apt = String(r.apartament?.nume || 'apartament').trim()
  const nume = firstName(r.nume_client)
  if(tmpl) return fillVars(tmpl,{nume,apartament:apt})
  return `Bună ziua, ${nume}! 🏠\n\nIată detaliile de acces pentru *${apt}*:\n\n🔑 *Cod intrare bloc:* _completați_\n🚪 *Etaj / Apartament:* _completați_\n📱 *Cutia cu cheia:* _completați_ | Cod: _completați_\n\n📍 _adresa completă_\n\nO ședere plăcută! Ne puteți contacta oricând. 😊\nEchipa AB Homes Iași`
}

function applyVars(tmpl:string, nume:string, apt:string, co:string){
  return tmpl.replace(/\{nume\}/gi,nume).replace(/\{apartament\}/gi,apt).replace(/\{data_checkout\}/gi,co).replace(/\{data\}/gi,co)
}
function msgCheckoutGen(r:any, sabloane:Record<string,string>){
  const apt = String(r.apartament?.nume || 'apartament').trim()
  const aptId = r.apartament?.id || ''
  const co  = r.data_checkout ? format(new Date(r.data_checkout),'dd MMMM yyyy',{locale:ro}) : ''
  const nume = firstName(r.nume_client)
  const sablon = sabloane[aptId]
  if(sablon) return applyVars(sablon,nume,apt,co)
  const aptMsg = r.apartament?.mesaj_checkout
  if(aptMsg) return applyVars(aptMsg,nume,apt,co)
  return `Bună ziua, ${nume}! 🌅\n\nVă reamintim că astăzi, *${co}*, este ziua check-out-ului din *${apt}*.\n\n⏰ *Ora de check-out:* 11:00\n🔑 *Cheia:* vă rugăm să o lăsați în cutia de la ușă / recepție\n\nVă mulțumim că ați ales AB Homes Iași și sperăm să vă revedem curând! ⭐\nEchipa AB Homes`
}
function msgGataAcces(r:any, sabloane:Record<string,string>){
  const apt = String(r.apartament?.nume || 'apartament').trim()
  const aptId = r.apartament?.id || ''
  const nume = firstName(r.nume_client)
  const sablon = sabloane[aptId] || sabloane['__global__']
  if(sablon) return applyVars(sablon,nume,apt,'')
  return `Bună ziua, ${nume}! 🏠\n\nVă las aici datele de acces pentru locația dumneavoastră de astăzi, *${apt}*.\n\nO ședere plăcută! Ne puteți contacta oricând. 😊\nEchipa AB Homes Iași`
}
function msgProprietar(r:any){
  const apt = String(r.apartament?.nume || 'apartament').trim()
  const ci = r.data_checkin ? format(new Date(r.data_checkin),'dd MMMM yyyy',{locale:ro}) : ''
  const co = r.data_checkout ? format(new Date(r.data_checkout),'dd MMMM yyyy',{locale:ro}) : ''
  const pret = pretRezervareText(r)
  const platforma = CANALE_LABEL[r.canal] || r.canal || ''
  return `🏠 Rezervare nouă — ${apt}\n\nS-a rezervat pentru data de ${ci} → ${co} (${r.nr_nopti||'?'} nopți), ${r.nr_persoane||'?'} persoane.\nClient: ${r.nume_client}${platforma?`\nPlatformă: ${platforma}`:''}${pret?`\nPreț: ${pret}`:''}`
}

/* ══════════════════════════════════════════════════════════════════════════ */
// Încasări „probabile” (cerut direct: „să apară încasări ca probabile, tot ce e în luna decembrie, chiar dacă nu s-a încasat
// efectiv”): totalul rezervării (valoarea brută), nu doar cât s-a încasat până acum; fără total -> suma încasată
const valRez=(r:any)=>Number(r?.valoare_bruta)>0?Number(r.valoare_bruta):Number(r?.suma_incasata||0)

export default function DashboardPage() {
  const [loading,setLoading]=useState(true)
  const [loadError,setLoadError]=useState(false)
  // Aceeasi luna din anul trecut, pe luna intreaga (cerut direct: „la fiecare secțiune să scrie mic vs x suma sau cifra 2025”)
  const [statsAT,setStatsAT]=useState<null|{an:number;apartamente:number;rezervari:number;incNet:number;incBrut:number;comisioane:number;grad:number;taskuri:number|null}>(null)
  const [stats,setStats]=useState({apartamenteActive:0,rezervariActive:0,incasariLuna:0,incasariNet:0,incasariNetFiltrat:0,incasariBrutFiltrat:0,comisioaneLuna:0,deconturiNeplata:0,taskuriUrgente:0,gradOcupare:0})
  const [rezervariRecente,setRezervariRecente]=useState<any[]>([])
  const [checkinAzi,setCheckinAzi]=useState<any[]>([])
  const [checkoutAzi,setCheckoutAzi]=useState<any[]>([])
  const [apts,setApts]=useState<any[]>([])
  const [rezervariActive,setRezervariActive]=useState<any[]>([])
  const [rezervariCurente,setRezervariCurente]=useState<any[]>([])
  const [cheltuieli,setCheltuieli]=useState<any[]>([])
  const [lenjerii,setLenjerii]=useState<Record<string,number>>({})
  const [coAziCur,setCoAziCur]=useState<any[]>([])
  const [ciAziCur,setCiAziCur]=useState<any[]>([])
  const [prognoza,setPrognoza]=useState({incasariLV:0,cheltuieliLC:0})
  const [cheltuieliLP,setCheltuieliLP]=useState({total:0,platite:0})
  const [preturiLive,setPreturiLive]=useState<{id:string;nume:string;booking:number|null;airbnb:number|null;updatedAt:string}[]>([])
  const [loadingPreturi,setLoadingPreturi]=useState(false)
  const [perAptIncome,setPerAptIncome]=useState<{apt:any;net:number;brut:number}[]>([])
  const [rezLunaDsp,setRezLunaDsp]=useState<any[]>([])
  const [preturiData,setPreturiData]=useState('')
  const [bookingWidget,setBookingWidget]=useState({net:0,count:0,payDate:'',status:'urmeaza',from:'',to:''})
  const [expanded,setExpanded]=useState<Record<string,boolean>>({})
  const evolutie=useEvolutieLunara(12)  // ultimele 12 luni reale (inainte: date demonstrative)
  // Check-in / Check-out / Rezervări în curs se pot strânge (cerut direct: „să se poată rula și strânge secțiunea și
  // doar să apăsăm dacă vrem să vedem check-in, check-out ș.a.m.d.”) - implicit strânse, ținute minte pe dispozitiv
  const [deschisePanouri,setDeschisePanouri]=useState<Record<string,boolean>>(()=>{ try{ return JSON.parse(localStorage.getItem('dash_panouri_deschise')||'{}') }catch{ return {} } })
  const comutaPanou=(k:string)=>setDeschisePanouri(prev=>{ const n={...prev,[k]:!prev[k]}; try{ localStorage.setItem('dash_panouri_deschise',JSON.stringify(n)) }catch{}; return n })
  const [toggling,setToggling]=useState<string|null>(null)
  const [sabloaneCO,setSabloaneCO]=useState<Record<string,string>>({})
  const [sabloaneSetari,setSabloaneSetari]=useState<Record<string,string>>({})
  const [coBannerDismissed,setCoBannerDismissed]=useState(()=>{
    try{return localStorage.getItem('co_banner_'+aziLocal())==='1'}catch{return false}
  })
  const [sabloaneGata,setSabloaneGata]=useState<Record<string,string>>({})
  // apartamentele cu ghid de check-in -> linkul ghidului intra in mesajul „Date acces” (lib/ghidLink.ts)
  const [ghidApts,setGhidApts]=useState<Map<string,InfoGhid>>(new Map())
  const [curatenieGataIds,setCuratenieGataIds]=useState<Set<string>>(new Set())
  // apartamente marcate „Eliberat” azi in Curatenie -> reminderul de check-out al oaspetelui iese singur din mesaje
  // (cerut direct: „nu mai avem de ce să-l trimitem dacă s-a eliberat”)
  const [eliberateIds,setEliberateIds]=useState<Set<string>>(new Set())
  const [eliberezId,setEliberezId]=useState<string|null>(null)
  // starea curateniei azi pe apartament (Sosiri: gata -> primul, in ordinea orei)
  const [curatenieAzi,setCuratenieAzi]=useState<Record<string,{status:string;ora?:string|null}>>({})
  const aplicaCuratenie=(rows:any[]|null)=>{ if(!rows) return
    setCuratenieGataIds(new Set(rows.filter((s:any)=>s.status==='gata').map((s:any)=>s.apartament_id)))
    setEliberateIds(new Set(rows.filter((s:any)=>s.eliberat).map((s:any)=>s.apartament_id)))
    setCuratenieAzi(Object.fromEntries(rows.map((s:any)=>[s.apartament_id,{status:s.status,ora:s.ora_gata||null}]))) }
  // Locatii curatate din zilele trecute (cerut direct: „unele locații au fost curățate de ieri sau zilele trecute, pentru
  // acelea să apară direct mesajul cu datele de acces”, ex. VM07): sosire azi, nimeni nu pleaca azi din apartament, iar
  // ultima curatenie „gata” e dupa ultima plecare -> e pregatita de dinainte. aptId -> data curateniei
  const [curatateInainte,setCuratateInainte]=useState<Record<string,string>>({})
  useEffect(()=>{
    const ids=[...new Set(checkinAzi.map((r:any)=>r.apartament?.id).filter(Boolean))] as string[]
    if(!ids.length){ setCuratateInainte({}); return }
    const azi=aziLocal(), d=new Date(azi+'T12:00:00'); d.setDate(d.getDate()-180)
    const deLa=format(d,'yyyy-MM-dd')
    void Promise.all([
      supabase.from('rezervari').select('apartament_id,data_checkout,camera_semnalata').in('apartament_id',ids).gte('data_checkout',deLa).lte('data_checkout',azi).neq('status_rezervare','anulata').order('data_checkout',{ascending:false}),
      supabase.from('curatenie_status').select('apartament_id,data').in('apartament_id',ids).eq('status','gata').gte('data',deLa).lt('data',azi).order('data',{ascending:false}),
    ]).then(([{data:rz,error:e1},{data:cs,error:e2}])=>{ if(e1||e2) return
      const out:Record<string,string>={}
      for(const id of ids){
        const co=(rz||[]).filter((r:any)=>r.apartament_id===id&&r.camera_semnalata!=='NEALOCAT')
        if(co.some((r:any)=>r.data_checkout===azi)) continue   // pleaca cineva azi -> decide curatenia de azi
        const ultimCO=co[0]?.data_checkout, ultimGata=(cs||[]).find((s:any)=>s.apartament_id===id)?.data
        if(ultimGata&&(!ultimCO||ultimGata>=ultimCO)) out[id]=ultimGata
      }
      setCuratateInainte(out)
    }).catch(()=>{})
  },[checkinAzi])
  // gata azi SAU curatata de dinainte (si nu a inceput intre timp o curatenie noua azi)
  const curatGata=(aid?:string)=>!!aid&&(curatenieGataIds.has(aid)||(!!curatateInainte[aid]&&curatenieAzi[aid]?.status!=='inceput'))
  const citesteCuratenie=()=>supabase.from('curatenie_status').select('apartament_id,status,eliberat,ora_gata').eq('data',aziLocal()).then(({data})=>aplicaCuratenie(data))
  const [gataBannerDismissed,setGataBannerDismissed]=useState(()=>{
    try{return localStorage.getItem('gata_banner_'+aziLocal())==='1'}catch{return false}
  })
  const [ciBannerDismissed,setCiBannerDismissed]=useState(()=>{
    try{return localStorage.getItem('ci_banner_'+aziLocal())==='1'}catch{return false}
  })
  const [propNotif,setPropNotif]=useState<any[]>([])
  // notificare proprietar in ziua de check-in ("astazi ajunge oaspetele X") — spre deosebire
  // de propNotif (rezervari noi, persistat), asta e legat de ZIUA curenta, deci resetare
  // zilnica prin localStorage, la fel ca celelalte bannere de azi (CI/CO/GATA)
  const [ciProprietarAzi,setCiProprietarAzi]=useState<any[]>([])
  const [ciPropBannerDismissed,setCiPropBannerDismissed]=useState(()=>{
    try{return localStorage.getItem('ci_prop_banner_'+aziLocal())==='1'}catch{return false}
  })
  // aceeasi idee, pentru check-out azi ("astazi pleaca oaspetele X")
  const [coProprietarAzi,setCoProprietarAzi]=useState<any[]>([])
  const [coPropBannerDismissed,setCoPropBannerDismissed]=useState(()=>{
    try{return localStorage.getItem('co_prop_banner_'+aziLocal())==='1'}catch{return false}
  })
  // Lista unificata "Mesaje de azi" — inlocuieste cele 6 wizard-uri pas-cu-pas separate
  // (checkout/check-in/acces/cele 3 tipuri de notificare proprietar), cerut direct: o singura
  // imagine de ansamblu, cu telefon si text editabile pe loc, si bifa per-mesaj la trimitere
  // (nu doar un flag global "toate trimise" la finalul unui stepper).
  const [mesajeListOpen,setMesajeListOpen]=useState(false)
  const [mesajOverrides,setMesajOverrides]=useState<Record<string,{telefon?:string;mesaj?:string}>>({})
  const [editingMesajId,setEditingMesajId]=useState<string|null>(null)
  const [mesajeActiveTab,setMesajeActiveTab]=useState<string>('toate')
  // Starea mesajelor de azi (trimis / sarit) se salveaza in BAZA (setari: "mesaje_zi_AAAA-LL-ZZ"), nu doar pe
  // dispozitiv - cerut direct, ca telefonul si laptopul sa vada acelasi lucru. Fara migrare: o inregistrare
  // pe zi in tabela setari existenta, {idMesaj: {s:'t'|'s', la: ISO}}. localStorage ramane doar cache
  // (pornire instant / offline); se reciteste din baza la 20s si la deschiderea mesajelor.
  const ziLocala=()=>{ const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
  const cheieMesajeZi=()=>'mesaje_zi_'+ziLocala()
  const citesteLocal=(k:string)=>{ try{ const raw=localStorage.getItem(k+'_'+ziLocala())||localStorage.getItem(k+'_'+aziLocal()); return raw?new Set<string>(JSON.parse(raw)):new Set<string>() }catch{ return new Set<string>() } }
  const [mesajeSentIds,setMesajeSentIds]=useState<Set<string>>(()=>citesteLocal('mesaje_trimise'))
  const [mesajeAnulateIds,setMesajeAnulateIds]=useState<Set<string>>(()=>citesteLocal('mesaje_anulate'))
  // ora la care s-a trimis fiecare mesaj azi (din baza) - pentru "↩ Inapoi la ultimul trimis" chiar si dupa
  // inchiderea ferestrei / reincarcare, pe orice dispozitiv
  const [trimiseLa,setTrimiseLa]=useState<Record<string,string>>({})
  function aplicaStare(stare:Record<string,{s:string;la?:string}>){
    const t=new Set<string>(), sa=new Set<string>(), la:Record<string,string>={}
    for(const [id,v] of Object.entries(stare)){ if(v?.s==='t'){ t.add(id); la[id]=v.la||'' } else if(v?.s==='s') sa.add(id) }
    setMesajeSentIds(t); setMesajeAnulateIds(sa); setTrimiseLa(la)
    try{ localStorage.setItem('mesaje_trimise_'+ziLocala(),JSON.stringify([...t])); localStorage.setItem('mesaje_anulate_'+ziLocala(),JSON.stringify([...sa])) }catch{}
  }
  async function citesteStareMesaje(): Promise<Record<string,{s:string;la?:string}>|null>{
    const {data,error}=await supabase.from('setari').select('valoare').eq('cheie',cheieMesajeZi()).maybeSingle()
    if(error) return null
    try{ const v=JSON.parse(data?.valoare||'{}'); return v&&typeof v==='object'?v:{} }catch{ return {} }
  }
  // Scriere = citeste starea proaspata din baza, aplica o singura schimbare, salveaza (ca doua dispozitive
  // care trimit aproape simultan sa nu-si stearga una alteia mesajele marcate)
  async function salveazaStareMesaj(id:string,s:'t'|'s'|null){
    const stare=(await citesteStareMesaje())||{}
    if(s) stare[id]={s,la:new Date().toISOString()}; else delete stare[id]
    await supabase.from('setari').upsert({cheie:cheieMesajeZi(),valoare:JSON.stringify(stare)},{onConflict:'cheie'})
    aplicaStare(stare)
  }
  async function sincronizeazaStareMesaje(){
    const stare=await citesteStareMesaje()
    if(!stare) return
    // Prima data: ce era marcat doar local pe acest dispozitiv (inainte de salvarea in baza) urca in baza
    const loc:Record<string,{s:string;la?:string}>={}
    citesteLocal('mesaje_trimise').forEach(id=>{ if(!stare[id]) loc[id]={s:'t'} })
    citesteLocal('mesaje_anulate').forEach(id=>{ if(!stare[id]) loc[id]={s:'s'} })
    let migrat=false
    try{ migrat=localStorage.getItem('mesaje_migrat_'+ziLocala())==='1' }catch{}
    if(!migrat&&Object.keys(loc).length){
      const st={...stare,...loc}
      await supabase.from('setari').upsert({cheie:cheieMesajeZi(),valoare:JSON.stringify(st)},{onConflict:'cheie'})
      try{ localStorage.setItem('mesaje_migrat_'+ziLocala(),'1') }catch{}
      aplicaStare(st); return
    }
    try{ localStorage.setItem('mesaje_migrat_'+ziLocala(),'1') }catch{}
    aplicaStare(stare)
  }
  useEffect(()=>{
    sincronizeazaStareMesaje()
    // la 20 s doar cu tabul vizibil, fără cereri suprapuse, imediat la revenire (Update 375)
    return verificaPeriodic(sincronizeazaStareMesaje,20000)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  useEffect(()=>{ if(mesajeListOpen){ sincronizeazaStareMesaje(); citesteCuratenie() } },[mesajeListOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  function marcheazaMesajTrimis(id:string){
    setMesajeSentIds(prev=>{ const n=new Set(prev); n.add(id); return n })
    setTrimiseLa(prev=>({...prev,[id]:new Date().toISOString()}))
    salveazaStareMesaj(id,'t')
  }
  // "Marcheaza netrimis" - un mesaj trimis gresit revine in coada, ca sa-l corectezi si sa-l retrimiti
  function marcheazaNetrimis(id:string){
    setMesajeSentIds(prev=>{ const n=new Set(prev); n.delete(id); return n })
    setTrimiseLa(prev=>{ const c={...prev}; delete c[id]; return c })
    salveazaStareMesaj(id,null)
  }
  // Ascunde mesajul din lista de azi (nu se sterge nimic din rezervare/proprietar)
  // „Proprietar · rezervare nouă” nu e legat de o zi (ramane pana e notificat) -> stergerea se salveaza si pe
  // rezervare (proprietar_notificat), altfel revenea a doua zi (cerut direct: „le tot șterg și nu se salvează”).
  // Ramane in lista de azi la „Șterse azi”, de unde „Readu” il pune inapoi si in baza.
  const propNouId=(id:string)=>id.startsWith('propn-')?id.slice(6):null
  function anuleazaMesaj(id:string){
    setMesajeAnulateIds(prev=>{ const n=new Set(prev); n.add(id); return n })
    salveazaStareMesaj(id,'s')
    const rid=propNouId(id); if(rid) supabase.from('rezervari').update({proprietar_notificat:true}).eq('id',rid).then(()=>{})
  }
  function restaureazaMesaj(id:string){
    setMesajeAnulateIds(prev=>{ const n=new Set(prev); n.delete(id); return n })
    salveazaStareMesaj(id,null)
    const rid=propNouId(id); if(rid) supabase.from('rezervari').update({proprietar_notificat:false}).eq('id',rid).then(()=>{})
  }
  // Fila deschisa in "Mesaje pe rand" (si deep-link din notificare: /?mesaje=sosiri)
  const [mesajeFila,setMesajeFila]=useState<FilaMesaje>('dim')
  function deschideMesaje(f?:FilaMesaje){ if(f) setMesajeFila(f); setMesajeListOpen(true) }
  useEffect(()=>{
    try{
      const q=new URLSearchParams(window.location.search).get('mesaje')
      if(q&&['dim','mul','rec','sos','prop','numere'].includes(q)){ deschideMesaje(q as FilaMesaje); window.history.replaceState(null,'','/') }
    }catch{}
  },[])
  // Rezervari din azi + urmatoarele 30 de zile FARA telefon (cerut direct: sa le completam din timp, nu in ziua sosirii;
  // Update 333: „avem încă o rezervare la GS08 unde nu apare la numere lipsă” - era la 10 zile, fereastra era de 3 zile,
  // iar telefonul gol salvat ca text '' nu era prins) - fila "Numere lipsa"; emailul / codul platformei vin din 5starDesk
  const [numereLipsa,setNumereLipsa]=useState<NumarLipsa[]>([])
  async function loadNumereLipsa(){
    const azi=new Date(); const pana=new Date(); pana.setDate(pana.getDate()+30)
    const f=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    const {data}=await supabase.from('rezervari').select('id,nume_client,data_checkin,data_checkout,canal,camera_semnalata,cod_rezervare_platforma,email_client,apartament:apartamente(nota,nume)')
      .or('telefon_client.is.null,telefon_client.eq.').neq('status_rezervare','anulata').gte('data_checkin',f(azi)).lte('data_checkin',f(pana)).order('data_checkin')
    setNumereLipsa((data||[]).filter((r:any)=>r.camera_semnalata!=='NEALOCAT').map((r:any)=>({id:r.id,nume_client:r.nume_client,data_checkin:r.data_checkin,data_checkout:r.data_checkout,canal:r.canal,nota:r.apartament?.nota,apt:r.apartament?.nume,cod:r.cod_rezervare_platforma||undefined,email:r.email_client||undefined})))
  }
  useEffect(()=>{ loadNumereLipsa() },[])
  async function salveazaNumarRezervare(rezId:string,tel:string){
    const {error}=await supabase.from('rezervari').update({telefon_client:tel}).eq('id',rezId)
    if(error) return false
    const upd=(l:any[])=>l.map((r:any)=>r.id===rezId?{...r,telefon_client:tel}:r)
    setCheckinAzi(upd); setCheckoutAzi(upd)
    return true
  }
  // Curatenia gata se reciteste periodic, ca datele de acces sa intre singure in coada cand staff-ul termina.
  // Cu „Mesaje de azi” deschis: la 8 secunde (cerut direct: „să apară aici informațiile de acces imediat ce locația e
  // setată în aplicație ca e gata” - cartonasul „Confirmare” devine „Date acces” fara reincarcare); altfel la 30s.
  // Si imediat cand revii pe tab / in aplicatie.
  useEffect(()=>{
    const id=setInterval(()=>{ if(document.visibilityState==='visible') citesteCuratenie() },mesajeListOpen?8000:30000)
    const laRevenire=()=>{ if(document.visibilityState==='visible') citesteCuratenie() }
    document.addEventListener('visibilitychange',laRevenire); window.addEventListener('focus',laRevenire)
    return ()=>{ clearInterval(id); document.removeEventListener('visibilitychange',laRevenire); window.removeEventListener('focus',laRevenire) }
  },[mesajeListOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  function updateMesajOverride(id:string,patch:{telefon?:string;mesaj?:string}){
    setMesajOverrides(prev=>({...prev,[id]:{...prev[id],...patch}}))
  }
  useEffect(()=>{ if(mesajeListOpen) setMesajeActiveTab('toate') },[mesajeListOpen])
  const [translatingMesajId,setTranslatingMesajId]=useState<string|null>(null)
  const [mesajeTraduseIds,setMesajeTraduseIds]=useState<Set<string>>(new Set())
  async function traduceMesaj(task:{id:string;mesaj:string}){
    setTranslatingMesajId(task.id)
    try{
      const res=await fetch('/api/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:task.mesaj})})
      const data=await res.json()
      if(data.translated){
        updateMesajOverride(task.id,{mesaj:data.translated})
        setMesajeTraduseIds(prev=>new Set(prev).add(task.id))
      }
    }catch{}
    setTranslatingMesajId(null)
  }
  // "Rezolvat" = trimis SAU anulat — altfel un banner cu mesaje doar anulate (nu trimise)
  // ramanea vizibil la nesfarsit, fiindca nimic nu ajungea vreodata in mesajeSentIds.
  function toateTrimise(list:any[],idPrefix:string){
    return list.length>0 && list.every((r:any)=>mesajeSentIds.has(idPrefix+r.id)||mesajeAnulateIds.has(idPrefix+r.id)||(idPrefix==='co-'&&eliberateIds.has(r.apartament?.id)))
  }
  // Ora check-in-ului (15:00) schimba mesajul zilei de sosire (cerut direct): pana la 15:00 = confirmarea
  // ("va trimitem accesul cand e gata"); de la 15:00 = datele de acces, pentru toate sosirile de azi, chiar
  // daca staff-ul n-a marcat inca curatenia gata, iar confirmarea netrimisa nu mai are rost si iese din coada.
  // Inainte de 15:00, accesul apare (ca pana acum) cand curatenia e marcata gata.
  const ORA_CHECKIN = 15
  const [oraAcum,setOraAcum]=useState(()=>new Date().getHours())
  useEffect(()=>{ const id=setInterval(()=>setOraAcum(new Date().getHours()),30000); return ()=>clearInterval(id) },[])
  const dupaCheckin = oraAcum>=ORA_CHECKIN
  const ORA_MULTUMIRE = 16
  const gataCheckinsAzi = checkinAzi.filter((r:any)=>dupaCheckin||curatGata(r.apartament?.id))
  // Si rezervarile FARA telefon intra in mesaje (cerut direct: Booking nu mai trimite toate numerele) -
  // apar marcate "fara numar", cu camp de completat manual, nu dispar din lista
  const coMesajeTrimise = toateTrimise(checkoutAzi,'co-')
  const ciMesajeTrimise = toateTrimise(checkinAzi,'ci-')
  const gataMesajeTrimise = toateTrimise(gataCheckinsAzi,'gata-')
  const ciPropMesajeTrimise = toateTrimise(ciProprietarAzi,'propci-')
  const coPropMesajeTrimise = toateTrimise(coProprietarAzi,'propco-')

  type MesajTask = { id:string; rawId:string; categorie:string; icon:string; accent:string; titluCategorie:string; nume:string; nota?:string; linie2?:string; codPlatforma?:string; canalLabel?:string; telefon:string; mesaj:string; faraTelefon?:boolean; apt?:string }
  const mesajeTasksToate: MesajTask[] = useMemo(()=>{
    const tasks: MesajTask[] = []
    checkoutAzi.forEach((r:any)=>{
      const id='co-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'checkout',icon:'🌅',accent:'#B29BD9',titluCategorie:'Checkout',
        nume:r.nume_client,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:r.apartament?.nume,
        telefon:ov?.telefon??r.telefon_client??'',faraTelefon:!r.telefon_client,mesaj:ov?.mesaj??msgCheckoutGen(r,sabloaneCO)})
    })
    // Mesajul de multumire DUPA check-out (cerut direct, textul utilizatorului): apare dupa ce mesajul de check-out
    // e trimis sau apartamentul e marcat „Eliberat” si ramane doar pana la 16:00 in ziua plecarii, apoi dispare.
    if(oraAcum<ORA_MULTUMIRE) checkoutAzi.forEach((r:any)=>{
      if(!mesajeSentIds.has('co-'+r.id)&&!eliberateIds.has(r.apartament?.id)) return
      const id='mul-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'multumire',icon:'🙏',accent:'#6CC28F',titluCategorie:'Mulțumire după plecare',
        nume:r.nume_client,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:r.apartament?.nume,
        telefon:ov?.telefon??r.telefon_client??'',faraTelefon:!r.telefon_client,mesaj:ov?.mesaj??textMultumireImplicit()})
    })
    // Cererea de recenzie Facebook (cerut direct: „altă secțiune de mesaje, alegem noi pe care să trimitem în funcție de
    // cum reacționează oaspeții”) - optionala, pentru oaspetii plecati azi; ca si multumirea, doar pana la 16:00
    // (raportat direct: „trebuiau să fie active până la 16:00”), nu intra la „de trimis”
    if(oraAcum<ORA_MULTUMIRE) checkoutAzi.forEach((r:any)=>{
      if(!mesajeSentIds.has('co-'+r.id)&&!eliberateIds.has(r.apartament?.id)) return
      const id='rec-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'recenzie',icon:'⭐',accent:'#60A5FA',titluCategorie:'Recenzie Facebook (opțional)',
        nume:r.nume_client,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:r.apartament?.nume,
        telefon:ov?.telefon??r.telefon_client??'',faraTelefon:!r.telefon_client,mesaj:ov?.mesaj??MSG_RECENZIE_FB})
    })
    checkinAzi.forEach((r:any)=>{
      // dupa 15:00 SAU cu curatenia gata: confirmarea netrimisa nu mai are rost, ramane doar mesajul cu datele de acces
      // (cerut direct: „n-are sens să apară ambele”)
      if((dupaCheckin||curatGata(r.apartament?.id))&&!mesajeSentIds.has('ci-'+r.id)) return
      const id='ci-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'checkin',icon:'👋',accent:'#E3C77A',titluCategorie:'Check-in',
        nume:r.nume_client,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:r.apartament?.nume,
        codPlatforma:r.cod_rezervare_platforma||undefined,canalLabel:CANALE_LABEL[r.canal]||r.canal,
        telefon:ov?.telefon??r.telefon_client??'',faraTelefon:!r.telefon_client,mesaj:ov?.mesaj??cuLinkFisa(msgCheckin(r,sabloaneSetari.checkin_confirmare),r,!!ghidApts?.has(r.apartament?.id))})
    })
    gataCheckinsAzi.forEach((r:any)=>{
      const id='gata-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'gata',icon:'🔑',accent:'#7BC8FF',titluCategorie:'Acces',
        nume:r.nume_client,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:r.apartament?.nume,
        telefon:ov?.telefon??r.telefon_client??'',faraTelefon:!r.telefon_client,mesaj:ov?.mesaj??cuLinkGhid(msgGataAcces(r,sabloaneGata),r.apartament,ghidApts,true,r)})
    })
    propNotif.forEach((r:any)=>{
      const tel=r.apartament?.proprietar?.telefon
      if(!tel) return
      const id='propn-'+r.id, ov=mesajOverrides[id]
      tasks.push({id,rawId:r.id,categorie:'prop-nou',icon:'🏠',accent:'#A497D6',titluCategorie:'Proprietar · rezervare nouă',
        nume:r.apartament?.proprietar?.nume||r.apartament?.nume,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:`Client: ${r.nume_client}`,
        telefon:ov?.telefon??tel,mesaj:ov?.mesaj??msgProprietar(r)})
    })
    ciProprietarAzi.forEach((r:any)=>{
      const id='propci-'+r.id, ov=mesajOverrides[id], tel=r.apartament.proprietar.telefon
      tasks.push({id,rawId:r.id,categorie:'prop-ci',icon:'🔑',accent:'#A497D6',titluCategorie:'Proprietar · check-in azi',
        nume:r.apartament?.proprietar?.nume,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:`Oaspete: ${r.nume_client} · ${r.nr_nopti||'?'} nopți`,
        telefon:ov?.telefon??tel,mesaj:ov?.mesaj??msgCheckinProprietar(r)})
    })
    coProprietarAzi.forEach((r:any)=>{
      const id='propco-'+r.id, ov=mesajOverrides[id], tel=r.apartament.proprietar.telefon
      tasks.push({id,rawId:r.id,categorie:'prop-co',icon:'🚪',accent:'#A497D6',titluCategorie:'Proprietar · check-out azi',
        nume:r.apartament?.proprietar?.nume,nota:r.apartament?.nota,apt:r.apartament?.nume,linie2:`Oaspete: ${r.nume_client}`,
        telefon:ov?.telefon??tel,mesaj:ov?.mesaj??msgCheckoutProprietar(r)})
    })
    return tasks
  },[checkoutAzi,checkinAzi,gataCheckinsAzi,propNotif,ciProprietarAzi,coProprietarAzi,sabloaneCO,sabloaneSetari,sabloaneGata,ghidApts,curatateInainte,curatenieAzi,curatenieGataIds,mesajOverrides,dupaCheckin,mesajeSentIds,eliberateIds,oraAcum])
  // reminder de check-out pentru un apartament deja eliberat (si netrimis) -> scos automat
  const eliberatAuto=(t:MesajTask)=>t.categorie==='checkout'&&!mesajeSentIds.has(t.id)&&!!checkoutAzi.find((r:any)=>r.id===t.rawId&&eliberateIds.has(r.apartament?.id))
  const mesajeTasks = useMemo(()=>mesajeTasksToate.filter(t=>!mesajeAnulateIds.has(t.id)&&!eliberatAuto(t)),
    [mesajeTasksToate,mesajeAnulateIds,eliberateIds,mesajeSentIds,checkoutAzi]) // eslint-disable-line react-hooks/exhaustive-deps
  // „Șterse azi” in fereastra de mesaje: sterse de tine (se pot readuce) + scoase automat (apartament eliberat)
  const mesajeSterse = useMemo(()=>mesajeTasksToate.filter(t=>mesajeAnulateIds.has(t.id)||eliberatAuto(t)).map(t=>({id:t.id,nume:t.nume,nota:t.nota,apt:t.apt,titluCategorie:t.titluCategorie,motiv:(mesajeAnulateIds.has(t.id)?'sters':'eliberat') as 'sters'|'eliberat'})),
    [mesajeTasksToate,mesajeAnulateIds,eliberateIds,mesajeSentIds,checkoutAzi]) // eslint-disable-line react-hooks/exhaustive-deps

  // Numar adaugat manual la o rezervare fara telefon -> salvat in rezervare (o singura data,
  // apoi apare peste tot: Rezervari, Calendar, mesajele de maine etc.)
  async function salveazaTelefonRezervare(task: MesajTask){
    const tel=(task.telefon||'').trim()
    if(!tel||!task.faraTelefon) return
    const {error}=await supabase.from('rezervari').update({telefon_client:tel}).eq('id',task.rawId)
    if(error) return
    const upd=(l:any[])=>l.map((r:any)=>r.id===task.rawId?{...r,telefon_client:tel}:r)
    setCheckinAzi(upd); setCheckoutAzi(upd)
  }
  // Sugestie de numar din rezervarile anterioare ale aceluiasi client (acelasi nume exact)
  const [telSugestii,setTelSugestii]=useState<Record<string,string>>({})
  useEffect(()=>{
    if(!mesajeListOpen) return
    const nume=[...new Set([...mesajeTasks.filter(t=>t.faraTelefon).map(t=>t.nume),...numereLipsa.map(n=>n.nume_client)].filter(Boolean))]
    if(!nume.length) return
    supabase.from('rezervari').select('nume_client,telefon_client,data_checkin').in('nume_client',nume)
      .not('telefon_client','is',null).order('data_checkin',{ascending:false})
      .then(({data})=>{ const m:Record<string,string>={}; (data||[]).forEach((r:any)=>{ if(!m[r.nume_client]) m[r.nume_client]=r.telefon_client }); setTelSugestii(m) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[mesajeListOpen])

  function trimiteMesajTask(task: MesajTask){
    if(task.faraTelefon&&task.telefon.trim()) salveazaTelefonRezervare(task)
    marcheazaMesajTrimis(task.id)
    if(task.categorie==='prop-nou') marcheazaNotificatProprietar(task.rawId)
  }

  useEffect(()=>{loadData()},[])
  useEffect(()=>{loadPropNotif()},[])
  useEffect(()=>{loadCiProprietarAzi()},[])
  useEffect(()=>{loadCoProprietarAzi()},[])

  // Rezervare creata/modificata din alt loc (ex. „Preia din captură”) -> reincarcare imediata
  useEffect(() => {
    const f = () => { loadData(); loadPropNotif(); loadCiProprietarAzi(); loadCoProprietarAzi() }
    window.addEventListener('rezervari:modificate', f)
    return () => window.removeEventListener('rezervari:modificate', f)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadCiProprietarAzi(){
    try{
      const today0=aziLocal()
      const {data}=await supabase.from('rezervari')
        .select('id,nume_client,data_checkin,data_checkout,nr_nopti,camera_semnalata,apartament:apartamente!inner(id,nume,nota,proprietar:proprietari!inner(id,nume,telefon))')
        .eq('data_checkin',today0)
        .neq('status_rezervare','anulata')
      // un singur mesaj pe apartament pe zi (rezervarile introduse de doua ori ar trimite proprietarului acelasi mesaj de doua ori) + fara rezervarile ramase fara camera in 5starDesk
      setCiProprietarAzi(dedupeByApt((data||[]).filter((r:any)=>notificaProprietar(r)&&r.camera_semnalata!=='NEALOCAT')))
    }catch{}
  }
  function msgCheckinProprietar(r:any){
    const apt = String(r.apartament?.nume || 'apartament').trim()
    const propNume = firstName(r.apartament?.proprietar?.nume || '')
    const nopti = r.nr_nopti
    return `Bună ziua${propNume?', '+propNume:''}! 👋\n\nAstăzi ajunge oaspetele *${r.nume_client}* la *${apt}*, pentru *${nopti||'?'}* ${nopti===1?'noapte':'nopți'}.\n\nVă rugăm să ne anunțați când locația e pregătită pentru check-in!\n\nEchipa AB Homes Iași`
  }
  async function loadCoProprietarAzi(){
    try{
      const today0=aziLocal()
      const {data}=await supabase.from('rezervari')
        .select('id,nume_client,data_checkin,data_checkout,nr_nopti,camera_semnalata,apartament:apartamente!inner(id,nume,nota,proprietar:proprietari!inner(id,nume,telefon))')
        .eq('data_checkout',today0)
        .neq('status_rezervare','anulata')
      // un singur mesaj pe apartament pe zi (rezervarile introduse de doua ori ar trimite proprietarului acelasi mesaj de doua ori) + fara rezervarile ramase fara camera in 5starDesk
      setCoProprietarAzi(dedupeByApt((data||[]).filter((r:any)=>notificaProprietar(r)&&r.camera_semnalata!=='NEALOCAT')))
    }catch{}
  }
  function msgCheckoutProprietar(r:any){
    const apt = String(r.apartament?.nume || 'apartament').trim()
    const propNume = firstName(r.apartament?.proprietar?.nume || '')
    return `Bună ziua${propNume?', '+propNume:''}! 👋\n\nAstăzi pleacă oaspetele *${r.nume_client}* de la *${apt}*.\n\nVă mulțumim!\nEchipa AB Homes Iași`
  }

  async function loadPropNotif(){
    try{
      const {data}=await supabase.from('rezervari')
        .select('id,nume_client,data_checkin,data_checkout,nr_nopti,nr_persoane,valoare_bruta,suma_incasata,moneda,apartament:apartamente!inner(id,nume,nota,proprietar:proprietari!inner(id,nume,telefon))')
        .or('proprietar_notificat.is.null,proprietar_notificat.eq.false')
        .neq('status_rezervare','anulata')
        .gte('data_checkout',aziLocal()) // rezervarile deja terminate nu mai au rost ca „rezervare nouă” catre proprietar
      setPropNotif((data||[]).filter((r:any)=>notificaProprietar(r)))
    }catch{}
  }
  async function marcheazaNotificatProprietar(id:string){
    await supabase.from('rezervari').update({proprietar_notificat:true}).eq('id',id)
    setPropNotif(prev=>prev.filter(x=>x.id!==id))
  }
  async function ignoraToateNotificarileProprietar(){
    const ids=propNotif.map((r:any)=>r.id)
    if(!ids.length) return
    await supabase.from('rezervari').update({proprietar_notificat:true}).in('id',ids)
    setPropNotif([])
  }


  const now=new Date()
  const luna=now.getMonth()+1
  const an=now.getFullYear()
  const pad=(n:number)=>String(n).padStart(2,'0')
  const todayStr=format(now,'yyyy-MM-dd')

  async function loadData(){
    setLoading(true)
    setLoadError(false)
    // Bail safety: dacă toate query-urile atârnă (ex. rețea blocată), forțăm ieșirea după 13s
    const bail=setTimeout(()=>{ setLoading(false); setLoadError(true) },20000)
    try{
    // Curatenie - PRIMUL query, independent
    const today0=aziLocal()
    const [{data:coCur0,error:e1},{data:ciCur0,error:e2}]=await Promise.all([
      supabase.from('rezervari').select('id,nume_client,nr_persoane,apartament:apartamente(id,nume,nota,adresa)').eq('data_checkout',today0).neq('status_rezervare','anulata'),
      supabase.from('rezervari').select('id,nume_client,nr_persoane,apartament:apartamente(id,nume,nota,adresa)').eq('data_checkin',today0).neq('status_rezervare','anulata'),
    ])
    setCoAziCur(dedupeByApt(coCur0||[]))
    setCiAziCur(dedupeByApt(ciCur0||[]))
    const primaZiLuna=format(new Date(an,luna-1,1),'yyyy-MM-dd')
    const ultimaZiLuna=format(new Date(an,luna,0),'yyyy-MM-dd')
    // Apartamente in administrare (ale proprietarilor), unde firma castiga DOAR comisionul - dupa tipul de
    // comision setat in Apartamente, nu o lista fixa (era hardcodat VM07+CG40, iar Comfy & Chic, Cherry 2 si
    // Cherry 3, adaugate ulterior, intrau integral la incasarile firmei - raportat direct: "sa fie corecte")
    const {data:apComision}=await supabase.from('apartamente').select('id,nota,comision_tip,comision_procent,comision_fix').neq('comision_tip','fara_comision')
    const aptComision=new Map<string,any>((apComision||[]).map((a:any)=>[a.id,a]))
    const idsComision=new Set(aptComision.keys())
    // Net dupa comisionul platformei (Airbnb 15% / Booking 17%, + TVA pe comision) - aceeasi formula peste tot
    const netPlatforma=(brut:number,canal:string)=>{ const c=(canal||'').toLowerCase(); return c==='airbnb'?brut*0.85*(1-0.21*0.15):c==='booking'?brut*0.83*(1-0.21*0.17):brut }
    // Comisionul firmei dintr-o rezervare (partea din luna) a unui apartament in administrare; partea fixa
    // lunara (fix_lunar/mixt) se adauga separat, o data pe apartament
    const comisionRez=(r:any,brut:number)=>{ const a=aptComision.get(r.apartament_id); if(!a) return 0; const pc=Number(a.comision_procent||0)/100
      if(a.comision_tip==='procent_brut') return brut*pc
      if(a.comision_tip==='fix_lunar') return 0
      return netPlatforma(brut,r.canal)*pc }  // procent_net_platforme / procent_net_dupa_costuri (costurile nu se stiu aici) / mixt
    const comisionFixLunar=(aptIds:Set<string>)=>[...aptIds].reduce((s,id)=>{ const a=aptComision.get(id); return s+((a&&(a.comision_tip==='fix_lunar'||a.comision_tip==='mixt'))?Number(a.comision_fix||0):0) },0)
    // 5starDesk i-a scos camera (ex: C64 dat unei rezervari lungi) -> nu ocupa apartamentul, nu se numara
    // la incasari/ocupare pana nu primeste iar o camera (altfel C64 avea 45 de nopti in octombrie)
    const activaPeCamera=(r:any)=>r.camera_semnalata!=='NEALOCAT'

    const [
      {count:apCount},{data:rezAziCount},{data:rezLuna},
      {data:ciAzi},{data:coAzi},{data:recente},{data:deconturi},{count:taskCount},
      {data:aptData},{data:chData},{data:actRez},{count:rezLunaCount},
    ]=await Promise.all([
      // apartamente active
      supabase.from('apartamente').select('*',{count:'exact',head:true}).eq('status','activ'),
      // rezervari active ACUM (checkin<=azi, checkout>azi)
      supabase.from('rezervari').select('apartament_id').neq('status_rezervare','anulata').lte('data_checkin',todayStr).gt('data_checkout',todayStr),
      // rezervari care se suprapun cu luna curenta (checkin <= sfarsit luna SI checkout > inceput luna)
      supabase.from('rezervari').select('*').lte('data_checkin',ultimaZiLuna).gt('data_checkout',primaZiLuna).neq('status_rezervare','anulata'),
      // checkin azi
      supabase.from('rezervari').select('*,apartament:apartamente(id,nume,nota,adresa,mesaj_checkin,mesaj_checkout)').eq('data_checkin',todayStr).neq('status_rezervare','anulata').order('data_checkin'),
      // checkout azi
      supabase.from('rezervari').select('*,apartament:apartamente(id,nume,nota,adresa,mesaj_checkin,mesaj_checkout)').eq('data_checkout',todayStr).neq('status_rezervare','anulata').order('data_checkout'),
      // rezervari recente
      supabase.from('rezervari').select('*,apartament:apartamente(nume,comision_procent)').order('created_at',{ascending:false}).limit(8),
      // deconturi neplatite
      supabase.from('deconturi').select('*').in('status',['draft','aprobat']),
      // taskuri urgente
      supabase.from('taskuri').select('*',{count:'exact',head:true}).eq('prioritate','urgenta').eq('status','de_facut'),
      // apartamente
      supabase.from('apartamente').select('id,nume,nota,exclus_statistici').eq('status','activ').order('nume'),
      // cheltuieli luna curenta
      supabase.from('cheltuieli').select('id,apartament_id,categorie,descriere,valoare,status,data').gte('data',`${an}-${pad(luna)}-01`).lte('data', ultimaZiLunaStr(an, luna)),
      // rezervari active acum cu detalii
      supabase.from('rezervari').select('*,apartament:apartamente(id,nume,nota)').in('status_rezervare',['confirmata','finalizata']).lte('data_checkin',todayStr).gt('data_checkout',todayStr).order('data_checkout'),
      // rezervari in luna curenta (count)
      supabase.from('rezervari').select('*',{count:'exact',head:true}).neq('status_rezervare','anulata').gte('data_checkin',primaZiLuna).lte('data_checkin',ultimaZiLuna),
    ])
    // Pro-rata helper: nopti in luna curenta / total nopti * suma bruta (identic cu 5starDesk)
    const primaZiLunaPlusUna = format(new Date(an,luna,1),'yyyy-MM-dd') // prima zi luna viitoare
    function proRataLuna(r: any): number {
      const brut = valRez(r)
      const totalNopti = Number(r.nr_nopti || 0) || Math.max(1, Math.ceil((new Date(r.data_checkout).getTime()-new Date(r.data_checkin).getTime())/86400000))
      // nopti care se suprapun cu luna curenta
      const ciDate = r.data_checkin < primaZiLuna ? primaZiLuna : r.data_checkin
      const coDate = r.data_checkout > primaZiLunaPlusUna ? primaZiLunaPlusUna : r.data_checkout
      const noptiInLuna = Math.max(0, Math.ceil((new Date(coDate).getTime()-new Date(ciDate).getTime())/86400000))
      if (noptiInLuna <= 0) return 0
      if (noptiInLuna >= totalNopti) return brut
      return Math.round(brut / totalNopti * noptiInLuna * 100) / 100
    }
    // rezervarile in valuta -> lei (curs BNR din ziua check-in-ului)
    const rezLunaL = await laLei(rezLuna)
    const rezLunaToate = rezLunaL
    const rezLunaCam = rezLunaToate.filter(activaPeCamera)
    // incasari brute = suma pro-rata pentru rezervarile active in luna curenta
    const inc = rezLunaCam.reduce((s:number,r:any) => s + proRataLuna(r), 0)
    // incasari nete = brut - comision platforma (Airbnb 15%+TVA, Booking 17%+TVA, direct 0%)
    const incNet = rezLunaCam.reduce((s:number,r:any) => {
      return s + netPlatforma(proRataLuna(r), r.canal)
    }, 0)
    // comisioane firma = din toate apartamentele in administrare (pro-rata), dupa tipul/procentul lor
    const rezComision=rezLunaCam.filter((r:any)=>idsComision.has(r.apartament_id))
    const com=Math.round(rezComision.reduce((s:number,r:any)=>s+comisionRez(r,proRataLuna(r)),0)+comisionFixLunar(new Set(rezComision.map((r:any)=>r.apartament_id))))
    // Filtrat: identic cu Calendar Sume (pro-rata overlap), fara apartamentele in administrare (acolo firma ia doar comisionul)
    const rezFiltrate=rezLunaCam.filter((r:any)=>!idsComision.has(r.apartament_id))
    const filtBrut=Math.round(rezFiltrate.reduce((s:number,r:any)=>s+proRataLuna(r),0))
    const filtNet=Math.round(rezFiltrate.reduce((s:number,r:any)=>s+netPlatforma(proRataLuna(r),r.canal),0))
    // Grad ocupare lunar: nopti ocupate / (apartamente_cu_rezervari_in_luna * zile_luna)
    // Identic cu 5starDesk: doar apartamentele care au cel putin o rezervare in luna
    const zileLuna = new Date(an, luna, 0).getDate()
    const apteWithRez = new Set(rezLunaCam.map((r:any)=>r.apartament_id).filter(Boolean))
    const nrApteGrad = apteWithRez.size || (apCount||1)
    const totalZileApartamente = nrApteGrad * zileLuna
    let zileOcupate = 0
    for (const r of rezLunaCam) {
      if (!r.data_checkin || !r.data_checkout) continue
      const ci = r.data_checkin < primaZiLuna ? primaZiLuna : r.data_checkin
      const co = r.data_checkout > primaZiLunaPlusUna ? primaZiLunaPlusUna : r.data_checkout
      const nopti = Math.max(0, Math.ceil((new Date(co).getTime()-new Date(ci).getTime())/86400000))
      zileOcupate += nopti
    }
    const gradOcupareReal = totalZileApartamente > 0 ? Math.round((zileOcupate / totalZileApartamente) * 100) : 0
    // Aceeasi luna, anul trecut (luna intreaga) - aceleasi formule ca mai sus; non-blocking
    void (async()=>{ try{
      const anAT=an-1, primaAT=`${anAT}-${pad(luna)}-01`, ultimaAT=ultimaZiLunaStr(anAT,luna), primaDupaAT=format(new Date(anAT,luna,1),'yyyy-MM-dd'), zileAT=new Date(anAT,luna,0).getDate()
      const [{data:rAT},{count:cAT}]=await Promise.all([
        supabase.from('rezervari').select('apartament_id,data_checkin,data_checkout,nr_nopti,suma_incasata,valoare_bruta,moneda,canal,camera_semnalata').lte('data_checkin',ultimaAT).gt('data_checkout',primaAT).neq('status_rezervare','anulata').limit(5000),
        supabase.from('rezervari').select('*',{count:'exact',head:true}).neq('status_rezervare','anulata').gte('data_checkin',primaAT).lte('data_checkin',ultimaAT),
      ])
      const noptiIn=(r:any)=>{ const ci=r.data_checkin<primaAT?primaAT:r.data_checkin, co=r.data_checkout>primaDupaAT?primaDupaAT:r.data_checkout; return Math.max(0,Math.ceil((new Date(co).getTime()-new Date(ci).getTime())/86400000)) }
      const pr=(r:any)=>{ const brut=valRez(r), tot=Number(r.nr_nopti||0)||Math.max(1,Math.ceil((new Date(r.data_checkout).getTime()-new Date(r.data_checkin).getTime())/86400000)), n=noptiIn(r)
        if(n<=0) return 0; if(n>=tot) return brut; return Math.round(brut/tot*n*100)/100 }
      const cam=(await laLei(rAT)).filter(activaPeCamera)
      const fil=cam.filter((r:any)=>!idsComision.has(r.apartament_id)), cm=cam.filter((r:any)=>idsComision.has(r.apartament_id))
      const aptsAT=new Set(cam.map((r:any)=>r.apartament_id).filter(Boolean))
      const ocup=cam.reduce((x:number,r:any)=>x+(r.data_checkin&&r.data_checkout?noptiIn(r):0),0)
      setStatsAT({an:anAT,apartamente:aptsAT.size,rezervari:cAT||0,
        incNet:Math.round(fil.reduce((x:number,r:any)=>x+netPlatforma(pr(r),r.canal),0)),incBrut:Math.round(fil.reduce((x:number,r:any)=>x+pr(r),0)),
        comisioane:Math.round(cm.reduce((x:number,r:any)=>x+comisionRez(r,pr(r)),0)+comisionFixLunar(new Set(cm.map((r:any)=>r.apartament_id)))),
        grad:aptsAT.size?Math.round(ocup/(aptsAT.size*zileAT)*100):0,
        // „Taskuri urgente” = cate sunt nerezolvate ACUM; starea din trecut nu se pastreaza, deci nu are cifra 2025
        taskuri:null})
    }catch(e){ console.warn('[an trecut]',e) } })()
    setStats({apartamenteActive:apCount||0,rezervariActive:rezLunaCount||0,incasariLuna:inc,incasariNet:Math.round(incNet),incasariNetFiltrat:filtNet,incasariBrutFiltrat:filtBrut,comisioaneLuna:com,deconturiNeplata:deconturi?.length||0,taskuriUrgente:taskCount||0,gradOcupare:gradOcupareReal})
    // Rezervarile ramase fara camera in 5starDesk (NEALOCAT) nu stau de fapt pe apartamentul din baza -
    // nu primesc mesaje cu acel apartament; le aloci intai din Calendar → "Nealocate"
    const peCamera=(l:any[])=>l.filter((r:any)=>r.camera_semnalata!=='NEALOCAT')
    setCheckinAzi(dedupeByApt(peCamera(ciAzi||[])))
    setCheckoutAzi(dedupeByApt(peCamera(coAzi||[])))
    setRezervariRecente(recente||[])
    setApts(aptData||[])
    setCheltuieli(chData||[])
    setRezervariActive(actRez||[])
    setRezervariCurente(actRez||[])
    // mesaje editate din Setari (confirmare check-in, date acces) — non-blocking
    void supabase.from('setari').select('cheie,valoare').in('cheie',['checkin_confirmare','checkin_acces']).then(({data:stD})=>{
      const stMap:Record<string,string>={}
      ;(stD||[]).forEach((s:any)=>{ if(s.valoare) stMap[s.cheie]=s.valoare })
      setSabloaneSetari(stMap)
    })
    // sabloane checkout — non-blocking, dupa datele principale
    void supabase.from('sabloane_mesaje').select('apartament_id,text').eq('tip','checkout').then(({data:sD})=>{
      const coMap:Record<string,string>={}
      ;(sD||[]).forEach((s:any)=>{ if(s.apartament_id && s.text) coMap[s.apartament_id]=s.text })
      setSabloaneCO(coMap)
    })
    // curatenie gata azi + sabloane mesaj acces — non-blocking
    void citesteCuratenie()
    void supabase.from('sabloane_mesaje').select('apartament_id,text').eq('tip','gata_curatenie').then(({data:sgD})=>{
      const gMap:Record<string,string>={}
      ;(sgD||[]).forEach((s:any)=>{ if(s.text) gMap[s.apartament_id||'__global__']=s.text })
      setSabloaneGata(gMap)
    })
    void aptCuGhid().then(setGhidApts).catch(()=>{})

    // Prognoza: venitul firmei din luna viitoare, pe aceeasi baza ca "Incasari" - noptile din luna viitoare
    // ale fiecarei rezervari (si cele lungi incepute luna asta, ex. BOLOCA 17 oct-31 dec), net de comisionul
    // platformei pe apartamentele proprii + comisionul firmei pe cele in administrare. Inainte: doar
    // rezervarile cu check-in in luna viitoare, integral, inclusiv cele ale proprietarilor.
    const lunaVitoare = luna===12 ? 1 : luna+1
    const anLV = luna===12 ? an+1 : an
    const primaLV = `${anLV}-${String(lunaVitoare).padStart(2,'0')}-01`
    const primaDupaLV = format(new Date(anLV,lunaVitoare,1),'yyyy-MM-dd')
    const ultimaLV = `${anLV}-${String(lunaVitoare).padStart(2,'0')}-${new Date(anLV,lunaVitoare,0).getDate()}`
    const { data: rezLV } = await supabase.from('rezervari')
      .select('*')
      .lte('data_checkin', ultimaLV).gt('data_checkout', primaLV)
      .neq('status_rezervare','anulata')
    const proRataLV=(r:any)=>{ const tot=Math.max(1,Math.round((new Date(r.data_checkout).getTime()-new Date(r.data_checkin).getTime())/86400000))
      const ci=r.data_checkin<primaLV?primaLV:r.data_checkin, co=r.data_checkout>primaDupaLV?primaDupaLV:r.data_checkout
      const n=Math.max(0,Math.round((new Date(co).getTime()-new Date(ci).getTime())/86400000)); return valRez(r)*Math.min(1,n/tot) }
    const rezLVCam=(await laLei(rezLV)).filter(activaPeCamera)
    const incLV = rezLVCam.reduce((s:number,r:any)=>{ const b=proRataLV(r); return s+(idsComision.has(r.apartament_id)?comisionRez(r,b):netPlatforma(b,r.canal)) },0)
      + comisionFixLunar(new Set(rezLVCam.filter((r:any)=>idsComision.has(r.apartament_id)).map((r:any)=>r.apartament_id)))
    // Cheltuieli luna precedenta pentru acoperire
    const prevM = now.getMonth()===0?12:now.getMonth()
    const prevY = now.getMonth()===0?now.getFullYear()-1:now.getFullYear()
    const prevPad = String(prevM).padStart(2,'0')
    const { data: chLP } = await supabase.from('cheltuieli')
      .select('valoare,status')
      .gte('data',`${prevY}-${prevPad}-01`)
      .lte('data', ultimaZiLunaStr(prevY, Number(prevPad)))
    const totalLP = (chLP||[]).reduce((s:number,x:any)=>s+Number(x.valoare||0),0)
    const platiteLP = (chLP||[]).filter((x:any)=>x.status==='validat').reduce((s:number,x:any)=>s+Number(x.valoare||0),0)
    setCheltuieliLP({total:Math.round(totalLP),platite:Math.round(platiteLP)})

    // Cheltuieli luna curenta (din tabelul cheltuieli)
    const { data: chLC } = await supabase.from('cheltuieli')
      .select('valoare').gte('data',`${an}-${pad(luna)}-01`).lte('data', ultimaZiLunaStr(an, Number(pad(luna))))
    const chelLC = (chLC||[]).reduce((s:number,r:any)=>s+Number(r.valoare||0),0)
    setPrognoza({ incasariLV: Math.round(incLV), cheltuieliLC: Math.round(chelLC) })
    // Booking widget - perioada curenta (Vineri-Joi)
    const nowD=new Date(); const dayD=nowD.getDay()
    const diffFri=(dayD+2)%7
    const friD=new Date(nowD); friD.setDate(nowD.getDate()-diffFri); friD.setHours(0,0,0,0)
    const thuD=new Date(friD); thuD.setDate(friD.getDate()+6)
    const payFriD=new Date(friD); payFriD.setDate(friD.getDate()+7)
    const fmtD=(d:Date)=>aziLocal(d)
    const {data:bkRez}=await supabase.from('rezervari').select('valoare_bruta,suma_incasata,moneda,data_checkin,status_plata').eq('canal','booking').neq('status_rezervare','anulata').gte('data_checkout',fmtD(friD)).lte('data_checkout',fmtD(thuD))
    const bkNet=(await laLei(bkRez)).reduce((s:number,r:any)=>s+Number(r.valoare_bruta||r.suma_incasata||0)*0.83,0)
    const bkKey=`booking_period_${fmtD(friD)}`
    const {data:bkSaved}=await supabase.from('setari').select('valoare').eq('cheie',bkKey).maybeSingle()
    const bkStatus=bkSaved?.valoare||(bkRez||[]).every((r:any)=>r.status_plata==='incasat')?'incasat':'urmeaza'
    setBookingWidget({net:Math.round(bkNet),count:(bkRez||[]).length,payDate:fmtD(payFriD),status:bkStatus,from:fmtD(friD),to:fmtD(thuD)})
    // Incasari nete per apartament - calculat din rezLuna+aptData deja incarcate
    const aptMap=Object.fromEntries((aptData||[]).map((a:any)=>[a.id,a]))
    const byApt:Record<string,{apt:any;net:number;brut:number}>={}
    for(const r of rezLunaCam){
      // „Exclus din statistici” (ex. N45 - cerut direct: „rămân în calcule doar comisioanele de la această locație”):
      // nu apare la încasări pe locație; comisionul lui rămâne în „Comisioane”
      const apt=aptMap[r.apartament_id]; if(!apt||apt.exclus_statistici) continue
      const brut=proRataLuna(r)
      const canal=(r.canal||'').toLowerCase()
      const net=canal==='airbnb'?brut*0.85*(1-0.21*0.15):canal==='booking'?brut*0.83*(1-0.21*0.17):brut
      if(!byApt[apt.id]) byApt[apt.id]={apt,net:0,brut:0}
      byApt[apt.id].net+=net
      byApt[apt.id].brut+=brut
    }
    const perApt=Object.values(byApt).map(x=>({...x,net:Math.round(x.net),brut:Math.round(x.brut)})).filter(x=>x.net>0).sort((a,b)=>b.net-a.net)
    setPerAptIncome(perApt)
    // Rezervari luna pentru tabelul de verificare (checkin in luna curenta, sortate cronologic)
    setRezLunaDsp(rezLunaL.filter((r:any)=>r.data_checkin>=primaZiLuna).sort((a:any,b:any)=>a.data_checkin.localeCompare(b.data_checkin)))
    clearTimeout(bail)
    }catch(err){console.error('[loadData]',err);clearTimeout(bail);setLoadError(true)}
    setLoading(false)
  }

  async function fetchPreturiLive(dataParam?: string) {
    setLoadingPreturi(true)
    const { data: aptsData } = await supabase.from('apartamente').select('id,nume,nota,link_booking,link_airbnb').eq('status','activ')
    if (!aptsData) { setLoadingPreturi(false); return }
    const pad2=(n:number)=>String(n).padStart(2,'0')
    const fmt2=(d:Date)=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`
    const checkin = dataParam || (preturiData || fmt2(new Date()))
    const coD = new Date(checkin+'T12:00:00'); coD.setDate(coD.getDate()+1)
    const checkout = fmt2(coD)
    const now = new Date().toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})
    const results: any[] = []
    for (const apt of aptsData) {
      const bUrl = (apt as any).link_booking; const aUrl = (apt as any).link_airbnb
      let bP: number|null = null; let aP: number|null = null
      if (bUrl) { try { const r = await fetch('/api/preturi-live',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:bUrl,platform:'booking',checkin,checkout})}); const d = await r.json(); if(d.ok) bP=d.pret } catch {} }
      if (aUrl) { try { const r = await fetch('/api/preturi-live',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:aUrl,platform:'airbnb',checkin,checkout})}); const d = await r.json(); if(d.ok) aP=d.pret } catch {} }
      if (bP||aP) results.push({id:apt.id,nume:(apt as any).nota||apt.nume,booking:bP,airbnb:aP,updatedAt:now})
    }
    setPreturiLive(results); setLoadingPreturi(false)
  }

  async function togglePaid(ch:any){
    const ns=ch.status==='validat'?'nevalidat':'validat'
    setToggling(ch.id)
    await supabase.from('cheltuieli').update({status:ns}).eq('id',ch.id)
    setCheltuieli(list=>list.map(i=>i.id===ch.id?{...i,status:ns}:i))
    setToggling(null)
  }

  // apartamente ocupate azi
  const ocupateIds=new Set(rezervariActive.map((r:any)=>r.apartament_id))
  const libereAzi=apts.filter(a=>!ocupateIds.has(a.id))

  // Curatenie simpla:
  // CO azi = de facut curat (stim locatia)
  // CI azi = numarul de lenjerii necesar
  // Combinam: pentru fiecare CO, cautam daca exista CI in acelasi apartament
  const curatenjeAzi: any[] = checkoutAzi.map((co:any)=>{
    const ciMatch = checkinAzi.find((ci:any)=>ci.apartament?.id===co.apartament?.id)
    return { ...co, ciClient: ciMatch, tip: ciMatch?'co_ci':'checkout' }
  })
  function nrLenjerii(nrPers:number){ return Math.ceil(nrPers/2) }
  function waEchipaCuratenie(){
    const azi = new Date().toLocaleDateString('ro-RO')
    const linii = coAziCur.map((co:any)=>{
      const apt = co.apartament
      const ciMatch = ciAziCur.find((ci:any)=>ci.apartament?.id===apt?.id)
      const pers = Number(ciMatch?.nr_persoane||co.nr_persoane||1)
      const len = lenjerii[co.id] ?? nrLenjerii(pers)
      const aptStr = (apt?.nota?'['+apt.nota+'] ':'') + (apt?.nume||'')
      const clientStr = ciMatch
        ? 'CO: '+co.nume_client+' | CI: '+ciMatch.nume_client
        : 'CO: '+co.nume_client
      return aptStr+'\n   '+clientStr+'\n   Lenjerii: '+len
    }).join('\n\n')
    const msg = 'Curatenie '+azi+'\n\n'+linii+'\n\nMultumesc!'
    const nr = '40756942108'
    window.open('https://wa.me/'+nr+'?text='+encodeURIComponent(msg),'_blank')
  }

  // plati scadente
  function getAptCheltuieli(aptId:string){
    return cheltuieli.filter(c=>{
      if(c.apartament_id!==aptId||c.status==='validat')return false
      return daysUntil(parseInt(c.data?.slice(8,10)||'1'),luna,an)<=14
    }).sort((a,b)=>parseInt(a.data?.slice(8,10))-parseInt(b.data?.slice(8,10)))
  }
  const fiscalScadente=FISCAL_ROWS.filter(ft=>{
    const item=cheltuieli.find(c=>c.categorie===ft.key&&!c.apartament_id)
    return item?.status!=='validat'&&daysUntil(ft.due,luna,an)<=14
  })
  const totalScadente=apts.reduce((s,a)=>s+getAptCheltuieli(a.id).length,0)+fiscalScadente.length
  const gradOcupare=stats.gradOcupare||0
  const lunaLabel=format(now,'MMMM yyyy',{locale:ro})
  const EXCLUSE_NOTA_V=new Set(['CG40','VM07'])
  const EXCLUSE_NUME_V=['cherry','comfy']
  function isAptVerde(apt:any){ return !EXCLUSE_NOTA_V.has(apt?.nota) && !EXCLUSE_NUME_V.some(k=>apt?.nume?.toLowerCase().includes(k)) }
  const lunaVitoareLabel=format(new Date(an,luna,1),'MMMM yyyy',{locale:ro})
  const pctCh=cheltuieli.length>0?Math.round(cheltuieli.filter(c=>c.status==='validat').length/cheltuieli.length*100):0

  /* ── stiluri ─────────────────────────────────────────────────────────── */
  // stil futurist atenuat (cerut direct: „redesign la toată pagina... culorile să fie mai puțin atât de accentuate”):
  // sticla intunecata cu un gradient discret, margini fine indigo, titluri monospace cu spatiere
  const panel:React.CSSProperties={background:'linear-gradient(160deg,rgba(120,110,200,0.06),rgba(8,12,28,0.55) 60%)',backdropFilter:'blur(18px)',WebkitBackdropFilter:'blur(18px)',border:'1px solid rgba(170,182,240,0.24)',borderRadius:14,overflow:'hidden',boxShadow:'inset 0 1px 0 rgba(200,210,255,0.06), 0 12px 32px rgba(0,0,0,0.28)',flexShrink:0}
  const panelHdr:React.CSSProperties={display:'flex',alignItems:'center',justifyContent:'space-between',padding:'10px 14px',background:'rgba(255,255,255,0.015)',borderBottom:'1px solid rgba(170,182,240,0.14)'}
  const panelTitle:React.CSSProperties={fontSize:11.5,fontWeight:700,color:'rgba(190,200,235,0.6)',textTransform:'uppercase',letterSpacing:'0.16em',fontFamily:'ui-monospace,SFMono-Regular,Menlo,monospace'}
  const waBtn=(color:string,bg:string):React.CSSProperties=>({display:'flex',alignItems:'center',gap:5,padding:'6px 11px',borderRadius:7,border:`1px solid ${color}`,background:bg,color,fontSize:12,fontWeight:600,cursor:'pointer',textDecoration:'none',whiteSpace:'nowrap' as const,flexShrink:0})

  /* ── card oaspete ────────────────────────────────────────────────────── */
  function GuestCard({r,type}:{r:any;type:'checkin'|'checkout'}){
    const apt=r.apartament
    const isCI=type==='checkin'
    const color=isCI?'#E3C77A':'#B29BD9'
    const phone=r.telefon_client||''
    // Aceleasi id-uri ca in "Mesaje de azi" (co-/ci-/gata- + id rezervare) — trimis sau anulat
    // de-acolo dispare si de-aici, si invers, cerut direct ("sa dispara de pe toate platformele").
    function statusOrButton(idPrefix:string, href:string, icon:React.ReactNode, label:string, btnColor:string, btnBg:string){
      const id=idPrefix+r.id
      if(mesajeSentIds.has(id)) return <span key={idPrefix} style={{...waBtn('rgba(74,222,128,0.4)','rgba(74,222,128,0.08)'),color:'#7FCFA0',cursor:'default'}}><Check size={12}/>Trimis</span>
      if(mesajeAnulateIds.has(id)) return <span key={idPrefix} style={{...waBtn('rgba(248,113,113,0.3)','rgba(248,113,113,0.06)'),color:'rgba(248,113,113,0.55)',cursor:'default'}}>✕ Șters</span>
      if(idPrefix==='co-'&&eliberateIds.has(r.apartament?.id)) return <span key={idPrefix} title="Apartamentul e marcat eliberat în Curățenie — reminderul nu mai e necesar" style={{...waBtn('rgba(74,222,128,0.3)','rgba(74,222,128,0.06)'),color:'rgba(74,222,128,0.75)',cursor:'default'}}>🚪 Eliberat</span>
      return <a key={idPrefix} href={href} target="_blank" rel="noreferrer" onClick={()=>marcheazaMesajTrimis(id)} style={waBtn(btnColor,btnBg)}>{icon}{label}</a>
    }
    return(
      <div style={{background:'rgba(20,35,58,0.6)',border:`1px solid ${isCI?'rgba(252,211,77,0.2)':'rgba(192,132,252,0.2)'}`,borderRadius:10,padding:'12px 14px',display:'flex',alignItems:'center',gap:12,flexWrap:'wrap' as const}}>
        {/* avatar */}
        <div style={{width:38,height:38,borderRadius:10,background:`${color}18`,border:`1px solid ${color}33`,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,fontSize:15,fontWeight:700,color}}>
          {(r.nume_client||'?')[0].toUpperCase()}
        </div>
        {/* info */}
        <div style={{flex:1,minWidth:120}}>
          <div style={{fontSize:13,fontWeight:600,color:'#E8F4FF',marginBottom:2}}>{r.nume_client}</div>
          <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap' as const}}>
            {apt?.nota&&<span style={{fontSize:11.5,fontWeight:600,color:'var(--accent-blue)',background:'rgba(77,163,255,0.12)',padding:'1px 6px',borderRadius:4}}>{apt.nota}</span>}
            <span style={{fontSize:12,color:'rgba(159,215,255,0.5)'}}>{apt?.nume}</span>
            {phone&&<span style={{fontSize:12,color:'rgba(159,215,255,0.35)',display:'flex',alignItems:'center',gap:3}}><Phone size={9}/>{phone}</span>}
          </div>
        </div>
        {/* butoane WA */}
        <div style={{display:'flex',gap:6,flexWrap:'wrap' as const}}>
          {isCI&&(<>
            {statusOrButton('ci-',waLink(phone,cuLinkFisa(msgCheckin(r,sabloaneSetari.checkin_confirmare),r,!!ghidApts?.has(r.apartament?.id))),<MessageCircle size={12}/>,'Confirmare','rgba(252,211,77,0.9)','rgba(252,211,77,0.08)')}
            {statusOrButton('gata-',waLink(phone,cuLinkGhid(msgAcces(r,sabloaneSetari.checkin_acces),r.apartament,ghidApts,false,r)),<Key size={12}/>,'Date acces','rgba(77,163,255,0.9)','rgba(77,163,255,0.08)')}
          </>)}
          {!isCI&&statusOrButton('co-',waLink(phone,msgCheckoutGen(r,sabloaneCO)),<LogOut size={12}/>,'Check-out','rgba(192,132,252,0.9)','rgba(192,132,252,0.08)')}
        </div>
      </div>
    )
  }

  // „Setează liber” din Check-out astăzi (cerut direct, pentru telefon): exact ce face „Eliberat” din Curățenie -
  // curatenie_status.eliberat pe ziua de azi + notificare la echipă; a doua apăsare anulează
  const comutaEliberat=async(r:any)=>{
    const aptId=r.apartament?.id, nota=r.apartament?.nota||r.apartament?.nume||''
    if(!aptId||eliberezId) return
    const isEl=eliberateIds.has(aptId), azi=aziLocal()
    const ora=new Date().toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})
    setEliberezId(aptId)
    try{
      const {data:ex,error:e0}=await supabase.from('curatenie_status').select('id').eq('apartament_id',aptId).eq('data',azi).maybeSingle()
      if(e0) throw e0
      const {error}=ex?.id
        ?await supabase.from('curatenie_status').update({eliberat:!isEl,eliberat_la:isEl?null:ora}).eq('id',ex.id)
        :await supabase.from('curatenie_status').insert({apartament_id:aptId,data:azi,status:'liber',eliberat:!isEl,eliberat_la:isEl?null:ora})
      if(error) throw error
      setEliberateIds(p=>{const n=new Set(p); if(isEl) n.delete(aptId); else n.add(aptId); return n})
      const titlu=isEl?`⏳ ${nota} — Oaspeții nu au plecat`:`🚪 ${nota} — Eliberat! Poți merge`
      fetch('/api/push-send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:titlu,body:isEl?'Marcat ca neeliberat':`Eliberat la ${ora}`,url:'/staff',tag:'eliberat-'+aptId,tip:'eliberat'})}).catch(()=>{})
      supabase.from('notificari').insert({mesaj:titlu,tip:'eliberat',citit:false,url:'/staff'}).then(()=>{})
      void citesteCuratenie()
    }catch(e:any){ alert('Nu s-a putut salva: '+(e?.message||e)) }
    finally{ setEliberezId(null) }
  }
  const butonLiber=(r:any)=>{ const aid=r.apartament?.id; if(!aid) return null
    const el=eliberateIds.has(aid), lucrez=eliberezId===aid
    return <button type="button" data-seteaza-liber={el?'da':'nu'} disabled={lucrez} onClick={e=>{e.stopPropagation();void comutaEliberat(r)}}
      title={el?'Apasă din nou dacă oaspeții nu au plecat totuși':'Marchează apartamentul eliberat - echipa de curățenie e anunțată'}
      style={{flexShrink:0,display:'inline-flex',alignItems:'center',gap:5,padding:'7px 12px',borderRadius:8,cursor:lucrez?'wait':'pointer',fontSize:12,fontWeight:700,whiteSpace:'nowrap',
        border:`1px solid ${el?'rgba(74,222,128,0.45)':'rgba(192,132,252,0.45)'}`,background:el?'rgba(74,222,128,0.12)':'rgba(192,132,252,0.12)',color:el?'#7FCFA0':'#C9B3F0',opacity:lucrez?0.6:1}}>
      {lucrez?'Se salvează…':el?'✓ Eliberat':'🚪 Setează liber'}</button> }

  if(loading)return<><PageHeader title="Dashboard"/><PageLoading/></>
  if(loadError)return(<><PageHeader title="Dashboard"/><ConnectionError onRetry={()=>loadData()}/></>)

  return(
    <>
      <style>{`
        /* ── tema deschisă: fundal crem cu grilă abia vizibilă, panouri albe-calde cu margini clare și umbră fină,
           fără străluciri pe text (tabelul general din tema-luminoasa.js traduce doar culorile simple) ── */
        [data-theme="light"] .dash-fx {
          background-color:#F3EEE4 !important;
          background-image:radial-gradient(900px 380px at 0% 0%, rgba(124,108,200,0.08), transparent 60%), radial-gradient(800px 360px at 100% 30%, rgba(60,150,170,0.06), transparent 60%), linear-gradient(rgba(120,96,64,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(120,96,64,0.05) 1px, transparent 1px) !important;
        }
        [data-theme="light"] .dash-fx * { text-shadow:none !important; }
        /* codurile apartamentelor (var --accent-blue) - albastru închis, lizibil pe crem */
        [data-theme="light"] .dash-fx { --accent-blue:#1D4ED8; }
        [data-theme="light"] .dash-fx [data-kpi-punct] { width:6px !important; height:6px !important; filter:saturate(1.6) brightness(0.75); box-shadow:none !important; }
        [data-theme="light"] .fx-panel {
          background:linear-gradient(165deg,#FFFFFF,#FBF8F1) !important;
          border-color:rgba(120,96,64,0.20) !important;
          box-shadow:inset 0 1px 0 rgba(255,255,255,0.9), 0 1px 2px rgba(60,45,20,0.05), 0 8px 24px rgba(60,45,20,0.07) !important;
        }
        @media (max-width: 768px) {
          .kpi-grid { grid-template-columns: repeat(2,1fr) !important; }
          .guest-grid { grid-template-columns: 1fr !important; }
          .grafice-grid { display: none !important; }
          .prognoza-card { display: none !important; }
          .dash-topbar-date { display: none !important; }
          /* telefon: doar ce trebuie pe teren (cerut direct) - fara cifre, incasari, prognoza, grafice, plati */
          .dash-doar-pc { display: none !important; }
          .co-ascuns-pc { display: block !important; }
        }
        .co-ascuns-pc { display: none; }
        @media (max-width: 560px) {
          .mesaje-overlay { padding: 0 !important; align-items: flex-end !important; }
          .mesaje-sheet { max-height: 94vh !important; border-radius: 16px 16px 0 0 !important; padding: 14px !important; }
          .mesaje-row { padding: 9px 10px !important; }
          .mesaje-row-top { gap: 8px !important; }
          .mesaje-actions { width: 100%; margin-left: 0 !important; }
          .mesaje-actions a { flex: 1; }
        }
      `}</style>
      {/* TOP BAR */}
      <div className="page-header" style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8,padding:'9px 20px',background:'rgba(14,27,43,0.65)',backdropFilter:'blur(24px)',WebkitBackdropFilter:'blur(24px)',borderBottom:'1px solid rgba(159,215,255,0.08)',flexShrink:0}}>
        <div style={{display:'flex',alignItems:'center',gap:20,minWidth:0}}>
          <span style={{fontSize:12,fontWeight:600,color:'#FFFFFF',letterSpacing:-0.2,flexShrink:0}}>Dashboard</span>
          <span className="dash-topbar-date" style={{fontSize:12,color:'rgba(159,215,255,0.4)',fontFamily:'monospace',whiteSpace:'nowrap'}}>{format(now,'EEE dd MMM yyyy · HH:mm',{locale:ro})}</span>
          <div style={{display:'flex',alignItems:'center',gap:5,flexShrink:0}}>
            <div style={{width:6,height:6,borderRadius:'50%',background:'#6CC28F',boxShadow:'0 0 6px rgba(34,197,94,0.8)'}}/>
            <span style={{fontSize:11.5,color:'#6CC28F',fontFamily:'monospace'}}>LIVE</span>
          </div>
        </div>
        <Link href="/rezervari" style={{display:'inline-flex',alignItems:'center',gap:6,padding:'6px 14px',borderRadius:7,background:'rgba(77,163,255,0.85)',border:'1px solid rgba(159,215,255,0.35)',color:'#FFFFFF',fontSize:12,fontWeight:500,textDecoration:'none',flexShrink:0}}>+ Rezervare nouă</Link>
      </div>

      <div className="dash-fx" style={{flex:1,overflowY:'auto',overflowX:'hidden',padding:'14px 16px 60px',display:'flex',flexDirection:'column',gap:20,
        backgroundColor:'#070B18',
        backgroundImage:'radial-gradient(900px 380px at 0% 0%, rgba(110,95,190,0.10), transparent 60%), radial-gradient(800px 360px at 100% 30%, rgba(90,160,190,0.07), transparent 60%), linear-gradient(rgba(160,170,230,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(160,170,230,0.035) 1px, transparent 1px)',
        backgroundSize:'auto, auto, 32px 32px, 32px 32px',backgroundAttachment:'local'}}>

        {/* MESAJE DE AZI — o singura bara in locul celor 6 bannere (check-in, acces, checkout, proprietari);
            deschide "Mesaje pe rand" (cerut direct: varianta de telefon, mai simplu) */}
        {(()=>{
          const ramase=(f:FilaMesaje)=>mesajeTasks.filter(t=>filaMesaj(t.categorie)===f&&!mesajeSentIds.has(t.id)).length
          const nDim=ramase('dim'), nMul=ramase('mul'), nRec=ramase('rec'), nSos=ramase('sos'), nProp=ramase('prop'), nNr=numereLipsa.length
          const tot=nDim+nMul+nSos+nProp
          if(!mesajeTasks.length&&!nNr) return null
          const chip=(l:string,n:number,f:FilaMesaje,c:string)=>n>0&&(
            <button key={f} onClick={()=>deschideMesaje(f)} style={{padding:'5px 10px',borderRadius:20,border:`1px solid ${c}55`,background:`${c}18`,color:c,fontSize:12.5,fontWeight:700,cursor:'pointer',whiteSpace:'nowrap'}}>{l} · {n}</button>
          )
          return(
            <div style={{background:tot?'rgba(37,211,102,0.07)':'rgba(214,228,244,0.04)',border:`1px solid ${tot?'rgba(37,211,102,0.35)':'rgba(159,215,255,0.12)'}`,borderRadius:12,padding:'12px 14px',display:'flex',alignItems:'center',gap:10,flexWrap:'wrap' as const}}>
              <MessageCircle size={18} color={tot?'#25D366':'rgba(159,215,255,0.4)'}/>
              <div style={{flex:1,minWidth:150}}>
                <div style={{fontSize:13.5,fontWeight:800,color:'#E8F4FF'}}>{tot?`${tot} ${tot===1?'mesaj':'mesaje'} de trimis azi`:'Mesajele de azi sunt trimise ✓'}</div>
                <div style={{display:'flex',gap:6,flexWrap:'wrap' as const,marginTop:6}}>
                  {chip('Dimineața',nDim,'dim','#B29BD9')}{chip('🙏 Mulțumiri',nMul,'mul','#6CC28F')}{chip('⭐ Recenzii (opțional)',nRec,'rec','#60A5FA')}{chip('Sosiri',nSos,'sos','#E3C77A')}{chip('Proprietari',nProp,'prop','#A497D6')}{chip('📵 Numere lipsă',nNr,'numere','#E08E8E')}
                </div>
              </div>
              {tot>0&&<button onClick={()=>deschideMesaje()} style={{padding:'10px 18px',borderRadius:10,border:'none',background:'#25D366',color:'#03250F',fontSize:13,fontWeight:800,cursor:'pointer'}}>Trimite pe rând</button>}
            </div>
          )
        })()}

        {/* KPI STRIP */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:12}} className="kpi-grid dash-doar-pc">
          {[
            {label:'APARTAMENTE',value:stats.apartamenteActive,accent:'#7FA8E0',icon:<Building2 size={12}/>,sub:'active',at:statsAT&&{v:statsAT.apartamente,txt:`${statsAT.apartamente} cu rezervări`,acum:stats.apartamenteActive}},
            {label:'REZERVĂRI LUNA',value:stats.rezervariActive,accent:'#A9C8E8',icon:<CalendarCheck size={12}/>,sub:lunaLabel.split(' ')[0],at:statsAT&&{v:statsAT.rezervari,txt:String(statsAT.rezervari),acum:stats.rezervariActive}},
            {label:`ÎNCASĂRI ${lunaLabel.split(' ')[0].toUpperCase()}`,value:`${(stats.incasariNetFiltrat||0).toLocaleString('ro-RO')}`,accent:'#6CC28F',icon:<DollarSign size={12}/>,sub:'RON net · probabile',sub2:`brut ${(stats.incasariBrutFiltrat||0).toLocaleString('ro-RO')}`,sub2Color:'#6CC28F',at:statsAT&&{v:statsAT.incNet,txt:`${statsAT.incNet.toLocaleString('ro-RO')} net · brut ${statsAT.incBrut.toLocaleString('ro-RO')}`,acum:stats.incasariNetFiltrat}},
            {label:'COMISIOANE',value:`${stats.comisioaneLuna.toLocaleString('ro-RO')}`,accent:'#7FA8E0',icon:<Percent size={12}/>,sub:'RON firmă',at:statsAT&&{v:statsAT.comisioane,txt:statsAT.comisioane.toLocaleString('ro-RO'),acum:stats.comisioaneLuna}},
            {label:'GRAD OCUPARE',value:`${gradOcupare}%`,accent:gradOcupare>60?'#6CC28F':'#D9A85C',icon:<Activity size={12}/>,sub:`${lunaLabel.split(' ')[0]} · ${stats.apartamenteActive} ap.`,at:statsAT&&{v:statsAT.grad,txt:`${statsAT.grad}%`,acum:gradOcupare,pp:true}},
            {label:'TASKURI URGENTE',value:stats.taskuriUrgente,accent:stats.taskuriUrgente>0?'#D97A7A':'#6CC28F',icon:<CheckSquare size={12}/>,sub:'nerezolvate',at:statsAT&&{v:null,txt:'fără istoric',acum:0}},
          ].map((k,i)=>(
            <div key={i} className="fx-panel" style={{...panel,position:'relative'}}>
              <div style={{position:'absolute',left:14,right:14,top:0,height:1,background:`linear-gradient(90deg, transparent, ${k.accent}66, transparent)`}}/>
              <div style={{padding:'12px 14px'}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
                  <span style={{display:'flex',alignItems:'center',gap:7}}><span data-kpi-punct style={{width:5,height:5,borderRadius:'50%',background:k.accent,boxShadow:`0 0 6px ${k.accent}80`}}/><span style={panelTitle}>{k.label}</span></span>
                  <span style={{color:k.accent,opacity:0.5}}>{k.icon}</span>
                </div>
                <div style={{fontFamily:'monospace',fontSize:24,fontWeight:700,color:'#E6EAF7',letterSpacing:-0.5,lineHeight:1,textShadow:`0 0 16px ${k.accent}40`}}>{k.value}</div>
                {(k as any).sub2&&<div style={{fontFamily:'monospace',fontSize:13,fontWeight:600,color:(k as any).sub2Color||k.accent,marginTop:3}}>{(k as any).sub2}</div>}
                <div style={{fontSize:11.5,color:'rgba(159,215,255,0.4)',marginTop:4}}>{k.sub}</div>
                {(()=>{ const a=(k as any).at; if(!a||!statsAT) return null
                  // diferenta fata de anul trecut: procente (sau puncte procentuale la grad ocupare); luna curenta include si ce e deja rezervat pana la final de luna
                  const d=a.v==null?null:a.pp?a.acum-a.v:a.v>0?Math.round((a.acum/a.v-1)*100):null
                  return <div data-kpi-an-trecut title={`${lunaLabel.split(' ')[0]} ${statsAT.an}, luna întreagă`} style={{fontSize:11,color:'rgba(159,215,255,0.45)',marginTop:5,fontFamily:'monospace',display:'flex',gap:6,flexWrap:'wrap' as const,alignItems:'baseline'}}>
                    <span>vs {lunaLabel.split(' ')[0]} {statsAT.an}: <b style={{color:'rgba(214,228,244,0.75)',fontWeight:600}}>{a.txt}</b></span>
                    {d!=null&&<span style={{color:d>=0?'#6CC28F':'#E08E8E',fontWeight:600}}>{d>0?'+':''}{d}{a.pp?' pp':'%'}</span>}
                  </div> })()}
              </div>
            </div>
          ))}
        </div>

        {/* ══ SANATATEA REZERVARILOR: de încasat azi + suprapuneri / fără apartament / fără sumă ══ */}
        <SanatateRezervari/>

        {/* ══ FATA DE ANUL TRECUT + PROGNOZA (luna curenta si urmatoare) ══ */}
        <div className="dash-doar-pc"><FataDeAnulTrecut/></div>

        <div className="prognoza-card">
        {/* ══ PROGNOZA LUNA VIITOARE ══ */}
        {(()=>{
          const pct=prognoza.cheltuieliLC>0?Math.min(100,Math.round((prognoza.incasariLV/prognoza.cheltuieliLC)*100)):0
          const deficit=prognoza.cheltuieliLC-prognoza.incasariLV
          const color=pct>=100?'#7FCFA0':pct>=70?'#E3C77A':pct>=40?'#D99A6C':'#E08E8E'
          const lvShort=lunaVitoareLabel.split(' ')[0]
          const lcShort=lunaLabel.split(' ')[0]
          return(
            <div className="fx-panel" style={{...panel,overflow:'visible',boxShadow:`inset 0 1px 0 ${color}55, 0 10px 30px rgba(0,0,0,0.18)`,padding:'10px 14px',display:'grid',gridTemplateColumns:'auto 1fr auto auto',alignItems:'center',gap:14}}>
              <div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.4)',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:2}}>Prognoză {lvShort}</div>
                <div style={{fontSize:22,fontWeight:700,color,fontFamily:'monospace',lineHeight:1}}>{pct}%</div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.35)',marginTop:2}}>{deficit>0?`-${deficit.toLocaleString('ro-RO')} deficit`:`+${Math.abs(deficit).toLocaleString('ro-RO')} surplus`}</div>
              </div>
              <div>
                <div style={{height:6,background:'rgba(159,215,255,0.08)',borderRadius:3,overflow:'hidden',marginBottom:4}}>
                  <div style={{height:'100%',width:`${pct}%`,background:color,borderRadius:3,transition:'width 0.8s ease'}}/>
                </div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>
                  {pct<100?`Mai necesari ${deficit.toLocaleString('ro-RO')} RON în ${lvShort}`:`Cheltuielile din ${lcShort} sunt acoperite ✓`}
                </div>
              </div>
              <div style={{textAlign:'right' as const}}>
                <div style={{fontSize:10.5,color:'rgba(74,222,128,0.5)',marginBottom:2,textTransform:'uppercase',letterSpacing:'.05em'}}>Rezervări {lvShort}</div>
                <div style={{fontSize:14,fontWeight:700,color:'#7FCFA0',fontFamily:'monospace'}}>{prognoza.incasariLV.toLocaleString('ro-RO')}</div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>RON</div>
              </div>
              <div style={{textAlign:'right' as const}}>
                <div style={{fontSize:10.5,color:'rgba(248,113,113,0.5)',marginBottom:2,textTransform:'uppercase',letterSpacing:'.05em'}}>Cheltuieli {lcShort}</div>
                <div style={{fontSize:14,fontWeight:700,color:'#E08E8E',fontFamily:'monospace'}}>{prognoza.cheltuieliLC.toLocaleString('ro-RO')}</div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>RON</div>
              </div>
            </div>
          )
        })()}

        </div>
        {/* ══ BOOKING WIDGET ══ */}
        <div className="prognoza-card">
        {(()=>{
          const isInc=bookingWidget.status==='incasat'
          const payDateFmt=bookingWidget.payDate?new Date(bookingWidget.payDate+'T12:00:00').toLocaleDateString('ro-RO',{day:'numeric',month:'short'}):''
          return bookingWidget.count>0?(
            <div className="fx-panel" style={{...panel,overflow:'visible',boxShadow:'inset 0 1px 0 rgba(110,150,220,0.45), 0 10px 30px rgba(0,0,0,0.18)',padding:'10px 14px',display:'grid',gridTemplateColumns:'auto 1fr auto',alignItems:'center',gap:12}}>
              <div style={{width:36,height:36,borderRadius:9,background:'rgba(0,83,186,0.15)',border:'0.5px solid rgba(0,83,186,0.3)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <span style={{fontSize:18}}>🏨</span>
              </div>
              <div>
                <div style={{fontSize:11.5,fontWeight:600,color:'rgba(159,215,255,0.45)',textTransform:'uppercase',letterSpacing:'.07em',marginBottom:2}}>Încasare Booking</div>
                <div style={{fontSize:12,color:'rgba(159,215,255,0.4)'}}>{bookingWidget.count} rez · {lunaLabel} · Plată {payDateFmt}</div>
              </div>
              <div style={{textAlign:'right' as const}}>
                <div style={{fontSize:18,fontWeight:700,color:isInc?'#7FCFA0':'#86A9DC',fontFamily:'monospace'}}>{bookingWidget.net.toLocaleString('ro-RO')}</div>
                <div style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>RON net</div>
              </div>
            </div>
          ):null
        })()}
        </div>

        {/* ══ INCASARI NETE PER LOCATIE ══ */}
        <div className="fx-panel dash-doar-pc" style={panel}>
            <div style={panelHdr}>
              <div style={{display:'flex',alignItems:'center',gap:7}}>
                <TrendingUp size={12} color="#7FCFA0"/>
                <span style={{...panelTitle,color:'#7FCFA0'}}>Încasări nete {lunaLabel.split(' ')[0]} — per locație</span>
              </div>
              <span style={{fontSize:11.5,fontWeight:600,color:'#7FCFA0',background:'rgba(74,222,128,0.1)',padding:'1px 7px',borderRadius:10}}>{perAptIncome.length} locații</span>
            </div>
            <div style={{padding:'8px 10px',display:'flex',flexWrap:'wrap',gap:6}}>
              {perAptIncome.length===0
                ?<div style={{padding:'12px 4px',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Nicio încasare înregistrată pentru luna curentă</div>
                :perAptIncome.map(({apt,net})=>{
                  const verde=isAptVerde(apt)
                  const color=verde?'#7FCFA0':'#FB923C'
                  const bg=verde?'rgba(74,222,128,0.07)':'rgba(251,146,60,0.07)'
                  const border=verde?'rgba(74,222,128,0.2)':'rgba(251,146,60,0.2)'
                  return(
                    <div key={apt.id} style={{display:'flex',alignItems:'center',gap:8,padding:'7px 12px',background:bg,border:`1px solid ${border}`,borderRadius:8}}>
                      {apt.nota&&<span style={{fontSize:11.5,fontWeight:700,color:'var(--accent-blue)',background:'rgba(77,163,255,0.12)',padding:'1px 6px',borderRadius:4,fontFamily:'monospace',flexShrink:0}}>{apt.nota}</span>}
                      <span style={{fontSize:12,color:'rgba(214,228,244,0.75)',flexShrink:0}}>{apt.nume}</span>
                      <span style={{fontSize:13,fontWeight:700,color,fontFamily:'monospace',flexShrink:0}}>{net.toLocaleString('ro-RO')} <span style={{fontSize:10.5,fontWeight:400,color:'rgba(159,215,255,0.4)'}}>RON</span></span>
                    </div>
                  )
                })
              }
            </div>
          </div>

        {/* ══ OASPETI AZI ══ */}
        {/* ══ OASPETI AZI ══ */}
        <div style={{display:'flex',flexDirection:'column',gap:8}}>
        <div style={{display:'grid',gridTemplateColumns:coMesajeTrimise?'repeat(2,1fr)':'repeat(3,1fr)',gap:12,alignItems:'start'}} className="guest-grid">

          {/* CHECK-IN AZI */}
          <div className="fx-panel" style={panel} data-panou="ci">
            <div data-panou-antet="ci" role="button" tabIndex={0} onClick={()=>comutaPanou('ci')} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();comutaPanou('ci')}}} style={{...panelHdr,cursor:'pointer',userSelect:'none',borderBottom:deschisePanouri['ci']?panelHdr.borderBottom:'none'}}>
              <div style={{display:'flex',alignItems:'center',gap:7}}>
                <LogIn size={12} color="#E3C77A"/>
                <span style={{...panelTitle,color:'#E3C77A'}}>Check-in astăzi</span>
              </div>
              <span style={{display:'flex',alignItems:'center',gap:8}}><span style={{fontSize:11.5,fontWeight:600,color:'#E3C77A',background:'rgba(252,211,77,0.1)',padding:'1px 7px',borderRadius:10}}>{checkinAzi.length}</span><ChevronDown size={13} color="rgba(190,200,235,0.55)" style={{transform:deschisePanouri['ci']?'rotate(180deg)':'none',transition:'transform .2s'}}/></span>
            </div>
            {!deschisePanouri['ci']&&checkinAzi.length>0&&<div data-panou-rezumat style={{padding:'8px 14px 10px',display:'flex',flexWrap:'wrap' as const,gap:6}}>{checkinAzi.map((r:any)=><span key={r.id} style={{fontSize:12,color:'rgba(214,228,244,0.75)',padding:'2px 8px',borderRadius:999,border:'1px solid rgba(160,170,230,0.14)',background:'rgba(255,255,255,0.02)',whiteSpace:'nowrap'}}>{firstName(r.nume_client||'')}{r.apartament?.nota?<b style={{color:'#7FA8E0',fontWeight:600}}> · {r.apartament.nota}</b>:null}</span>)}</div>}
            {deschisePanouri['ci']&&<div style={{padding:'10px',display:'flex',flexDirection:'column',gap:8}}>
              {checkinAzi.length===0
                ?<div style={{padding:'16px',textAlign:'center',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Niciun check-in astăzi</div>
                :checkinAzi.map(r=><GuestCard key={r.id} r={r} type="checkin"/>)
              }
            </div>}
          </div>

          {/* CHECK-OUT AZI */}
          <div className={'fx-panel'+(coMesajeTrimise?' co-ascuns-pc':'')} style={panel} data-panou="co">
            <div data-panou-antet="co" role="button" tabIndex={0} onClick={()=>comutaPanou('co')} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();comutaPanou('co')}}} style={{...panelHdr,cursor:'pointer',userSelect:'none',borderBottom:deschisePanouri['co']?panelHdr.borderBottom:'none'}}>
              <div style={{display:'flex',alignItems:'center',gap:7}}>
                <LogOut size={12} color="#B29BD9"/>
                <span style={{...panelTitle,color:'#B29BD9'}}>Check-out astăzi</span>
                <span style={{fontSize:11.5,fontWeight:600,color:'#B29BD9',background:'rgba(192,132,252,0.1)',padding:'1px 7px',borderRadius:10}}>{checkoutAzi.length}</span>
              </div>
              <span style={{display:'flex',alignItems:'center',gap:8}}>{checkoutAzi.length>0&&(
                <button onClick={e=>{e.stopPropagation();setMesajeListOpen(true)}}
                  style={{display:'flex',alignItems:'center',gap:5,padding:'4px 10px',borderRadius:6,border:'1px solid rgba(192,132,252,0.3)',background:'rgba(192,132,252,0.08)',color:'#B29BD9',fontSize:11.5,fontWeight:600,cursor:'pointer'}}>
                  <MessageCircle size={10}/>Trimite tuturor
                </button>
              )}<ChevronDown size={13} color="rgba(190,200,235,0.55)" style={{transform:deschisePanouri['co']?'rotate(180deg)':'none',transition:'transform .2s'}}/></span>
            </div>
            {!deschisePanouri['co']&&checkoutAzi.length>0&&<div data-panou-rezumat style={{padding:'8px 10px 10px',display:'flex',flexDirection:'column',gap:6}}>{checkoutAzi.map((r:any)=>(
              <div key={r.id} data-co-rand style={{display:'flex',alignItems:'center',gap:8,padding:'6px 8px 6px 12px',borderRadius:9,border:'1px solid rgba(160,170,230,0.14)',background:'rgba(255,255,255,0.02)'}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:12.5,color:'rgba(214,228,244,0.85)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.apartament?.nota?<b style={{color:'#7FA8E0',fontWeight:700,fontFamily:'monospace',marginRight:6}}>{r.apartament.nota}</b>:null}{r.nume_client||'—'}</div>
                  {/* numarul clientului sub nume (cerut direct: „să identificăm care apartament s-a eliberat”) */}
                  <div data-co-telefon style={{fontSize:11.5,marginTop:2,display:'flex',alignItems:'center',gap:4,fontFamily:'monospace',color:r.telefon_client?'rgba(159,215,255,0.6)':'rgba(159,215,255,0.3)'}}>
                    <Phone size={10}/>{r.telefon_client?<a href={`tel:${r.telefon_client}`} onClick={e=>e.stopPropagation()} style={{color:'inherit',textDecoration:'none'}}>{r.telefon_client}</a>:'fără telefon'}
                  </div>
                </div>
                {butonLiber(r)}
              </div>))}</div>}
            {deschisePanouri['co']&&<div style={{padding:'10px',display:'flex',flexDirection:'column',gap:8}}>
              {checkoutAzi.length===0
                ?<div style={{padding:'16px',textAlign:'center',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Niciun check-out astăzi</div>
                :checkoutAzi.map(r=><div key={r.id} style={{display:'flex',flexDirection:'column',gap:6}}><GuestCard r={r} type="checkout"/><div style={{display:'flex',justifyContent:'flex-end'}}>{butonLiber(r)}</div></div>)
              }
            </div>}
          </div>

          {/* REZERVARI ACTIVE ACUM */}
          <div className="fx-panel" style={panel} data-panou="rc">
            <div data-panou-antet="rc" role="button" tabIndex={0} onClick={()=>comutaPanou('rc')} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();comutaPanou('rc')}}} style={{...panelHdr,cursor:'pointer',userSelect:'none',borderBottom:deschisePanouri['rc']?panelHdr.borderBottom:'none'}}>
              <div style={{display:'flex',alignItems:'center',gap:7}}>
                <BedDouble size={12} color="#7BC8FF"/>
                <span style={{...panelTitle,color:'#7BC8FF'}}>Rezervări în curs</span>
                <span style={{fontSize:11.5,fontWeight:600,color:'#7BC8FF',background:'rgba(123,200,255,0.1)',padding:'1px 7px',borderRadius:10}}>{rezervariCurente.length}</span>
              </div>
              <span style={{display:'flex',alignItems:'center',gap:8}}><Link href="/rezervari" onClick={e=>e.stopPropagation()} style={{fontSize:10.5,color:'#7FA8E0',textDecoration:'none',display:'flex',alignItems:'center',gap:2}}>TOATE <ArrowUpRight size={9}/></Link><ChevronDown size={13} color="rgba(190,200,235,0.55)" style={{transform:deschisePanouri['rc']?'rotate(180deg)':'none',transition:'transform .2s'}}/></span>
            </div>
            {!deschisePanouri['rc']&&rezervariCurente.length>0&&<div data-panou-rezumat style={{padding:'8px 14px 10px',display:'flex',flexWrap:'wrap' as const,gap:6}}>{rezervariCurente.map((r:any)=><span key={r.id} style={{fontSize:12,color:'rgba(214,228,244,0.75)',padding:'2px 8px',borderRadius:999,border:'1px solid rgba(160,170,230,0.14)',background:'rgba(255,255,255,0.02)',whiteSpace:'nowrap'}}>{firstName(r.nume_client||'')}{r.apartament?.nota?<b style={{color:'#7FA8E0',fontWeight:600}}> · {r.apartament.nota}</b>:null}</span>)}</div>}
            {deschisePanouri['rc']&&<div style={{padding:'10px',display:'flex',flexDirection:'column',gap:7}}>
              {rezervariCurente.length===0
                ?<div style={{padding:'16px',textAlign:'center',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Nicio rezervare activă acum</div>
                :rezervariCurente.map((r:any)=>{
                  const apt=r.apartament
                  const phone=r.telefon_client||''
                  const noptiRamase=Math.ceil((new Date(r.data_checkout).getTime()-new Date().getTime())/(1000*60*60*24))
                  return(
                    <div key={r.id} style={{display:'flex',alignItems:'center',gap:10,padding:'9px 12px',background:'rgba(20,35,58,0.6)',border:'1px solid rgba(123,200,255,0.15)',borderRadius:9}}>
                      <div style={{width:32,height:32,borderRadius:8,background:'rgba(123,200,255,0.12)',border:'1px solid rgba(123,200,255,0.2)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,fontSize:13,fontWeight:700,color:'#7BC8FF'}}>
                        {(r.nume_client||'?')[0].toUpperCase()}
                      </div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:12,fontWeight:600,color:'#E8F4FF',marginBottom:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.nume_client}</div>
                        <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap' as const}}>
                          {apt?.nota&&<span style={{fontSize:11.5,fontWeight:600,color:'var(--accent-blue)',background:'rgba(77,163,255,0.12)',padding:'1px 5px',borderRadius:4,flexShrink:0}}>{apt.nota}</span>}
                          <span style={{fontSize:12,color:'rgba(159,215,255,0.45)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{apt?.nume}</span>
                          <span style={{fontSize:11.5,fontWeight:500,color:noptiRamase<=1?'#E08E8E':noptiRamase<=2?'#E3C77A':'rgba(74,222,128,0.7)',flexShrink:0}}>
                            {noptiRamase<=0?'CO azi':noptiRamase===1?'1n rămasă':`${noptiRamase}n rămase`}
                          </span>
                        </div>
                        {phone&&<div style={{fontSize:11.5,color:'rgba(159,215,255,0.35)',marginTop:2,display:'flex',alignItems:'center',gap:3}}><Phone size={9}/>{phone}</div>}
                      </div>
                      {phone&&<div style={{display:'flex',gap:5,flexShrink:0}}>
                        <a href={`tel:${phone}`} style={{display:'flex',alignItems:'center',justifyContent:'center',width:30,height:30,borderRadius:7,border:'1px solid rgba(123,200,255,0.25)',background:'rgba(123,200,255,0.08)',color:'#7BC8FF',textDecoration:'none'}}>
                          <Phone size={13}/>
                        </a>
                        <a href={waLink(phone,`Bună ziua, ${firstName(r.nume_client)}! Vă contactăm de la AB Homes Iași. `)} target="_blank" rel="noreferrer"
                          style={{display:'flex',alignItems:'center',justifyContent:'center',width:30,height:30,borderRadius:7,border:'1px solid rgba(74,222,128,0.25)',background:'rgba(74,222,128,0.08)',color:'#7FCFA0',textDecoration:'none'}}>
                          <MessageCircle size={13}/>
                        </a>
                      </div>}
                    </div>
                  )
                })
              }
            </div>}
          </div>

        </div>{/* end 3-col grid */}

          {/* DISPONIBILE AZI - linie completa jos */}
          <div className="fx-panel" style={panel}>
            <div style={panelHdr}>
              <div style={{display:'flex',alignItems:'center',gap:7}}>
                <BedDouble size={12} color="#7FCFA0"/>
                <span style={{...panelTitle,color:'#7FCFA0'}}>Disponibile astăzi</span>
              </div>
              <span style={{fontSize:11.5,fontWeight:600,color:'#7FCFA0',background:'rgba(74,222,128,0.1)',padding:'1px 7px',borderRadius:10}}>{libereAzi.length}</span>
            </div>
            <div style={{padding:'8px 10px',display:'flex',flexWrap:'wrap',gap:6}}>
              {libereAzi.length===0
                ?<div style={{padding:'8px',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Toate apartamentele sunt ocupate 🎉</div>
                :libereAzi.map(a=>(
                  <div key={a.id} style={{display:'flex',alignItems:'center',gap:6,padding:'5px 10px',background:'rgba(74,222,128,0.07)',border:'1px solid rgba(74,222,128,0.2)',borderRadius:20}}>
                    {a.nota&&<span style={{fontSize:11.5,fontWeight:700,color:'var(--accent-blue)',fontFamily:'monospace'}}>{a.nota}</span>}
                    <span style={{fontSize:12,fontWeight:500,color:'rgba(214,228,244,0.85)'}}>{a.nume}</span>
                    <div style={{width:5,height:5,borderRadius:'50%',background:'#7FCFA0',boxShadow:'0 0 3px rgba(74,222,128,0.7)',flexShrink:0}}/>
                  </div>
                ))
              }
            </div>
          </div>

        </div>{/* end outer flex */}

        {/* ══ CURĂȚENIE ASTĂZI ══ */}
        <div className="fx-panel" style={{...panel,boxShadow:'inset 0 1px 0 rgba(217,168,92,0.45), 0 10px 30px rgba(0,0,0,0.18)'}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'8px 14px',background:'rgba(14,27,43,0.5)',borderBottom:'0.5px solid rgba(159,215,255,0.07)'}}>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <span style={{fontSize:13}}>🧹</span>
              <span style={{fontSize:12,fontWeight:600,color:'rgba(159,215,255,0.55)',textTransform:'uppercase',letterSpacing:'0.7px'}}>Curățenie astăzi</span>
              <span style={{fontSize:12,fontWeight:600,background:'rgba(239,159,39,0.15)',color:'#EF9F27',padding:'1px 8px',borderRadius:20,border:'0.5px solid rgba(239,159,39,0.3)'}}>{coAziCur.length+ciAziCur.filter((ci:any)=>!coAziCur.find((co:any)=>co.apartament?.id===ci.apartament?.id)).length}</span>
            </div>
            <button onClick={waEchipaCuratenie} style={{display:'flex',alignItems:'center',gap:5,padding:'5px 12px',borderRadius:7,border:'0.5px solid rgba(74,222,128,0.3)',background:'rgba(74,222,128,0.08)',color:'#7FCFA0',fontSize:12,fontWeight:500,cursor:'pointer'}}>
              <MessageCircle size={13}/>WA echipă
            </button>
          </div>
          <div style={{padding:'8px 12px',display:'flex',flexDirection:'column',gap:6}}>
            {coAziCur.length===0&&ciAziCur.length===0&&(
              <div style={{padding:'10px 4px',fontSize:12,color:'rgba(159,215,255,0.25)',fontStyle:'italic'}}>Nicio curățenie programată astăzi</div>
            )}
            {coAziCur.map((co:any,idx:number)=>{
              const apt=co.apartament
              const ciMatch=ciAziCur.find((ci:any)=>ci.apartament?.id===apt?.id)
              const pers=Number(ciMatch?.nr_persoane||co.nr_persoane||2)
              const lenDef=nrLenjerii(pers)
              const len=lenjerii[co.id]??lenDef
              return(
                <div key={co.id||idx} style={{display:'flex',alignItems:'center',gap:10,padding:'9px 12px',background:ciMatch?'rgba(248,113,113,0.05)':'rgba(252,211,77,0.04)',border:`0.5px solid ${ciMatch?'rgba(248,113,113,0.2)':'rgba(252,211,77,0.15)'}`,borderRadius:8}}>
                  {apt?.nota&&<span style={{fontSize:11.5,fontWeight:700,color:'#7FA8E0',background:'rgba(77,163,255,0.12)',padding:'2px 7px',borderRadius:4,fontFamily:'monospace',flexShrink:0}}>{apt.nota}</span>}
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:500,color:'rgba(214,228,244,0.9)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{apt?.nume||'—'}</div>
                    <div style={{fontSize:12,marginTop:1}}>
                      {ciMatch
                        ?<><span style={{color:'#E08E8E'}}>CO: {co.nume_client}</span><span style={{color:'rgba(159,215,255,0.3)'}}> → </span><span style={{color:'#7FCFA0'}}>CI: {ciMatch.nume_client}</span></>
                        :<span style={{color:'#E3C77A'}}>CO: {co.nume_client}</span>
                      }
                    </div>
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:4,flexShrink:0}}>
                    <BedDouble size={13} color="rgba(159,215,255,0.35)"/>
                    <button onClick={()=>setLenjerii((l:any)=>({...l,[co.id]:Math.max(1,(l[co.id]??lenDef)-1)}))}
                      style={{width:24,height:24,borderRadius:5,border:'0.5px solid rgba(159,215,255,0.2)',background:'rgba(159,215,255,0.06)',color:'rgba(214,228,244,0.8)',cursor:'pointer',fontSize:15,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:300}}>−</button>
                    <span style={{fontSize:15,fontWeight:600,color:'#E3C77A',minWidth:20,textAlign:'center' as const}}>{len}</span>
                    <button onClick={()=>setLenjerii((l:any)=>({...l,[co.id]:(l[co.id]??lenDef)+1}))}
                      style={{width:24,height:24,borderRadius:5,border:'0.5px solid rgba(159,215,255,0.2)',background:'rgba(159,215,255,0.06)',color:'rgba(214,228,244,0.8)',cursor:'pointer',fontSize:15,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:300}}>+</button>
                  </div>
                  <span style={{fontSize:11.5,fontWeight:600,padding:'2px 7px',borderRadius:4,flexShrink:0,
                    color:ciMatch?'#E08E8E':'#E3C77A',
                    background:ciMatch?'rgba(248,113,113,0.12)':'rgba(252,211,77,0.1)',
                    border:`0.5px solid ${ciMatch?'rgba(248,113,113,0.25)':'rgba(252,211,77,0.2)'}`}}>
                    {ciMatch?'CO→CI':'CO'}
                  </span>
                </div>
              )
            })}
            {ciAziCur.filter((ci:any)=>!coAziCur.find((co:any)=>co.apartament?.id===ci.apartament?.id)).map((ci:any,idx:number)=>{
              const apt=ci.apartament
              const pers=Number(ci.nr_persoane||2)
              const lenDef=nrLenjerii(pers)
              const len=lenjerii[ci.id]??lenDef
              return(
                <div key={ci.id||idx} style={{display:'flex',alignItems:'center',gap:10,padding:'9px 12px',background:'rgba(74,222,128,0.04)',border:'0.5px solid rgba(74,222,128,0.15)',borderRadius:8}}>
                  {apt?.nota&&<span style={{fontSize:11.5,fontWeight:700,color:'#7FA8E0',background:'rgba(77,163,255,0.12)',padding:'2px 7px',borderRadius:4,fontFamily:'monospace',flexShrink:0}}>{apt.nota}</span>}
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:500,color:'rgba(214,228,244,0.9)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{apt?.nume||'—'}</div>
                    <div style={{fontSize:12,color:'#7FCFA0',marginTop:1}}>CI: {ci.nume_client}</div>
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:4,flexShrink:0}}>
                    <BedDouble size={13} color="rgba(159,215,255,0.35)"/>
                    <button onClick={()=>setLenjerii((l:any)=>({...l,[ci.id]:Math.max(1,(l[ci.id]??lenDef)-1)}))}
                      style={{width:24,height:24,borderRadius:5,border:'0.5px solid rgba(159,215,255,0.2)',background:'rgba(159,215,255,0.06)',color:'rgba(214,228,244,0.8)',cursor:'pointer',fontSize:15,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:300}}>−</button>
                    <span style={{fontSize:15,fontWeight:600,color:'#E3C77A',minWidth:20,textAlign:'center' as const}}>{len}</span>
                    <button onClick={()=>setLenjerii((l:any)=>({...l,[ci.id]:(l[ci.id]??lenDef)+1}))}
                      style={{width:24,height:24,borderRadius:5,border:'0.5px solid rgba(159,215,255,0.2)',background:'rgba(159,215,255,0.06)',color:'rgba(214,228,244,0.8)',cursor:'pointer',fontSize:15,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:300}}>+</button>
                  </div>
                  <span style={{fontSize:11.5,fontWeight:600,padding:'2px 7px',borderRadius:4,color:'#7FCFA0',background:'rgba(74,222,128,0.1)',border:'0.5px solid rgba(74,222,128,0.2)',flexShrink:0}}>CI</span>
                </div>
              )
            })}
          </div>
        </div>


        {/* ROW GRAFICE */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 300px',gap:12}} className="grafice-grid">
          {/* REVENUE */}
          <div className="fx-panel" style={panel}>
            <div style={panelHdr}>
              <span style={panelTitle}>Venituri lunare · ultimele 12 luni</span>
              {evolutie&&evolutie.length>=3&&(()=>{ const lc=evolutie[evolutie.length-2], lp=evolutie[evolutie.length-3], p=lp.lei?Math.round((lc.lei/lp.lei-1)*100):null
                return <div data-venituri-antet style={{display:'flex',alignItems:'center',gap:10}}>
                  <span style={{fontSize:11.5,color:'rgba(169,200,232,0.75)',fontFamily:'monospace'}}>{lc.eticheta}: {lc.lei.toLocaleString('ro-RO')} RON</span>
                  {p!=null&&<span style={{fontSize:11.5,color:p>=0?'#7FCFA0':'#E08E8E',fontFamily:'monospace',fontWeight:700}} title={`${lc.eticheta} față de ${lp.eticheta}`}>{p>=0?'▲':'▼'} {Math.abs(p)}% vs {lp.eticheta}</span>}
                </div> })()}
            </div>
            <div style={{padding:'16px 14px 10px'}}>
              {evolutie?<GraficVenituri luni={evolutie}/>:<div style={{height:124,display:'flex',alignItems:'center',justifyContent:'center',fontSize:12,color:'rgba(159,215,255,0.4)'}}>Se încarcă evoluția…</div>}
              <div style={{display:'flex',gap:16,marginTop:10}}>
                <div>
                  <div style={{fontFamily:'monospace',fontSize:18,fontWeight:700,color:'#7FA8E0'}}>{(stats.incasariNet||0).toLocaleString('ro-RO')}</div>
                  <div style={{fontSize:11.5,color:'rgba(159,215,255,0.4)'}}>RON net încasat luna curentă</div>
                </div>
                <div style={{marginLeft:'auto'}}>
                  <div style={{fontFamily:'monospace',fontSize:18,fontWeight:700,color:'#6CC28F'}}>{(stats.comisioaneLuna||0).toLocaleString('ro-RO')}</div>
                  <div style={{fontSize:11.5,color:'rgba(159,215,255,0.4)'}}>RON comisioane</div>
                </div>
              </div>
            </div>
            {/* Acoperire cheltuieli luna precedenta */}
            {cheltuieliLP.total>0&&(
              <div style={{padding:'0 14px 14px'}}>
                <div style={{background:'rgba(14,27,43,0.5)',borderRadius:8,padding:'10px 12px',border:'1px solid rgba(159,215,255,0.08)'}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6}}>
                    <span style={{fontSize:11.5,color:'rgba(159,215,255,0.45)',textTransform:'uppercase' as const,letterSpacing:'.06em'}}>
                      Acoperire cheltuieli luna anterioară
                    </span>
                    <span style={{fontSize:14,fontWeight:700,fontFamily:'monospace',
                      color:stats.incasariNet>=cheltuieliLP.total?'#7FCFA0':stats.incasariNet>=cheltuieliLP.total*0.7?'#E3C77A':'#E08E8E'}}>
                      {cheltuieliLP.total>0?Math.round(Math.min(100,stats.incasariNet/cheltuieliLP.total*100)):0}%
                    </span>
                  </div>
                  <div style={{height:5,background:'rgba(159,215,255,0.08)',borderRadius:3,overflow:'hidden'}}>
                    <div style={{
                      height:'100%',borderRadius:3,transition:'width .5s',
                      width:`${cheltuieliLP.total>0?Math.min(100,stats.incasariNet/cheltuieliLP.total*100):0}%`,
                      background:stats.incasariNet>=cheltuieliLP.total?'#7FCFA0':stats.incasariNet>=cheltuieliLP.total*0.7?'#E3C77A':'#E08E8E'
                    }}/>
                  </div>
                  <div style={{display:'flex',justifyContent:'space-between',marginTop:5}}>
                    <span style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>
                      Cheltuieli: {cheltuieliLP.total.toLocaleString('ro-RO')} RON
                    </span>
                    <span style={{fontSize:10.5,color:'rgba(159,215,255,0.3)'}}>
                      Încasat: {stats.incasariNet.toLocaleString('ro-RO')} RON
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* REZERVARI RECENTE */}
          <div className="fx-panel" style={panel}>
            <div style={panelHdr}>
              <span style={panelTitle}>Rezervări recente</span>
              <Link href="/rezervari" style={{fontSize:10.5,color:'#7FA8E0',textDecoration:'none',display:'flex',alignItems:'center',gap:2}}>TOATE <ArrowUpRight size={9}/></Link>
            </div>
            <div style={{overflow:'auto'}}>
              <table style={{width:'100%',borderCollapse:'collapse'}}>
                <thead><tr>
                  {['CLIENT','APARTAMENT','CI','CO','SUMĂ','CANAL'].map(h=>(
                    <th key={h} style={{padding:'7px 10px',textAlign:'left',fontSize:10.5,fontWeight:600,color:'rgba(159,215,255,0.35)',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid rgba(159,215,255,0.06)',whiteSpace:'nowrap'}}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {rezervariRecente.length===0
                    ?<tr><td colSpan={6} style={{padding:'20px 10px',textAlign:'center',fontSize:12,color:'rgba(159,215,255,0.3)'}}>Nicio rezervare</td></tr>
                    :rezervariRecente.map((r:any)=>(
                      <tr key={r.id}>
                        <td style={{padding:'8px 10px',fontSize:12,fontWeight:500,color:'#FFFFFF',borderBottom:'1px solid rgba(159,215,255,0.04)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',maxWidth:100}}>{r.nume_client}</td>
                        <td style={{padding:'8px 10px',fontSize:12,color:'rgba(159,215,255,0.55)',borderBottom:'1px solid rgba(159,215,255,0.04)',whiteSpace:'nowrap',maxWidth:90,overflow:'hidden',textOverflow:'ellipsis'}}>{r.apartament?.nume||'—'}</td>
                        <td style={{padding:'8px 10px',fontSize:11.5,color:'rgba(214,228,244,0.5)',borderBottom:'1px solid rgba(159,215,255,0.04)',fontFamily:'monospace',whiteSpace:'nowrap'}}>{r.data_checkin?.slice(5)}</td>
                        <td style={{padding:'8px 10px',fontSize:11.5,color:'rgba(214,228,244,0.5)',borderBottom:'1px solid rgba(159,215,255,0.04)',fontFamily:'monospace',whiteSpace:'nowrap'}}>{r.data_checkout?.slice(5)}</td>
                        <td style={{padding:'8px 10px',fontSize:12,fontWeight:600,color:'#7FCFA0',borderBottom:'1px solid rgba(159,215,255,0.04)',fontFamily:'monospace',whiteSpace:'nowrap'}}>{Number(r.suma_incasata).toLocaleString('ro-RO')}{r.moneda&&r.moneda!=='RON'?` ${r.moneda}`:''}</td>
                        <td style={{padding:'8px 10px',borderBottom:'1px solid rgba(159,215,255,0.04)',whiteSpace:'nowrap'}}><CanalBadge canal={r.canal}/></td>
                      </tr>
                    ))
                  }
                </tbody>
              </table>
            </div>
          </div>

          {/* RIGHT COL */}
          <div style={{display:'flex',flexDirection:'column',gap:12}}>
            <div className="fx-panel" style={panel}>
              <div style={panelHdr}><span style={panelTitle}>Ocupare</span></div>
              <div style={{padding:'12px 14px'}}>
                <div style={{display:'flex',alignItems:'baseline',gap:6,marginBottom:8}}>
                  <span style={{fontFamily:'monospace',fontSize:32,fontWeight:700,color:gradOcupare>60?'#6CC28F':'#D9A85C',letterSpacing:-1}}>{gradOcupare}%</span>
                  <span style={{fontSize:11.5,color:'rgba(159,215,255,0.4)'}}>grad ocupare luna curentă</span>
                </div>
                <div style={{height:6,background:'rgba(159,215,255,0.08)',borderRadius:3,overflow:'hidden',marginBottom:8}}>
                  <div style={{height:'100%',width:`${gradOcupare}%`,background:gradOcupare>60?'linear-gradient(90deg,#6CC28F,#7FCFA0)':'linear-gradient(90deg,#D9A85C,#E3C77A)',borderRadius:3,transition:'width 0.6s ease'}}/>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6}}>
                  <div style={{background:'rgba(34,197,94,0.08)',border:'1px solid rgba(34,197,94,0.15)',borderRadius:6,padding:'6px 8px'}}>
                    <div style={{fontFamily:'monospace',fontSize:16,fontWeight:700,color:'#7FCFA0'}}>{new Set(rezervariCurente.map((r:any)=>r.apartament_id)).size}</div>
                    <div style={{fontSize:10.5,color:'rgba(159,215,255,0.35)'}}>OCUPATE AZI</div>
                  </div>
                  <div style={{background:'rgba(77,163,255,0.08)',border:'1px solid rgba(77,163,255,0.15)',borderRadius:6,padding:'6px 8px'}}>
                    <div style={{fontFamily:'monospace',fontSize:16,fontWeight:700,color:'#7BC8FF'}}>{Math.max(0,stats.apartamenteActive-new Set(rezervariCurente.map((r:any)=>r.apartament_id)).size)}</div>
                    <div style={{fontSize:10.5,color:'rgba(159,215,255,0.35)'}}>LIBERE AZI</div>
                  </div>
                </div>
              </div>
            </div>
            <div className="fx-panel" style={panel}>
              <div style={panelHdr}><span style={panelTitle}>Rezervări pe lună</span>{evolutie&&evolutie.length>=3&&(()=>{ const lc=evolutie[evolutie.length-2], lp=evolutie[evolutie.length-3], p=lp.rezervari?Math.round((lc.rezervari/lp.rezervari-1)*100):null
                return p!=null?<span data-trend-rez style={{fontSize:10.5,color:p>=0?'#6CC28F':'#E08E8E',fontFamily:'monospace'}} title={`${lc.eticheta}: ${lc.rezervari} față de ${lp.eticheta}: ${lp.rezervari}`}>{p>=0?'▲':'▼'} {Math.abs(p)}% {lc.eticheta} vs {lp.eticheta}</span>:null })()}</div>
              <div style={{padding:'10px 12px 8px'}}>
                {evolutie&&evolutie.length>1?<Sparkline data={evolutie.slice(0,-1).map(l=>l.rezervari)} color="#7FA8E0"/>:<div style={{height:40}}/>}
                <div style={{display:'flex',justifyContent:'space-between',marginTop:4}}>
                  <span style={{fontSize:10.5,color:'rgba(159,215,255,0.3)',fontFamily:'monospace'}}>{evolutie?.[0]?`${evolutie[0].eticheta} ${evolutie[0].an}`:''}</span>
                  <span style={{fontSize:10.5,color:'rgba(159,215,255,0.3)',fontFamily:'monospace'}}>{evolutie&&evolutie.length>1?`${evolutie[evolutie.length-2].eticheta}: ${evolutie[evolutie.length-2].rezervari} rez.`:''}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ══ PLĂȚI SCADENTE ══ */}
        <div className="fx-panel dash-doar-pc" style={panel}>
          <div style={panelHdr}>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <span style={panelTitle}>Plăți scadente — următoarele 14 zile</span>
              {totalScadente>0&&<span style={{fontSize:11.5,fontWeight:600,color:'#E08E8E',background:'rgba(248,113,113,0.12)',border:'1px solid rgba(248,113,113,0.25)',borderRadius:10,padding:'1px 7px'}}>{totalScadente} neachitate</span>}
            </div>
            <Link href="/cheltuieli" style={{fontSize:10.5,color:'#7FA8E0',textDecoration:'none',display:'flex',alignItems:'center',gap:2}}>TOATE <ArrowUpRight size={9}/></Link>
          </div>
          <div style={{padding:'10px 12px',display:'flex',flexDirection:'column',gap:6}}>
            {apts.map(apt=>{
              const items=getAptCheltuieli(apt.id)
              if(!items.length)return null
              const isOpen=!!expanded[apt.id]
              const totalApt=items.reduce((s,i)=>s+Number(i.valoare),0)
              const urgente=items.filter(i=>daysUntil(parseInt(i.data?.slice(8,10)||'1'),luna,an)<=3).length
              return(
                <div key={apt.id} style={{border:'1px solid rgba(100,160,255,0.12)',borderRadius:10,overflow:'hidden',background:'rgba(20,35,58,0.5)'}}>
                  <button onClick={()=>setExpanded(e=>({...e,[apt.id]:!e[apt.id]}))} style={{width:'100%',display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:'transparent',border:'none',cursor:'pointer',textAlign:'left'}}>
                    <div style={{display:'flex',alignItems:'center',gap:7,flex:1,minWidth:0}}>
                      {apt.nota&&<span style={{fontSize:11.5,fontWeight:600,color:'var(--accent-blue)',background:'rgba(77,163,255,0.12)',padding:'1px 7px',borderRadius:4,flexShrink:0}}>{apt.nota}</span>}
                      <span style={{fontSize:13,fontWeight:500,color:'#E8F4FF',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{apt.nume}</span>
                      {urgente>0&&<AlertTriangle size={12} color="#E08E8E" style={{flexShrink:0}}/>}
                    </div>
                    <div style={{display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
                      <span style={{fontSize:12,color:'rgba(159,215,255,0.5)'}}>{items.length} plăți</span>
                      <span style={{fontSize:12,fontWeight:500,color:'#E08E8E'}}>{totalApt.toLocaleString('ro-RO')} RON</span>
                      <ChevronDown size={13} color="rgba(159,215,255,0.35)" style={{transform:isOpen?'rotate(180deg)':'rotate(0)',transition:'transform .2s'}}/>
                    </div>
                  </button>
                  {isOpen&&(
                    <div style={{padding:'0 12px 12px',display:'flex',gap:8,flexWrap:'wrap',borderTop:'1px solid rgba(100,160,255,0.08)'}}>
                      {items.map(ch=>{
                        const dueDay=parseInt(ch.data?.slice(8,10)||'1')
                        const days=daysUntil(dueDay,luna,an)
                        const dc=dueColor(days,ch.status==='validat')
                        const isPaid=ch.status==='validat'
                        const lbl=UTIL_COLS.find(c=>c.key===ch.categorie)?.label||ch.descriere||ch.categorie
                        return(
                          <div key={ch.id} style={{display:'flex',alignItems:'stretch',background:dc.bg,border:`1px solid ${dc.border}`,borderRadius:10,overflow:'hidden',flexShrink:0,marginTop:8,transition:'all .2s'}}>
                            <div style={{padding:'10px 12px',lineHeight:1.3}}>
                              <div style={{fontSize:11.5,fontWeight:500,color:dc.text,textTransform:'uppercase',letterSpacing:'.04em',marginBottom:3}}>{lbl}</div>
                              <div style={{fontSize:16,fontWeight:600,color:isPaid?'#7FCFA0':'#E8F4FF',letterSpacing:'-.3px'}}>{Number(ch.valoare).toLocaleString('ro-RO')}<span style={{fontSize:11.5,fontWeight:400,marginLeft:3,color:'rgba(159,215,255,0.4)'}}>RON</span></div>
                              <div style={{fontSize:11.5,marginTop:3,color:dc.text,fontWeight:days<=3?600:400}}>{days<0?`întârziat ${Math.abs(days)}z`:days===0?'scadent azi':`${days}z rămase`}{days<=3&&!isPaid?' ⚠':''}</div>
                            </div>
                            <button onClick={()=>togglePaid(ch)} disabled={toggling===ch.id} style={{width:38,display:'flex',alignItems:'center',justifyContent:'center',background:isPaid?'rgba(74,222,128,0.15)':'rgba(100,160,255,0.06)',borderTop:'none',borderRight:'none',borderBottom:'none',borderLeft:`1px solid ${dc.border}`,cursor:'pointer',transition:'all .18s',opacity:toggling===ch.id?0.5:1}}>
                              <div style={{width:22,height:22,borderRadius:'50%',border:`2px solid ${isPaid?'#7FCFA0':dc.text}`,background:isPaid?'#7FCFA0':'transparent',display:'flex',alignItems:'center',justifyContent:'center',transition:'all .18s'}}>
                                {isPaid&&<Check size={12} color="#0E1B2B" strokeWidth={3}/>}
                              </div>
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
            {fiscalScadente.length>0&&(
              <div style={{border:'1px solid rgba(100,160,255,0.12)',borderRadius:10,background:'rgba(20,35,58,0.5)'}}>
                <button onClick={()=>setExpanded(e=>({...e,'fiscal':!e['fiscal']}))} style={{width:'100%',display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:'transparent',border:'none',cursor:'pointer',textAlign:'left'}}>
                  <span style={{fontSize:13,fontWeight:500,color:'#E8F4FF',flex:1}}>Obligații fiscale</span>
                  <div style={{display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
                    <span style={{fontSize:12,color:'rgba(159,215,255,0.5)'}}>{fiscalScadente.length} obligații</span>
                    <ChevronDown size={13} color="rgba(159,215,255,0.35)" style={{transform:expanded['fiscal']?'rotate(180deg)':'rotate(0)',transition:'transform .2s'}}/>
                  </div>
                </button>
                {expanded['fiscal']&&(
                  <div style={{padding:'0 12px 12px',display:'flex',gap:8,flexWrap:'wrap',borderTop:'1px solid rgba(100,160,255,0.08)'}}>
                    {fiscalScadente.map(ft=>{
                      const item=cheltuieli.find(c=>c.categorie===ft.key&&!c.apartament_id)
                      const days=daysUntil(ft.due,luna,an)
                      const isPaid=item?.status==='validat'
                      const dc=dueColor(days,isPaid||false)
                      return(
                        <div key={ft.key} style={{display:'flex',alignItems:'stretch',background:dc.bg,border:`1px solid ${dc.border}`,borderRadius:10,overflow:'hidden',flexShrink:0,marginTop:8}}>
                          <div style={{padding:'10px 12px',lineHeight:1.3}}>
                            <div style={{fontSize:11.5,fontWeight:500,color:dc.text,textTransform:'uppercase',letterSpacing:'.04em',marginBottom:3}}>{ft.label}</div>
                            <div style={{fontSize:16,fontWeight:600,color:isPaid?'#7FCFA0':'#E8F4FF'}}>{item?Number(item.valoare).toLocaleString('ro-RO'):'—'}<span style={{fontSize:11.5,fontWeight:400,marginLeft:3,color:'rgba(159,215,255,0.4)'}}>RON</span></div>
                            <div style={{fontSize:11.5,marginTop:3,color:dc.text,fontWeight:days<=3?600:400}}>{days<0?`întârziat ${Math.abs(days)}z`:days===0?'scadent azi':`${days}z rămase`}</div>
                          </div>
                          {item&&<button onClick={()=>togglePaid(item)} disabled={toggling===item.id} style={{width:38,display:'flex',alignItems:'center',justifyContent:'center',background:isPaid?'rgba(74,222,128,0.15)':'rgba(100,160,255,0.06)',borderTop:'none',borderRight:'none',borderBottom:'none',borderLeft:`1px solid ${dc.border}`,cursor:'pointer',opacity:toggling===item.id?0.5:1}}>
                            <div style={{width:22,height:22,borderRadius:'50%',border:`2px solid ${isPaid?'#7FCFA0':dc.text}`,background:isPaid?'#7FCFA0':'transparent',display:'flex',alignItems:'center',justifyContent:'center',transition:'all .18s'}}>{isPaid&&<Check size={12} color="#0E1B2B" strokeWidth={3}/>}</div>
                          </button>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {totalScadente===0&&<div style={{padding:'20px',textAlign:'center',fontSize:12,color:'rgba(159,215,255,0.25)'}}>Nicio plată scadentă în următoarele 14 zile 🎉</div>}
          </div>
        </div>


        {/* TABEL VERIFICARE CALCUL INCASARI */}
        {rezLunaDsp.length>0&&(()=>{
          const aptM=Object.fromEntries(apts.map((a:any)=>[a.id,a]))
          const isExcl=(id:string)=>{const a=aptM[id];return a?.nota==='CG40'||a?.nota==='VM07'}
          const totVerde=Math.round(rezLunaDsp.filter(r=>!isExcl(r.apartament_id)).reduce((s:number,r:any)=>s+valRez(r),0))
          const totExcl=Math.round(rezLunaDsp.filter(r=>isExcl(r.apartament_id)).reduce((s:number,r:any)=>s+valRez(r),0))
          const thS:React.CSSProperties={padding:'6px 10px',textAlign:'left',fontSize:10.5,fontWeight:600,color:'rgba(159,215,255,0.35)',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid rgba(159,215,255,0.08)',whiteSpace:'nowrap'}
          const tdS:React.CSSProperties={padding:'7px 10px',fontSize:12,borderBottom:'1px solid rgba(159,215,255,0.04)',whiteSpace:'nowrap'}
          return(
            <div className="fx-panel dash-doar-pc" style={{...panel,marginTop:8}}>
              <div style={panelHdr}>
                <span style={panelTitle}>Rezervări {lunaLabel} — verificare calcul</span>
                <span style={{fontSize:11.5,color:'rgba(159,215,255,0.35)',fontFamily:'monospace'}}>{rezLunaDsp.length} rez. cu checkin în lună</span>
              </div>
              <div style={{overflowX:'auto'}}>
                <table style={{width:'100%',borderCollapse:'collapse'}}>
                  <thead><tr>
                    {['APT','CI','CO','NOPȚI','SUMĂ BRUTĂ','CANAL','FILTRAT'].map(h=><th key={h} style={thS}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {rezLunaDsp.map((r:any,i:number)=>{
                      const apt=aptM[r.apartament_id]
                      const excl=isExcl(r.apartament_id)
                      const nopti=r.nr_nopti||Math.round((new Date(r.data_checkout).getTime()-new Date(r.data_checkin).getTime())/86400000)
                      return(
                        <tr key={r.id||i} style={{opacity:excl?0.45:1}}>
                          <td style={{...tdS,fontWeight:700,color:excl?'#E08E8E':'#7FCFA0',fontFamily:'monospace'}}>{apt?.nota||'—'}</td>
                          <td style={{...tdS,color:'rgba(214,228,244,0.6)',fontFamily:'monospace'}}>{r.data_checkin?.slice(5)}</td>
                          <td style={{...tdS,color:'rgba(214,228,244,0.6)',fontFamily:'monospace'}}>{r.data_checkout?.slice(5)}</td>
                          <td style={{...tdS,color:'rgba(214,228,244,0.5)',fontFamily:'monospace',textAlign:'center' as const}}>{nopti}</td>
                          <td style={{...tdS,fontWeight:700,fontFamily:'monospace',color:excl?'#E08E8E':'#7FCFA0'}}>{valRez(r).toLocaleString('ro-RO')}</td>
                          <td style={tdS}><CanalBadge canal={r.canal}/></td>
                          <td style={{...tdS,fontSize:10.5,fontWeight:600,color:excl?'#E08E8E':'#7FCFA0'}}>{excl?'EXCLUS':'VERDE'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{borderTop:'1px solid rgba(74,222,128,0.25)'}}>
                      <td colSpan={4} style={{...tdS,fontWeight:700,color:'#7FCFA0'}}>TOTAL VERDE (filtrat)</td>
                      <td style={{...tdS,fontWeight:700,fontFamily:'monospace',color:'#7FCFA0',fontSize:13}}>{totVerde.toLocaleString('ro-RO')}</td>
                      <td colSpan={2} style={tdS}/>
                    </tr>
                    <tr>
                      <td colSpan={4} style={{...tdS,fontWeight:600,color:'#E08E8E'}}>Total CG40+VM07 (exclus)</td>
                      <td style={{...tdS,fontWeight:600,fontFamily:'monospace',color:'#E08E8E'}}>{totExcl.toLocaleString('ro-RO')}</td>
                      <td colSpan={2} style={tdS}/>
                    </tr>
                    <tr style={{borderTop:'1px solid rgba(159,215,255,0.12)'}}>
                      <td colSpan={4} style={{...tdS,fontWeight:700,color:'rgba(214,228,244,0.8)'}}>TOTAL ALL</td>
                      <td style={{...tdS,fontWeight:700,fontFamily:'monospace',color:'rgba(214,228,244,0.8)',fontSize:13}}>{(totVerde+totExcl).toLocaleString('ro-RO')}</td>
                      <td colSpan={2} style={tdS}/>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )
        })()}

      </div>

      {/* LISTA UNIFICATA — MESAJE DE AZI */}
      {mesajeListOpen&&(
        <MesajePeRand
          tasks={mesajeTasks.map(t=>{ const r=(t.categorie==='checkin'||t.categorie==='gata')?checkinAzi.find((x:any)=>x.id===t.rawId):null; const aid=r?.apartament?.id
            return {...t,trimis:mesajeSentIds.has(t.id),curatenie:r?((curatateInainte[aid]&&!['gata','inceput'].includes(curatenieAzi[aid]?.status))?{status:'gata',ora:'00:00',din:curatateInainte[aid].slice(8,10)+'.'+curatateInainte[aid].slice(5,7)}:(curatenieAzi[aid]||{status:'neinceput'})):undefined} })}
          numereLipsa={numereLipsa}
          telSugestii={telSugestii}
          filaInitiala={mesajeFila}
          traducandId={translatingMesajId}
          waLink={waLink}
          onTrimis={t=>trimiteMesajTask(mesajeTasks.find(x=>x.id===t.id)!)}
          onNuAzi={anuleazaMesaj}
          onAnuleazaNuAzi={restaureazaMesaj}
          sterse={mesajeSterse}
          trimiseOrdine={Object.entries(trimiseLa).sort((a,b)=>a[1].localeCompare(b[1])).map(x=>x[0])}
          onNetrimis={marcheazaNetrimis}
          onUpdate={updateMesajOverride}
          onTraduce={t=>traduceMesaj(t)}
          onSalveazaTelefon={t=>salveazaTelefonRezervare(mesajeTasks.find(x=>x.id===t.id)!)}
          onSalveazaNumar={salveazaNumarRezervare}
          onClose={()=>setMesajeListOpen(false)}
        />
      )}
    </>
  )
}

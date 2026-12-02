'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, getStorageUrl, reorderAptsSubset, persistAptOrdine } from '@/lib/supabase'
import AptPicker, { citesteFirme } from '@/components/AptPicker'
import { doarPagina1Furnizor, doarPrimaPagina } from '@/lib/pdfPrimaPagina'
import { PageHeader } from '@/components/Layout'
import { Toast, useToast, ConnectionError } from '@/components/ui'
import { Upload, FileText, Check, Trash2, Plus, Loader, AlertCircle, RefreshCw, GripVertical, ChevronUp, ChevronDown } from 'lucide-react'
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

const FURNIZORI_LIST = [
  'E.ON Curent','E.ON Gaz','E.ON DUO','Urbica','TermoService','Salubris',
  'Orange','Vodafone','Royal','Internet','Asociatie','Alta',
]

const FURNIZOR_COLORS: Record<string,string> = {
  'E.ON Curent':  '#FCD34D','E.ON Gaz':    '#FB923C','E.ON DUO': '#FBBF24',
  'Urbica':       '#60A5FA','TermoService':'#F87171',
  'Salubris':     '#4ADE80','Orange':      '#FB923C',
  'Vodafone':     '#F87171','Royal':       '#C084FC',
  'Internet':     '#38BDF8','Asociatie':   '#A78BFA',
  'Alta':         '#94A3B8',
}

// Categoriile reale din tabela `cheltuieli` (folosite in arhiva salvata)
const CATEGORIE_ARHIVA: Record<string,{label:string,color:string}> = {
  eon_curent: { label:'E.ON Energie', color:'#FCD34D' },
  eon_gaz:    { label:'E.ON Gaz',     color:'#FB923C' },
  eon_duo:    { label:'E.ON DUO',     color:'#FBBF24' },
  asociatie:  { label:'Asociație',    color:'#A78BFA' },
  salubris:   { label:'Salubris',     color:'#4ADE80' },
  internet:   { label:'Internet',     color:'#38BDF8' },
  alte:       { label:'Alte',         color:'#94A3B8' },
}

type Factura = {
  id?: string
  filename: string
  furnizor: string
  categorie?: string
  categorieLabel: string
  suma_totala: number
  moneda: string
  data_scadenta: string | null
  data_emitere: string | null
  perioada: string
  nr_factura: string
  tip_serviciu: string
  detalii: string
  adresa_consum?: string
  adresa_titular?: string
  titular?: string
  adrese_matching?: string[]
  apartament_id: string | null
  _autoMatched?: boolean
  _nrApartament?: string | null
  _aptConflict?: string | null
  errorMsg?: string
  status: 'procesat' | 'salvat' | 'eroare'
  processing?: boolean
  base64Preview?: string
  mimeType?: string
  cheltuiala_id?: string
  file_url?: string
}

// "null"/goale nu sunt numere de factura valide - AI-ul poate returna literal textul "null"
// cand nu gaseste valoarea; fara filtrul asta, orice 2 facturi fara numar se marcau ca duplicat
function validNr(nr?: string | null): string {
  const s = (nr || '').trim()
  return s && s.toLowerCase() !== 'null' ? s : ''
}

// Dubluri (cerut direct: „dacă avem vreo factură care se dublează, să ni se menționeze în aplicație”).
// Aceeasi factura = acelasi numar de factura (din nota „Factură <nr> | <perioadă>”), sau acelasi furnizor + aceeasi
// suma + aceeasi perioada pe acelasi apartament.
const nrDinNota = (nota?: string | null) => { const m = /Factur[aă]\s+([^|]+?)\s*(\||$)/i.exec(nota || ''); const n = (m?.[1] || '').trim(); return /\d{4,}/.test(n) && !/\.(pdf|jpe?g|png)$/i.test(n) ? n.replace(/\s+/g, '') : '' }
const perioadaDinNota = (nota?: string | null) => String(nota || '').split('|')[1]?.trim().toLowerCase() || ''
const furnizorDin = (d?: string | null) => String(d || '').split('—').pop()!.toLowerCase().replace(/[^a-z0-9]/g, '')
function suntDubluri(a: { nr: string; apt: string | null; fz: string; val: number; per: string }, b: { nr: string; apt: string | null; fz: string; val: number; per: string }) {
  // acelasi numar: dublura daca e pe acelasi apartament sau cu aceeasi suma (o factura Urbica impartita pe mai multe
  // apartamente are acelasi numar dar sume diferite - nu e dublura)
  if (a.nr && b.nr) return a.nr === b.nr && (a.apt === b.apt || Math.abs(a.val - b.val) < 0.01)
  return !!a.apt && a.apt === b.apt && !!a.fz && a.fz === b.fz && Math.abs(a.val - b.val) < 0.01 && !!a.per && a.per === b.per
}
const cheieArhiva = (s: any) => ({ nr: nrDinNota(s.nota), apt: s.apartament_id, fz: furnizorDin(s.descriere), val: Number(s.valoare) || 0, per: perioadaDinNota(s.nota) })

export default function FacturiPage() {
  const fileRef = useRef<HTMLInputElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)
  const [facturi, setFacturi] = useState<Factura[]>([])
  const [apts, setApts] = useState<any[]>([])
  const dndSensorsArh = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const [savedFacturi, setSavedFacturi] = useState<any[]>([])
  // firma fiecarui apartament - arhiva e impartita pe sectiuni ca in Apartamente (cerut direct)
  const [firme, setFirme] = useState<Record<string, string>>({})
  useEffect(() => { citesteFirme().then(setFirme) }, [])
  // id cheltuiala -> celelalte inregistrari care par aceeasi factura
  const dubluriArhiva = useMemo(() => {
    const m: Record<string, any[]> = {}
    const k = savedFacturi.map(cheieArhiva)
    for (let i = 0; i < savedFacturi.length; i++) for (let j = i + 1; j < savedFacturi.length; j++)
      if (suntDubluri(k[i], k[j])) { (m[savedFacturi[i].id] ||= []).push(savedFacturi[j]); (m[savedFacturi[j].id] ||= []).push(savedFacturi[i]) }
    return m
  }, [savedFacturi])
  // factura tocmai procesata care exista deja in arhiva
  const dublaDe = (f: Factura) => {
    const a = { nr: validNr(f.nr_factura).replace(/\s+/g, ''), apt: f.apartament_id, fz: String(f.furnizor || '').toLowerCase().replace(/[^a-z0-9]/g, ''), val: Number(f.suma_totala) || 0, per: String(f.perioada || '').trim().toLowerCase() }
    if (!/\d{4,}/.test(a.nr)) a.nr = ''
    return savedFacturi.find(s => s.id !== f.cheltuiala_id && suntDubluri(a, cheieArhiva(s))) || null
  }
  const [loadingArchiva, setLoadingArchiva] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<Factura | null>(null)
  // factura deschisa in pop-up pe pagina (cerut direct: „să fie pop-up pe pagină, să-mi fie la îndemână, să nu se mai
  // deschidă pe o pagină nouă”) - PDF in iframe, poza ca imagine; Esc / click in afara inchide
  const [vezi, setVezi] = useState<{ url: string; titlu: string; sub: string; pdf: boolean } | null>(null)
  useEffect(() => { if (!vezi) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setVezi(null) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [vezi])
  const estePdf = (url: string, mime?: string) => mime ? mime === 'application/pdf' : /\.pdf($|\?)/i.test(url)
  const [saving, setSaving] = useState<string | null>(null)
  const [searchArchiva, setSearchArchiva] = useState<string>('')
  // arhiva: fiecare apartament e strans implicit, se deschide la click (cerut direct); se tine minte pe dispozitiv
  const [arhDeschise, setArhDeschise] = useState<string[]>([])
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem('arhiva_deschise') || '[]'); if (Array.isArray(v)) setArhDeschise(v) } catch {} }, [])
  const comutaArh = (id: string) => setArhDeschise(prev => { const n = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]; try { localStorage.setItem('arhiva_deschise', JSON.stringify(n)) } catch {}; return n })
  const [syncingAll, setSyncingAll] = useState(false)
  const [editArchiva, setEditArchiva] = useState<any>(null)
  const [editArchivaForm, setEditArchivaForm] = useState({apartament_id:'',valoare:'',status:'nevalidat',data:'',categorie:'alte'})
  const { toast, show } = useToast()

  useEffect(() => {
    loadApts()
    loadSaved()
  }, [])

  async function loadApts() {
    const { data } = await supabase.from('apartamente').select('id,nume,nota,adresa,status,ordine').order('ordine', { ascending: true, nullsFirst: false }).order('nota,nume')
    setApts(data || [])
  }

  // Extrage numarul apartamentului din cod nota (L83->83, N32->32, CG40->40, EX59->59)
  // Coduri locatie Urbica → nota apartament (direct, pentru cazuri speciale)
  const URBICA_COD_NOTA_MAP: Record<string,string> = {
    'is9pgrum': 'NT9',   // Newton Urban - nr apartament e 9N3, nestandard
  }

  // Royal app: Bl R7 ap 99 = R99
  const ROYAL_AP_MAP: Record<string,string> = {
    '99': 'R99',
    '9': 'R99', // fallback
  }
  function matchByRoyal(adresa: string | null, nrApt: string | null, aptList: any[]): string | null {
    const a = (adresa||'').toLowerCase()
    const isRoyalAddr = a.includes('r7') || a.includes('royal') || a.includes('bl. r')
    // Cauta dupa nr apartament
    if (nrApt) {
      const nota = ROYAL_AP_MAP[nrApt]
      if (nota) {
        const apt = aptList.find((x:any) => (x.nota||'').toUpperCase() === nota)
        if (apt) return apt.id
      }
    }
    // Daca adresa e Royal si nu avem nr, cauta dupa R99 direct
    if (isRoyalAddr) {
      const apt = aptList.find((x:any) => (x.nota||'').toUpperCase() === 'R99')
      if (apt) return apt.id
    }
    return null
  }

  // Coduri locatie Urbica → numar apartament
  const URBICA_COD_MAP: Record<string,string> = {
    'isextia5': '83',  // L83 Lazar Comfy
    'is1c3zgu': '94',  // L94 Palas Retreat
    'isue3rni': '88',  // L88 Palas SkyNest
    'isqu7njc': '99',  // L99 Airy Palas
    'isrjpjvo': '32',  // N32 Mint Loft Copou
    'is9woaaw': '33',  // N33
    'isbiba8y': '59',  // EX59 Cozy Studio
    'is9pgrum': '9',   // NT9 Newton Urban
    'isxdhxbg': '64',  // C64 SkyPort
    'islynpyd': '16',  // Canta
  }

  function extractAptNr(nota: string | null): string | null {
    if (!nota) return null
    const m = nota.match(/\d+/)
    return m ? m[0] : null
  }

  // Auto-potrivire apartament dupa adresa + numar apartament din factura
  function matchApartament(adresaFactura: string | null, aptList: any[], nrAptExplicit?: string | null): string | null {
    if (!adresaFactura || !aptList.length) return null
    const af = adresaFactura.toLowerCase().replace(/[,\.\-]/g,' ').replace(/\s+/g,' ').trim()
    const keywords = af.split(' ').filter((w:string) => w.length > 3)

    // Numarul apartamentului: prioritate la cel extras explicit de AI
    // Fallback: cauta "ap X" sau "apartament X" in adresa (NU "nr X" care e nr strada)
    let apNrInAddr: string | null = nrAptExplicit || null
    if (!apNrInAddr) {
      // Cauta explicit "ap 99", "ap. 99", "apartament 99" - NU "nr 18A"
      const apMatch = af.match(/\bap(?:artament|\.)?\s*(\d+)\b/i)
      apNrInAddr = apMatch ? apMatch[1] : null
    }

    let bestMatch: {id:string; score:number} | null = null
    for (const apt of aptList) {
      const aptAddr = (apt.adresa || '').toLowerCase().replace(/[,\.\-]/g,' ')
      const aptNota = (apt.nota || '').toLowerCase()
      const aptNume = (apt.nume || '').toLowerCase()
      const aptNr = extractAptNr(apt.nota) // numarul din cod: L83->83, N32->32, L99->99
      let score = 0

      // Matching dupa adresa (cuvinte cheie comune)
      if (aptAddr) {
        for (const kw of keywords) {
          if (aptAddr.includes(kw)) score += 2
        }
      }

      // BONUS DECISIV: numarul apartamentului din factura == numarul din codul apartamentului
      // Daca nr apartament e cunoscut si nu se potriveste → penalizare puternica
      // comparat ca NUMAR: „AP.2” din factura = HD02 (inainte „2” ≠ „02” ca text → HD02 penalizat, castiga Canta)
      if (apNrInAddr && aptNr) {
        if (Number(apNrInAddr) === Number(aptNr)) score += 50  // match perfect - castig garantat
        else score -= 30                        // nr diferit - eliminat practic
      }

      // Bonus nota/nume direct in adresa
      if (aptNota.length > 2 && af.includes(aptNota)) score += 5
      if (aptNume.length > 2 && af.includes(aptNume)) score += 3

      if (score > 0 && (!bestMatch || score > bestMatch.score)) {
        bestMatch = { id: apt.id, score }
      }
    }
    return bestMatch && bestMatch.score >= 2 ? bestMatch.id : null
  }

  // Matching si dupa titular (ex: "Canta Alexandru" → apt nota "Canta")
  function matchByTitular(titular: string | null, aptList: any[]): string | null {
    if (!titular || !aptList.length) return null
    const t = titular.toLowerCase()
    for (const apt of aptList) {
      const nota = (apt.nota || '').toLowerCase()
      const nume = (apt.nume || '').toLowerCase()
      if (nota.length > 2 && t.includes(nota)) return apt.id
      if (nume.length > 3 && t.includes(nume)) return apt.id
    }
    return null
  }

  // Matching special pentru TermoService - adresa in format "AC05, Bl A43, Sc A, Ap 08"
  // Mircea = Bl A43, Canta = Bl 503
  const TERMOSERVICE_BL_MAP: Record<string,string> = {
    'a43': 'Mircea',      // str. Vamasoaia, Bl A43
    'vamasoaia': 'Mircea',
  }

  // Ebloc matching dupa adresa
  const EBLOC_ADDR_MAP: Record<string,string> = {
    'rozelor': 'HD02',   // Aleea Rozelor nr 40, ap 2
    'rozelor 40': 'HD02',
  }
  function matchByEbloc(adresa: string | null, aptList: any[]): string | null {
    if (!adresa) return null
    const a = adresa.toLowerCase()
    for (const [keyword, aptNota] of Object.entries(EBLOC_ADDR_MAP)) {
      if (a.includes(keyword)) {
        const apt = aptList.find((x:any) => (x.nota||'').toUpperCase() === aptNota)
        if (apt) return apt.id
      }
    }
    return null
  }
  function matchByTermoService(adresa: string | null, aptList: any[]): string | null {
    if (!adresa) return null
    const a = adresa.toLowerCase()
    for (const [bl, aptNota] of Object.entries(TERMOSERVICE_BL_MAP)) {
      if (a.includes(bl)) {
        const apt = aptList.find((x:any) =>
          (x.nota||'').toLowerCase().includes(aptNota.toLowerCase()) ||
          (x.nume||'').toLowerCase().includes(aptNota.toLowerCase())
        )
        if (apt) return apt.id
      }
    }
    return null
  }

  async function saveEditArchiva() {
    if (!editArchiva) return
    setSaving('archiva-edit')
    const eraValidat = editArchiva.status === 'validat'
    const devineValidat = editArchivaForm.status === 'validat'
    const updates: {
      apartament_id: string | null; valoare: number; status: string; data: string; categorie: string; data_plata?: string | null
    } = {
      apartament_id: editArchivaForm.apartament_id || null,
      valoare: parseFloat(editArchivaForm.valoare) || editArchiva.valoare,
      status: editArchivaForm.status,
      data: editArchivaForm.data || editArchiva.data,
      categorie: editArchivaForm.categorie || editArchiva.categorie,
    }
    // Inregistreaza automat data cand factura e marcata ca platita (tranzitie nevalidat -> validat)
    if (devineValidat && !eraValidat) updates.data_plata = new Date().toISOString().slice(0,10)
    else if (!devineValidat) updates.data_plata = null
    const { error } = await supabase.from('cheltuieli').update(updates).eq('id', editArchiva.id)
    if (error) show('error', error.message)
    else { show('success', 'Factură actualizată'); setEditArchiva(null); loadSaved() }
    setSaving(null)
  }

  async function sincronizeazaToate() {
    setSyncingAll(true)
    let count = 0
    for (const f of savedFacturi.filter(s => !s.cheltuiala_sincronizata)) {
      if (!f.apartament_id) continue
      // Verifica daca exista deja in cheltuieli
      const { data: existing } = await supabase.from('cheltuieli')
        .select('id').eq('fisier_url', f.fisier_url).limit(1)
      if (existing && existing.length > 0) continue
      // Data: luna emiterii (data facturii) dar cu ziua scadentei
      const dataFactura = f.data || new Date().toISOString().slice(0,10)
      const categorieToColKey: Record<string,string> = {
        'E.ON Gaz':'eon_gaz','E.ON Curent':'eon_curent','E.ON Energie':'eon_curent','E.ON DUO':'eon_curent',
        'Urbica':'asociatie','TermoService':'asociatie','Royal':'asociatie',
        'Salubris':'salubris','Internet':'internet','Asociatie':'asociatie','Chirie':'chirie',
      }
      const colKey = categorieToColKey[f.categorie||''] || 'alte'
      await supabase.from('cheltuieli').insert({
        apartament_id: f.apartament_id,
        categorie: colKey,
        descriere: f.descriere || f.categorie,
        valoare: f.valoare,
        data: dataFactura,
        status: 'nevalidat',
        suportat_de: 'administrator',
        tva: 0,
        nota: f.nota || '',
        fisier_url: f.fisier_url,
      })
      count++
    }
    show('success', count > 0 ? `✓ Sincronizate ${count} facturi` : 'Toate facturile sunt deja sincronizate')
    setSyncingAll(false)
    loadSaved()
  }

  async function loadSaved() {
    setLoadingArchiva(true)
    setLoadError(false)
    // Bail safety: daca query-ul Supabase atarna (retea blocata/timeout), fortam iesirea dupa 13s
    const bail = setTimeout(()=>{ setLoadingArchiva(false); setLoadError(true) }, 20000)
    try{
      const { data, error } = await supabase.from('cheltuieli')
        .select('id,descriere,valoare,data,nota,categorie,status,apartament_id,fisier_url,data_plata,created_at')
        .not('fisier_url', 'is', null)
        .order('data', { ascending: false })
      if(error) throw error
      setSavedFacturi(data || [])
      clearTimeout(bail)
    }catch(err){ console.error('[facturi loadSaved]', err); clearTimeout(bail); setLoadError(true) }
    setLoadingArchiva(false)
  }

  async function deleteFacturaSalvata(id: string) {
    if (!confirm('Ștergi această cheltuială?')) return
    const { error } = await supabase.from('cheltuieli').delete().eq('id', id)
    if (error) show('error', error.message)
    else { show('success', 'Cheltuială ștearsă'); loadSaved() }
  }

  async function processFile(file: File) {
    const id = Math.random().toString(36).slice(2)
    const mimeType = file.type || 'application/pdf'

    // add placeholder
    setFacturi(f => [...f, {
      id, filename: file.name, furnizor: '...', categorieLabel: '...', suma_totala: 0,
      moneda: 'RON', data_scadenta: null, data_emitere: null, perioada: '', nr_factura: '', tip_serviciu: '',
      detalii: '', apartament_id: null, status: 'procesat', processing: true,
    }])

    // convert to base64
    const base64Data = await new Promise<string>((res, rej) => {
      const r = new FileReader()
      r.onload = () => res((r.result as string).split(',')[1])
      r.onerror = rej
      r.readAsDataURL(file)
    })

    // preview URL
    let previewUrl = URL.createObjectURL(file)

    // Upload fisier in Supabase Storage
    let fileUrl: string | null = null
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2,'0')
    const storagePath = `facturi/${now.getFullYear()}-${pad(now.getMonth()+1)}/${id}-${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`
    try {
      const { data: uploadData, error: uploadError } = await supabase.storage
        .from('Facturi')
        .upload(storagePath, file, { contentType: mimeType, upsert: true })
      if (!uploadError && uploadData) {
        fileUrl = getStorageUrl('Facturi', storagePath)
      }
    } catch {}

    try {
      const resp = await fetch('/api/facturi-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Data, mimeType, filename: file.name })
      })
      const data = await resp.json()
      if (data.error) throw new Error(data.error)

      // E.ON / Hidroelectrica: pastram doar pagina 1 (restul paginilor nu au sens) - inlocuim fisierul din storage si previzualizarea
      if (mimeType === 'application/pdf' && doarPagina1Furnizor(data.furnizor)) {
        const prima = await doarPrimaPagina(file)
        if (prima) {
          const cale1 = storagePath.replace(/(\.pdf)?$/i, '-p1.pdf')
          const { error: e2 } = await supabase.storage.from('Facturi').upload(cale1, prima, { contentType: 'application/pdf', upsert: true })
          if (!e2) {
            if (fileUrl) supabase.storage.from('Facturi').remove([storagePath]).then(() => {}, () => {})
            fileUrl = getStorageUrl('Facturi', cale1); previewUrl = URL.createObjectURL(prima)
          }
        }
      }

      // Potriveste apartamentul pentru o intrare (poate fi factura principala sau o luna
      // individuala din facturi_multiple - vezi Royal cu mai multe luni intr-un screenshot)
      // si construieste obiectul final de card. entryId separat, ca sa poata genera mai
      // multe carduri distincte din un singur fisier incarcat.
      function buildFactura(entryId: string, entryData: any, silent: boolean) {
        // Numarul apartamentului - prioritate: cod Urbica > nr_apartament din AI
        const nrDinCodUrbica = entryData.cod_locatie_urbica ? URBICA_COD_MAP[entryData.cod_locatie_urbica] || null : null
        const nrAptExplicit = nrDinCodUrbica || entryData.nr_apartament || null
        // Numarul apartamentului scris in adresa ("ap. 32") - verificare incrucisata cu codul Urbica.
        // Doua situatii pot arata identic (aceeasi luna, aceleasi sume pe bloc), singura diferenta e
        // apartamentul - daca cele doua surse nu se potrivesc, nu asociem automat nimic.
        const nrDinAdresa = String(entryData.adresa_consum || '').match(/\bap(?:artament)?\.?\s*(\d+)/i)?.[1]
          || (entryData.nr_apartament ? String(entryData.nr_apartament).replace(/\D/g, '') || null : null)
        const codNecunoscut = !!entryData.cod_locatie_urbica && !nrDinCodUrbica
        const aptConflict = !!nrDinCodUrbica && !!nrDinAdresa && Number(nrDinCodUrbica) !== Number(nrDinAdresa)
          ? `Cod Urbica ${entryData.cod_locatie_urbica} = ap. ${nrDinCodUrbica}, dar adresa din factură spune ap. ${nrDinAdresa} — alege apartamentul manual`
          : codNecunoscut
            ? `Cod Urbica ${entryData.cod_locatie_urbica} necunoscut (adresa: ap. ${nrDinAdresa || '?'}) — alege apartamentul manual`
            : null
        if (aptConflict) {
          if (!silent) show('error', `⚠ ${aptConflict}`)
          return {
            ...entryData, id: entryId, processing: false,
            base64Preview: previewUrl, mimeType, status: 'procesat' as const,
            apartament_id: null, _autoMatched: false,
            _nrApartament: nrDinCodUrbica || nrDinAdresa || null, _aptConflict: aptConflict,
            file_url: fileUrl || undefined,
          }
        }
        if (nrDinCodUrbica && !silent) {
          show('info', `Urbica cod ${entryData.cod_locatie_urbica} → ap. ${nrDinCodUrbica}`)
        }
        let autoAptId: string | null = null
        // Matching direct dupa nota (pentru NT9 si alte cazuri speciale cu cod Urbica)
        const notaDirecta = entryData.cod_locatie_urbica ? URBICA_COD_NOTA_MAP[entryData.cod_locatie_urbica] || null : null
        if (notaDirecta) {
          const aptDirect = apts.find((a:any) => a.nota === notaDirecta)
          if (aptDirect) {
            if (!silent) show('info', `Urbica cod ${entryData.cod_locatie_urbica} → ${notaDirecta}`)
            autoAptId = aptDirect.id
          }
        }
        // PRIORITATE 1: Royal (inainte de matching general - altfel 'ap 99' e confundat cu L99)
        const isRoyal = (entryData.furnizor||'').toLowerCase().includes('royal') ||
          (entryData.adresa_consum||'').toLowerCase().includes('bl. r7') ||
          (entryData.adresa_consum||'').toLowerCase().includes('bl r7')
        if (!autoAptId && isRoyal) {
          autoAptId = matchByRoyal(entryData.adresa_consum, nrAptExplicit, apts)
          if (autoAptId && !silent) show('info', `Royal → R99 ✓`)
        }

        // PRIORITATE 2: TermoService
        if (!autoAptId && (entryData.furnizor||'').toLowerCase().includes('termo')) {
          autoAptId = matchByTermoService(entryData.adresa_consum, apts)
        }

        // PRIORITATE 3: Ebloc
        if (!autoAptId) {
          const isEbloc = (entryData.furnizor||'').toLowerCase().includes('ebloc') ||
            (entryData.furnizor||'').toLowerCase().includes('e-bloc') ||
            (entryData.furnizor||'').toLowerCase().includes('kondo') ||
            (entryData.detalii||'').toLowerCase().includes('e-bloc')
          if (isEbloc) autoAptId = matchByEbloc(entryData.adresa_consum, apts)
        }

        // PRIORITATE 4: Matching general dupa adresa (Urbica, EON, etc)
        // Excludem Royal din matching general ca sa nu prinda 'ap 99' → L99
        if (!autoAptId && !isRoyal) {
          const adreseToTry = [entryData.adresa_consum, ...(entryData.adrese_matching || []), entryData.adresa_titular].filter(Boolean)
          for (const addr of adreseToTry) {
            autoAptId = matchApartament(addr, apts, nrAptExplicit)
            if (autoAptId) break
          }
        }

        // PRIORITATE 5: Matching dupa titular
        if (!autoAptId && entryData.titular) {
          autoAptId = matchByTitular(entryData.titular, apts)
        }
        return {
          ...entryData, id: entryId, processing: false,
          base64Preview: previewUrl, mimeType, status: 'procesat' as const,
          apartament_id: autoAptId,
          _autoMatched: !!autoAptId,
          _nrApartament: nrAptExplicit || nrDinAdresa || null,
          file_url: fileUrl || undefined,
        }
      }

      // Royal cu mai multe luni intr-un singur screenshot - cate o factura per luna detectata
      const luni = Array.isArray(data.facturi_multiple) ? data.facturi_multiple : []
      if (luni.length > 1) {
        const built = luni.map((luna: any, i: number) =>
          buildFactura(i === 0 ? id : Math.random().toString(36).slice(2), { ...data, ...luna }, i > 0)
        )
        setFacturi(f => [...f.filter(x => x.id !== id), ...built])
        show('info', `${built.length} luni detectate în screenshot — verifică fiecare și apasă Salvează`)
      } else {
        const facturaFinala = buildFactura(id, data, false)
        setFacturi(f => f.map(x => x.id === id ? facturaFinala : x))

        // Nu mai salvam automat, nici cand apartamentul e identificat automat - categoria
        // (ex. E.ON Gaz vs E.ON Energie) trebuie verificata manual inainte de salvare,
        // AI-ul mai greseste intre ele. Ramane doar apartamentul pre-completat, ca sa nu
        // mai trebuiasca cautat manual.
        if (facturaFinala.apartament_id) {
          const aptNume = apts.find((a:any) => a.id === facturaFinala.apartament_id)?.nume || ''
          show('info', `Asociat automat cu ${aptNume} — verifică categoria și apasă Salvează`)
        }
      }
    } catch (e: any) {
      setFacturi(f => f.map(x => x.id === id ? { ...x, processing: false, status: 'eroare' as const, furnizor: 'Eroare extragere' } : x))
      show('error', 'Eroare la procesare: ' + e.message)
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files) return
    Array.from(files).forEach(f => {
      if (f.type === 'application/pdf' || f.type.startsWith('image/')) processFile(f)
      else show('error', `${f.name}: doar PDF sau imagine`)
    })
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault(); setDragging(false)
    handleFiles(e.dataTransfer.files)
  }

  async function saveForcedToSupabase(f: Factura) {
    // Salvare fortata - bypass verificare duplicat, permite corectare erori
    if (!f.id || !f.apartament_id) return
    setSaving(f.id)
    const now = new Date()
    const pad = (n:number) => String(n).padStart(2,'0')
    const dataEmitereFortat = f.data_emitere
      ? f.data_emitere.slice(0,7)+'-01'
      : `${now.getFullYear()}-${pad(now.getMonth()+1)}-01`
    const dataScadenta = f.data_scadenta || `${now.getFullYear()}-${pad(now.getMonth()+1)}-25`
    const categorieToColKey: Record<string,string> = {
      'E.ON Gaz': 'eon_gaz', 'eon_gaz': 'eon_gaz',
      'E.ON Curent': 'eon_curent', 'E.ON DUO': 'eon_curent', 'eon_curent': 'eon_curent',
      'Urbica':'asociatie','TermoService':'asociatie','Royal':'asociatie',
      'Salubris':'salubris','Internet':'internet','Asociatie':'asociatie','Chirie':'chirie',
    }
    const colKey = categorieToColKey[f.categorieLabel || ''] || categorieToColKey[f.categorie || ''] || 'alte'
    const { data, error } = await supabase.from('cheltuieli').insert({
      apartament_id: f.apartament_id,
      categorie: colKey,
      descriere: `${f.categorieLabel} — ${f.furnizor}`,
      valoare: f.suma_totala,
      data: dataEmitereFortat,
      status: 'nevalidat',
      suportat_de: 'administrator',
      tva: 0,
      nota: `Factură ${validNr(f.nr_factura) || f.filename} | ${f.perioada || ''}`.trim(),
      fisier_url: f.file_url || null,
    }).select().single()
    if (error) { show('error', error.message) }
    else {
      setFacturi(list => list.map(x => x.id === f.id ? { ...x, status: 'salvat' as const, cheltuiala_id: data.id } : x))
      const aptNume = apts.find((a:any) => a.id === f.apartament_id)?.nota || ''
      show('success', `✓ Salvat forțat → ${aptNume}`)
      loadSaved()
    }
    setSaving(null)
  }

  async function saveToSupabase(f: Factura) {
    if (!f.id) return
    setSaving(f.id)

    // Verifica duplicat dupa numarul facturii, DOAR in cadrul aceluiasi apartament (vezi autoSave)
    const nrManual = validNr(f.nr_factura)
    if (nrManual && f.apartament_id) {
      const { data: existing } = await supabase.from('cheltuieli')
        .select('id').eq('apartament_id', f.apartament_id).ilike('nota', `%${nrManual}%`).limit(1)
      if (existing && existing.length > 0) {
        show('error', `⚠ Factura ${nrManual} a mai fost încărcată`)
        setSaving(null)
        return
      }
    } else if (f.apartament_id && f.perioada) {
      // Facturi fara numar propriu fiabil (ex. Urbica - "situatie individuala", fara numar unic al
      // documentului, doar numere de la furnizorii din spate, comune tuturor apartamentelor din bloc)
      // - verifica duplicat dupa apartament + perioada, ca sa nu ramana fara nicio protectie
      const { data: existing } = await supabase.from('cheltuieli')
        .select('id').eq('apartament_id', f.apartament_id).ilike('nota', `%${f.perioada}%`).limit(1)
      if (existing && existing.length > 0) {
        show('error', `⚠ O factură pentru perioada "${f.perioada}" a mai fost încărcată la acest apartament`)
        setSaving(null)
        return
      }
    }

    const now = new Date()
    const pad = (n:number) => String(n).padStart(2,'0')
    // Pastreaza MEREU data scadentei din factura
    const dataScadenta = f.data_scadenta || `${now.getFullYear()}-${pad(now.getMonth()+1)}-25`
    // Mapeaza categoria facturii la UTIL_KEYS reale din cheltuieli
    // UTIL_KEYS: chirie, asociatie, eon_curent, eon_gaz, internet, salubris
    const categorieToColKey: Record<string,string> = {
      // E.ON
      'E.ON Gaz': 'eon_gaz', 'eon_gaz': 'eon_gaz',
      'E.ON Curent': 'eon_curent', 'E.ON DUO': 'eon_curent', 'eon_curent': 'eon_curent',
      // Asociatie / intretinere - Urbica, Ebloc, Newton Park etc → sectiunea asociatie
      'Urbica': 'asociatie', 'urbica': 'asociatie',
      'Asociatie': 'asociatie', 'asociatie': 'asociatie',
      'TermoService': 'asociatie', 'termoservice': 'asociatie',
      // Salubris
      'Salubris': 'salubris', 'salubris': 'salubris',
      // Internet
      'Internet': 'internet', 'internet': 'internet',
      // Chiria facturata de proprietar (ex. VMD Investment)
      'Chirie': 'chirie', 'chirie': 'chirie',
      // Royal → asociatie
      'Royal': 'asociatie', 'royal': 'asociatie',
    }
    const colKey = categorieToColKey[f.categorieLabel || ''] || categorieToColKey[f.categorie || ''] || 'alte'
    const { data, error } = await supabase.from('cheltuieli').insert({
      apartament_id: f.apartament_id || null,
      categorie: colKey,
      descriere: `${f.categorieLabel} — ${f.furnizor}`,
      valoare: f.suma_totala,
      data: dataScadenta,
      status: 'nevalidat',
      suportat_de: 'administrator',
      tva: 0,
      nota: `Factură ${validNr(f.nr_factura) || f.filename} | ${f.perioada || ''}`.trim(),
      fisier_url: f.file_url || null,
    }).select().single()

    if (error) { show('error', error.message) }
    else {
      setFacturi(list => list.map(x => x.id === f.id ? { ...x, status: 'salvat' as const, cheltuiala_id: data.id } : x))
      show('success', `${f.categorieLabel} ${f.suma_totala} RON salvat în cheltuieli`)
      loadSaved()
    }
    setSaving(null)
  }

  // corectare manuala a sumei de plata (cerut direct: „buton al prețului ce trebuie plătit, în caz că sistemul nu ia
  // prețul corect”); daca factura e deja salvata in cheltuieli, se actualizeaza si acolo
  const [editSuma, setEditSuma] = useState<{ id: string; val: string } | null>(null)
  async function salveazaSuma(f: Factura) {
    if (!editSuma) return
    const v = Math.round(parseFloat(editSuma.val.replace(/\s/g, '').replace(',', '.')) * 100) / 100
    if (!isFinite(v) || v < 0) { show('error', 'Sumă invalidă'); return }
    const ai = (f as any)._sumaAI ?? f.suma_totala
    if (f.status === 'salvat' && f.cheltuiala_id) {
      const { error } = await supabase.from('cheltuieli').update({ valoare: v }).eq('id', f.cheltuiala_id)
      if (error) { show('error', error.message); return }
      loadSaved()
    }
    setFacturi(list => list.map(x => x.id === f.id ? { ...x, suma_totala: v, _sumaAI: ai } as any : x))
    setEditSuma(null)
    show('success', `Sumă de plată corectată: ${v.toLocaleString('ro-RO', { minimumFractionDigits: 2 })} RON${f.status === 'salvat' ? ' (actualizată și în cheltuieli)' : ''}`)
  }

  function removeFactura(id: string) {
    setFacturi(f => f.filter(x => x.id !== id))
  }

  const glassCard: React.CSSProperties = {
    background: 'rgba(20,38,65,0.6)',
    border: '1px solid rgba(100,160,255,0.15)',
    borderRadius: 14,
    backdropFilter: 'blur(12px)',
  }

  if(loadError)return(<><PageHeader title="Facturi & Documente"/><ConnectionError onRetry={()=>loadSaved()}/></>)

  return (
    <>
      <PageHeader title="Facturi & Documente" subtitle="Încarcă și extrage automat datele din facturi"/>
      {vezi && (
        <div data-vezi-factura onClick={() => setVezi(null)} style={{ position:'fixed', inset:0, zIndex:70, background:'rgba(3,7,15,0.7)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
          <div onClick={e => e.stopPropagation()} style={{ width:'min(900px,100%)', height:'min(92dvh,1000px)', display:'flex', flexDirection:'column', background:'#0E1B30', border:'1px solid rgba(148,190,255,0.25)', borderRadius:18, overflow:'hidden', boxShadow:'0 30px 80px rgba(0,0,0,0.55)' }}>
            <div style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 16px', borderBottom:'1px solid rgba(148,190,255,0.12)', flexWrap:'wrap' }}>
              <div style={{ flex:1, minWidth:200 }}>
                <div style={{ fontWeight:800, fontSize:15, color:'#E8F4FF' }}>{vezi.titlu}</div>
                {vezi.sub && <div style={{ fontSize:12, color:'rgba(159,215,255,0.6)', marginTop:2 }}>{vezi.sub}</div>}
              </div>
              <a href={vezi.url} target="_blank" rel="noreferrer" style={{ padding:'7px 12px', borderRadius:9, border:'1px solid rgba(77,163,255,0.35)', color:'#7BC8FF', fontSize:12, fontWeight:700, textDecoration:'none' }}>Deschide în tab nou</a>
              <button onClick={() => setVezi(null)} aria-label="Închide" style={{ width:32, height:32, borderRadius:9, border:'1px solid rgba(159,215,255,0.2)', background:'transparent', color:'rgba(214,228,244,0.8)', fontSize:16, cursor:'pointer' }}>×</button>
            </div>
            <div style={{ flex:1, minHeight:0, background:'#1a2230' }}>
              {vezi.pdf ? <iframe src={vezi.url} title="Factura" style={{ width:'100%', height:'100%', border:'none', background:'#fff' }} />
                // eslint-disable-next-line @next/next/no-img-element
                : <div style={{ width:'100%', height:'100%', overflow:'auto', display:'grid', placeItems:'center' }}><img src={vezi.url} alt="Factura" style={{ maxWidth:'100%' }} /></div>}
            </div>
          </div>
        </div>
      )}

      <div style={{ flex:1, overflowY:'auto', padding:'0 24px 40px' }}>

        {/* ── Drop zone ── */}
        <div
          ref={dropRef}
          onDragOver={e=>{e.preventDefault();setDragging(true)}}
          onDragLeave={()=>setDragging(false)}
          onDrop={onDrop}
          onClick={()=>fileRef.current?.click()}
          style={{
            ...glassCard,
            marginBottom: 24,
            padding: '40px 24px',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
            cursor: 'pointer', transition: 'all .2s',
            border: `2px dashed ${dragging ? 'rgba(77,163,255,0.6)' : 'rgba(100,160,255,0.2)'}`,
            background: dragging ? 'rgba(77,163,255,0.08)' : 'rgba(20,38,65,0.4)',
          }}
        >
          <div style={{ width:52, height:52, borderRadius:14, background:'rgba(77,163,255,0.12)', border:'1px solid rgba(77,163,255,0.25)', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <Upload size={24} color="var(--accent-blue)"/>
          </div>
          <div style={{ textAlign:'center' }}>
            <div style={{ fontSize:15, fontWeight:500, color:'var(--text)', marginBottom:4 }}>Trage facturile aici sau click pentru a selecta</div>
            <div style={{ fontSize:12, color:'rgba(159,215,255,0.45)' }}>PDF, JPG, PNG — E.ON, Urbica, TermoService, Salubris, Orange, Vodafone, Royal și altele</div>
          </div>
          <input ref={fileRef} type="file" accept=".pdf,image/*" multiple onChange={e=>handleFiles(e.target.files)} style={{display:'none'}}/>
        </div>

        {/* ── Facturi procesate ── */}
        {facturi.length > 0 && (
          <div style={{ marginBottom:28 }}>
            <div style={{ fontSize:11, fontWeight:500, color:'rgba(159,215,255,0.45)', textTransform:'uppercase', letterSpacing:'.08em', marginBottom:12 }}>
              Facturi procesate — {facturi.length}
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
              {facturi.map(f => {
                const color = FURNIZOR_COLORS[f.categorieLabel] || '#94A3B8'
                const isSaving = saving === f.id
                return (
                  <div key={f.id} style={{ ...glassCard, overflow:'hidden', borderLeft:`3px solid ${f.status==='salvat'?'#4ADE80':f.status==='eroare'?'#F87171':color}` }}>
                    <div style={{ display:'flex', alignItems:'center', gap:14, padding:'14px 18px' }}>
                      {/* icon */}
                      <div style={{ width:40, height:40, borderRadius:10, background:`${color}18`, border:`1px solid ${color}33`, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                        {f.processing
                          ? <Loader size={18} color={color} style={{ animation:'spin 1s linear infinite' }}/>
                          : f.status==='eroare'
                          ? <AlertCircle size={18} color="#F87171"/>
                          : <FileText size={18} color={color}/>
                        }
                      </div>

                      {/* info */}
                      <div style={{ flex:1, minWidth:0 }}>
                        {f.processing ? (
                          <div style={{ fontSize:13, color:'rgba(159,215,255,0.5)' }}>Se procesează {f.filename}...</div>
                        ) : (
                          <>
                            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:3, flexWrap:'wrap' }}>
                              <select
                                value={f.categorieLabel||''}
                                onChange={e => setFacturi(list => list.map(x => x.id===f.id ? {...x, categorieLabel: e.target.value} : x))}
                                style={{ fontSize:11, fontWeight:600, color, background:`${color}18`, padding:'2px 8px', borderRadius:5, textTransform:'uppercase' as const, letterSpacing:'.04em', border:`1px solid ${color}40`, outline:'none', cursor:'pointer' }}
                              >
                                {['E.ON Energie','E.ON Gaz','E.ON DUO','Urbica','TermoService','Salubris','Internet','Asociatie','Royal','Alta'].map(c=>(
                                  <option key={c} value={c} style={{ background:'#0E1B2B', color:'#E8F4FF', textTransform:'none' }}>{c}</option>
                                ))}
                              </select>
                              <span style={{ fontSize:14, fontWeight:600, color:'var(--text)' }}>{f.furnizor}</span>
                              {validNr(f.nr_factura) && <span style={{ fontSize:11, color:'rgba(159,215,255,0.35)' }}>#{validNr(f.nr_factura)}</span>}
                            </div>
                            {!f.processing && (() => { const d = dublaDe(f); if (!d) return null; const ap = apts.find((x:any)=>x.id===d.apartament_id)
                              return <div style={{ fontSize:12, fontWeight:700, color:'#F87171', marginBottom:4, padding:'5px 10px', borderRadius:8, background:'rgba(248,113,113,0.1)', border:'1px solid rgba(248,113,113,0.35)', width:'fit-content' }}>
                                ⚠ Posibilă dublură — există deja în arhivă: {d.descriere} · {Number(d.valoare).toLocaleString('ro-RO')} RON · {ap?.nota || ap?.nume || 'fără apartament'} · {d.data}{f.status==='salvat' ? ' — șterge una dintre ele' : ' — verifică înainte să salvezi'}
                              </div> })()}
                            {f._aptConflict && (
                              <div style={{ fontSize:12, color:'#F87171', marginBottom:4 }}>⚠ {f._aptConflict}</div>
                            )}
                            {f.status==='eroare' && f.errorMsg && (
                              <div style={{ fontSize:12, color:'#F87171', marginBottom:4 }}>{f.errorMsg}</div>
                            )}
                            <div style={{ display:'flex', alignItems:'center', gap:14, flexWrap:'wrap' }}>
                              {editSuma?.id === f.id ? (
                                <span style={{ display:'inline-flex', alignItems:'center', gap:5 }}>
                                  <input data-suma-input autoFocus inputMode="decimal" value={editSuma!.val} onChange={e => setEditSuma({ id: f.id!, val: e.target.value })}
                                    onKeyDown={e => { if (e.key === 'Enter') salveazaSuma(f); if (e.key === 'Escape') setEditSuma(null) }}
                                    style={{ width:110, fontSize:16, fontWeight:700, padding:'3px 8px', borderRadius:7, border:`1px solid ${color}80`, background:'rgba(0,0,0,0.25)', color:'var(--text)', outline:'none' }} />
                                  <span style={{ fontSize:11, color:'rgba(159,215,255,0.5)' }}>RON</span>
                                  <button data-suma-ok onClick={() => salveazaSuma(f)} title="Salvează suma" style={{ padding:'3px 8px', borderRadius:6, border:'1px solid rgba(74,222,128,0.4)', background:'rgba(74,222,128,0.12)', color:'#4ADE80', cursor:'pointer', fontSize:12, fontWeight:700 }}>✓</button>
                                  <button onClick={() => setEditSuma(null)} title="Renunță" style={{ padding:'3px 8px', borderRadius:6, border:'1px solid rgba(159,215,255,0.2)', background:'transparent', color:'rgba(159,215,255,0.6)', cursor:'pointer', fontSize:12 }}>×</button>
                                </span>
                              ) : (
                                <span style={{ display:'inline-flex', alignItems:'center', gap:6 }}>
                                  <span style={{ fontSize:18, fontWeight:700, color: f.status==='salvat'?'#4ADE80': color, letterSpacing:'-.5px' }}>
                                    {f.suma_totala?.toLocaleString('ro-RO',{minimumFractionDigits:2})} <span style={{ fontSize:11, fontWeight:400 }}>RON</span>
                                  </span>
                                  <button data-suma-edit onClick={() => setEditSuma({ id: f.id!, val: String(f.suma_totala ?? '') })} title="Corectează suma de plată, dacă sistemul n-a citit-o corect"
                                    style={{ fontSize:10, padding:'2px 8px', borderRadius:5, border:'1px solid rgba(252,211,77,0.35)', background:'rgba(252,211,77,0.08)', color:'#FCD34D', cursor:'pointer', fontWeight:600 }}>✎ Sumă de plată</button>
                                  {(f as any)._sumaAI != null && (f as any)._sumaAI !== f.suma_totala && <span style={{ fontSize:10, color:'rgba(159,215,255,0.4)' }}>corectat manual (citit: {Number((f as any)._sumaAI).toLocaleString('ro-RO',{minimumFractionDigits:2})})</span>}
                                </span>
                              )}
                              {f._nrApartament && (
                                <span style={{ fontSize:10, padding:'2px 8px', borderRadius:5, fontWeight:700, background:f._aptConflict?'rgba(248,113,113,0.12)':'rgba(252,211,77,0.1)', border:`1px solid ${f._aptConflict?'rgba(248,113,113,0.35)':'rgba(252,211,77,0.3)'}`, color:f._aptConflict?'#F87171':'#FCD34D' }}>
                                  ap. {f._nrApartament}
                                </span>
                              )}
                              {f.apartament_id && (() => {
                                const apt = apts.find((a:any) => a.id === f.apartament_id)
                                const label = apt ? (apt.nota ? `[${apt.nota}] ${apt.nume}` : apt.nume) : null
                                if (!label) return null
                                return (
                                  <span style={{ fontSize:10, padding:'2px 8px', borderRadius:5, background:(f as any)._autoMatched?'rgba(74,222,128,0.12)':'rgba(77,163,255,0.12)', border:`1px solid ${(f as any)._autoMatched?'rgba(74,222,128,0.3)':'rgba(77,163,255,0.3)'}`, color:(f as any)._autoMatched?'#4ADE80':'#7BC8FF', fontWeight:600 }}>
                                    {(f as any)._autoMatched ? '✓ ' : '📍 '}{label}
                                  </span>
                                )
                              })()}
                            {f.file_url && (
                                <button data-deschide onClick={() => setVezi({ url: f.file_url!, titlu: `${f.categorieLabel || 'Factură'} — ${f.furnizor || ''}`, sub: [f.suma_totala != null ? `${f.suma_totala.toLocaleString('ro-RO',{minimumFractionDigits:2})} RON` : '', validNr(f.nr_factura) ? '#' + validNr(f.nr_factura) : '', f.perioada || '', f.data_scadenta ? 'scad. ' + f.data_scadenta : ''].filter(Boolean).join(' · '), pdf: estePdf(f.file_url!, f.mimeType) })}
                                  style={{ fontSize:10, padding:'2px 8px', borderRadius:5, background:'rgba(77,163,255,0.08)', border:'1px solid rgba(77,163,255,0.25)', color:'#7BC8FF', cursor:'pointer', display:'inline-flex', alignItems:'center', gap:3 }}>
                                  📄 Deschide
                                </button>
                              )}
                            {f.data_emitere && <span style={{ fontSize:11, color:'rgba(159,215,255,0.35)' }}>emis: {f.data_emitere}</span>}
                            {f.data_scadenta && <span style={{ fontSize:11, color:'rgba(159,215,255,0.45)' }}>scad. {f.data_scadenta}</span>}
                              {f.perioada && <span style={{ fontSize:11, color:'rgba(159,215,255,0.35)' }}>{f.perioada}</span>}
                            </div>
                          </>
                        )}
                      </div>

                      {/* apartament selector - vizibil si la eroare pentru corectare */}
                      {!f.processing && f.status !== 'salvat' && (
                        <div style={{ flexShrink:0 }}>
                          <AptPicker apts={apts as any} value={f.apartament_id} eroare={f.status==='eroare'} style={{ minWidth:190 }}
                            onChange={id => setFacturi(list => list.map(x => x.id===f.id ? {...x, apartament_id: id} : x))} />
                        </div>
                      )}

                      {/* actiuni */}
                      {!f.processing && (
                        <div style={{ display:'flex', gap:6, flexShrink:0 }}>
                          {f.status !== 'salvat' && f.status !== 'eroare' && (
                            <button
                              onClick={() => saveToSupabase(f)}
                              disabled={!!isSaving || !f.apartament_id}
                              title={!f.apartament_id ? 'Selectează apartamentul mai întâi' : ''}
                              style={{
                                display:'flex', alignItems:'center', gap:5, padding:'7px 16px',
                                borderRadius:8, border:`1px solid ${f.apartament_id ? 'rgba(74,222,128,0.4)' : 'rgba(159,215,255,0.15)'}`,
                                background: f.apartament_id ? 'rgba(74,222,128,0.12)' : 'rgba(159,215,255,0.04)',
                                color: f.apartament_id ? '#4ADE80' : 'rgba(159,215,255,0.3)',
                                cursor: f.apartament_id ? 'pointer' : 'not-allowed',
                                fontSize:12, fontWeight: f.apartament_id ? 600 : 400,
                                opacity: isSaving ? 0.5 : 1, transition:'all .15s',
                              }}
                            >
                              {isSaving ? <Loader size={12} style={{ animation:'spin 1s linear infinite' }}/> : null}
                              {isSaving ? 'Se salvează...' : f.apartament_id ? (() => {
                                const apt = apts.find((a:any) => a.id === f.apartament_id)
                                const aptLabel = apt?.nota || apt?.nume || '?'
                                const catMap: Record<string,string> = {
                                  'E.ON Gaz':'Gaz','E.ON Curent':'Curent','Urbica':'Asociație',
                                  'TermoService':'Asociație','Salubris':'Salubris','Internet':'Internet',
                                  'Asociatie':'Asociație','Royal':'Asociație',
                                }
                                const catLabel = catMap[f.categorieLabel] || f.categorieLabel || 'Cheltuieli'
                                return `✓ → ${aptLabel} / ${catLabel}`
                              })() : 'Selectează apartament'}
                            </button>
                          )}
                          {f.status === 'eroare' && (
                            <button
                              onClick={() => saveForcedToSupabase(f)}
                              disabled={!!isSaving || !f.apartament_id}
                              title={!f.apartament_id ? 'Selectează mai întâi apartamentul' : 'Salvează ignorând eroarea de duplicat'}
                              style={{
                                display:'flex', alignItems:'center', gap:5, padding:'7px 14px',
                                borderRadius:8, border:'1px solid rgba(252,211,77,0.4)',
                                background: f.apartament_id ? 'rgba(252,211,77,0.12)' : 'rgba(159,215,255,0.04)',
                                color: f.apartament_id ? '#FCD34D' : 'rgba(159,215,255,0.3)',
                                cursor: f.apartament_id ? 'pointer' : 'not-allowed',
                                fontSize:12, fontWeight:600, opacity: isSaving ? 0.5 : 1,
                              }}
                            >
                              {isSaving ? <Loader size={12} style={{ animation:'spin 1s linear infinite' }}/> : '✏️'}
                              {isSaving ? 'Se salvează...' : 'Salvează manual'}
                            </button>
                          )}
                          {f.status === 'salvat' && (
                            <div style={{ display:'flex', alignItems:'center', gap:5, padding:'7px 12px', borderRadius:8, background:'rgba(74,222,128,0.12)', border:'1px solid rgba(74,222,128,0.25)', color:'#4ADE80', fontSize:12, fontWeight:600 }}>
                              <Check size={12}/>Salvat
                            </div>
                          )}
                          <button onClick={() => removeFactura(f.id!)}
                            style={{ padding:'7px 9px', borderRadius:8, border:'1px solid rgba(248,113,113,0.2)', background:'rgba(248,113,113,0.06)', color:'rgba(248,113,113,0.6)', cursor:'pointer', display:'flex', alignItems:'center' }}>
                            <Trash2 size={13}/>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* detalii expandate */}
                    {!f.processing && f.detalii && (
                      <div style={{ padding:'8px 18px 12px', borderTop:'1px solid rgba(100,160,255,0.08)', fontSize:11, color:'rgba(159,215,255,0.35)' }}>
                        {f.detalii}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ── Arhivă facturi — grupate pe apartament ── */}
        {loadingArchiva && (
          <div style={{...glassCard,padding:'24px',textAlign:'center',color:'rgba(159,215,255,0.4)',fontSize:13}}>Se încarcă arhiva de facturi...</div>
        )}
        {!loadingArchiva && savedFacturi.length===0 && (
          <div style={{...glassCard,padding:'24px',textAlign:'center',color:'rgba(159,215,255,0.4)',fontSize:13}}>Nicio factură salvată încă</div>
        )}
        {savedFacturi.length > 0 && (()=>{
          // Grupeaza pe apartament_id
          const filteredFacturi = searchArchiva
            ? savedFacturi.filter(f =>
                (f.descriere||'').toLowerCase().includes(searchArchiva.toLowerCase()) ||
                (f.nota||'').toLowerCase().includes(searchArchiva.toLowerCase()) ||
                (f.categorie||'').toLowerCase().includes(searchArchiva.toLowerCase()) ||
                String(f.valoare||'').includes(searchArchiva)
              )
            : savedFacturi
          const grouped: Record<string, any[]> = {}
          for (const f of filteredFacturi) {
            const key = f.apartament_id || '__fara__'
            if (!grouped[key]) grouped[key] = []
            grouped[key].push(f)
          }
          // Grupele urmeaza ordinea apartamentelor (setata manual in Apartamente > drag&drop),
          // iar facturile fara apartament asociat raman mereu la final
          const aptOrderIndex: Record<string, number> = {}
          apts.forEach((a:any, idx:number) => { aptOrderIndex[a.id] = idx })
          void aptOrderIndex
          // sectiuni pe firme, ca in Apartamente (cerut direct): Privat, ABXHOMES, AB Homes Invest, fara firma; alfabetic
          const ORD_FIRME = ['Privat', 'ABXHOMES', 'AB HOMES INVEST SRL']
          const rangFirma = (id: string) => { if (id === '__fara__') return 99; const f = firme[id] || ''; const i = ORD_FIRME.indexOf(f); return i >= 0 ? i : f ? 50 : 90 }
          const numeApt = (id: string) => { const a = apts.find((x:any) => x.id === id); return String(a?.nume || '').trim() }
          const groupedEntries = Object.entries(grouped).sort(([aId], [bId]) => (rangFirma(aId) - rangFirma(bId)) || (firme[aId]||'').localeCompare(firme[bId]||'') || numeApt(aId).localeCompare(numeApt(bId), 'ro'))
          const titluSectiune = (id: string) => id === '__fara__' ? 'Fără apartament' : firme[id] === 'Privat' ? 'Privat' : firme[id] === 'ABXHOMES' ? 'AB Homes · ABXHOMES' : firme[id] === 'AB HOMES INVEST SRL' ? 'AB Homes Invest SRL' : firme[id] || 'Fără firmă setată'
          const culoareSectiune = (id: string) => firme[id] === 'Privat' ? '#C4B5FD' : firme[id] === 'ABXHOMES' ? '#7BC8FF' : firme[id] === 'AB HOMES INVEST SRL' ? '#3DDC97' : '#55688A'
          const sortableGroupIds = groupedEntries.filter(([id])=>id!=='__fara__').map(([id])=>id)
          function moveGroup(aptId: string, dir: -1|1){
            const oldIndex = sortableGroupIds.indexOf(aptId)
            const newIndex = oldIndex + dir
            if(oldIndex===-1 || newIndex<0 || newIndex>=sortableGroupIds.length) return
            const newFull = reorderAptsSubset(apts, sortableGroupIds, oldIndex, newIndex)
            setApts(newFull as any)
            persistAptOrdine(newFull).catch(()=>{})
          }
          function handleGroupDragEnd(event: DragEndEvent){
            const { active, over } = event
            if(!over || active.id===over.id) return
            const oldIndex = sortableGroupIds.indexOf(active.id as string)
            const newIndex = sortableGroupIds.indexOf(over.id as string)
            if(oldIndex===-1 || newIndex===-1) return
            const newFull = reorderAptsSubset(apts, sortableGroupIds, oldIndex, newIndex)
            setApts(newFull as any)
            persistAptOrdine(newFull).catch(()=>{})
          }
          return (
            <div>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12, gap:10, flexWrap:'wrap' as const }}>
                <div style={{ fontSize:11, fontWeight:500, color:'rgba(159,215,255,0.45)', textTransform:'uppercase', letterSpacing:'.08em' }}>
                  Arhivă facturi — {savedFacturi.length} total
                  {Object.keys(dubluriArhiva).length > 0 && <span style={{ marginLeft:10, textTransform:'none', letterSpacing:0, fontWeight:700, color:'#F87171' }}>⚠ {Object.keys(dubluriArhiva).length} facturi par dublate — marcate mai jos</span>}
                </div>
                <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                  {(() => { const ids = groupedEntries.map(([id]) => id); const toate = ids.every(id => arhDeschise.includes(id)); return (
                    <button onClick={()=>{ const n = toate ? arhDeschise.filter(x=>!ids.includes(x)) : [...new Set([...arhDeschise, ...ids])]; setArhDeschise(n); try{ localStorage.setItem('arhiva_deschise', JSON.stringify(n)) }catch{} }}
                      style={{ padding:'6px 12px', borderRadius:8, border:'1px solid rgba(148,190,255,0.2)', background:'transparent', color:'#B9C7DA', fontSize:12, fontWeight:700, cursor:'pointer', whiteSpace:'nowrap' }}>{toate ? '▸ Strânge toate' : '▾ Deschide toate'}</button>
                  ) })()}
                  <input
                    value={searchArchiva}
                    onChange={e=>setSearchArchiva(e.target.value)}
                    placeholder="🔍 Caută factură..."
                    style={{ background:'rgba(20,38,65,0.8)', border:'1px solid rgba(100,160,255,0.2)', borderRadius:8, color:'rgba(214,228,244,0.8)', fontSize:12, padding:'6px 12px', outline:'none', width:180 }}
                  />
                  <button onClick={sincronizeazaToate} disabled={syncingAll}
                    style={{ padding:'6px 14px', borderRadius:8, border:'1px solid rgba(77,163,255,0.4)', background:'rgba(77,163,255,0.12)', color:'#7BC8FF', fontSize:12, fontWeight:600, cursor:'pointer', opacity:syncingAll?0.6:1 }}>
                    {syncingAll ? '⏳ Sincronizare...' : '⟳ Sincronizează în Cheltuieli'}
                  </button>
                </div>
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                <DndContext sensors={dndSensorsArh} collisionDetection={closestCenter} onDragEnd={handleGroupDragEnd}>
                <SortableContext items={sortableGroupIds} strategy={rectSortingStrategy}>
                {groupedEntries.map(([aptId, items], gi) => {
                  const sectiuneNoua = gi === 0 || titluSectiune(groupedEntries[gi-1][0]) !== titluSectiune(aptId)
                  const nrSectiune = groupedEntries.filter(([id]) => titluSectiune(id) === titluSectiune(aptId)).length
                  const apt = apts.find(a => a.id === aptId)
                  const aptLabel = apt ? (apt.nota ? `[${apt.nota}] ${apt.nume}` : apt.nume) : 'Fără apartament'
                  const total = items.reduce((s,i) => s + Number(i.valoare), 0)
                  const isFara = aptId === '__fara__'
                  const deschis = !!searchArchiva.trim() || arhDeschise.includes(aptId)
                  const groupIdx = sortableGroupIds.indexOf(aptId)
                  return (
                    <div key={aptId} style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    {sectiuneNoua && (
                      <div style={{ display:'flex', alignItems:'center', gap:12, margin:gi===0?'0 0 2px':'14px 0 2px', fontSize:11, fontWeight:700, letterSpacing:'.14em', textTransform:'uppercase', color:culoareSectiune(aptId) }}>
                        {titluSectiune(aptId)} · {nrSectiune}<span style={{ flex:1, height:1, background:'rgba(148,190,255,0.09)' }}/>
                      </div>
                    )}
                    <SortableAptGroup id={aptId} disabled={true}>
                    {dragHandle=>(
                    <div style={{ overflow:'hidden', borderRadius:16, background:'linear-gradient(180deg,#101C2F,#0B1422)', border:'1px solid rgba(148,190,255,0.09)' }}>
                      {/* Header apartament */}
                      <div onClick={()=>comutaArh(aptId)} title={deschis?'Strânge':'Arată facturile'} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'14px 18px', background:'rgba(255,255,255,0.02)', borderBottom: deschis ? '1px solid rgba(148,190,255,0.09)' : 'none', cursor:'pointer', userSelect:'none' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          {dragHandle && (
                            <button ref={dragHandle.setActivatorNodeRef} {...dragHandle.attributes} {...dragHandle.listeners} title="Trage pentru a reordona"
                              style={{ flexShrink:0, display:'flex', alignItems:'center', background:'none', border:'none', padding:0, cursor:'grab', color:'rgba(159,215,255,0.3)', touchAction:'none' }}>
                              <GripVertical size={14}/>
                            </button>
                          )}
                          {false && !isFara && (
                            <div style={{ display:'flex', flexDirection:'column' as const, gap:1 }}>
                              <button onClick={()=>moveGroup(aptId,-1)} disabled={groupIdx<=0} title="Mută mai sus"
                                style={{ width:16, height:14, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'none', padding:0, cursor:groupIdx<=0?'default':'pointer', color: groupIdx<=0?'rgba(159,215,255,0.12)':'rgba(159,215,255,0.4)' }}>
                                <ChevronUp size={12}/>
                              </button>
                              <button onClick={()=>moveGroup(aptId,1)} disabled={groupIdx>=sortableGroupIds.length-1} title="Mută mai jos"
                                style={{ width:16, height:14, display:'flex', alignItems:'center', justifyContent:'center', background:'none', border:'none', padding:0, cursor:groupIdx>=sortableGroupIds.length-1?'default':'pointer', color: groupIdx>=sortableGroupIds.length-1?'rgba(159,215,255,0.12)':'rgba(159,215,255,0.4)' }}>
                                <ChevronDown size={12}/>
                              </button>
                            </div>
                          )}
                          {apt?.nota && <span style={{ fontFamily:'ui-monospace,Menlo,monospace', fontWeight:700, fontSize:13, color:'#4DA3FF', letterSpacing:'.06em' }}>{apt.nota}</span>}
                          <span style={{ fontSize:15, fontWeight:700, color:'#E6EEF9' }}>{apt ? String(apt.nume).trim() : aptLabel}</span>
                          <span style={{ fontSize:12, color:'#55688A' }}>{items.length} facturi</span>
                        </div>
                        <span style={{ display:'flex', alignItems:'center', gap:12 }}>
                          {(() => { const nep = items.filter((x:any)=>x.status!=='validat'&&x.status!=='platit').length; return nep ? <span style={{ fontSize:11.5, fontWeight:700, color:'#FCD34D' }}>{nep} neachitate</span> : null })()}
                          {items.some((x:any)=>dubluriArhiva[x.id]) && <span style={{ fontSize:11.5, fontWeight:800, color:'#F87171' }}>⚠ dublură</span>}
                          <span style={{ fontSize:13, fontWeight:600, color:'#FCD34D', fontFamily:'monospace' }}>{total.toLocaleString('ro-RO')} RON</span>
                          <span style={{ color:'#8EA3BF', fontSize:12, transform: deschis ? 'rotate(90deg)' : 'none', transition:'transform .15s' }}>▸</span>
                        </span>
                      </div>
                      {/* Randuri facturi */}
                      {deschis && items.map((f,i) => (
                        <div key={f.id} style={{ display:'grid', gridTemplateColumns:'1fr 100px 110px 90px auto', padding:'10px 16px', borderBottom: i<items.length-1?'1px solid rgba(100,160,255,0.05)':'none', alignItems:'center', gap:10 }}>
                          <div>
                            <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' as const }}>
                              <div style={{ fontSize:13, fontWeight:500, color:'var(--text)' }}>{f.descriere}</div>
                              {dubluriArhiva[f.id] && (
                                <span title={'Pare aceeași factură cu: ' + dubluriArhiva[f.id].map((d:any)=>`${d.descriere} · ${Number(d.valoare).toLocaleString('ro-RO')} RON · ${d.data}`).join('; ')}
                                  style={{ fontSize:9.5, fontWeight:800, padding:'1px 7px', borderRadius:4, background:'rgba(248,113,113,0.14)', color:'#F87171', border:'1px solid rgba(248,113,113,0.4)' }}>⚠ DUBLURĂ{dubluriArhiva[f.id].some((d:any)=>d.apartament_id!==f.apartament_id) ? ' (alt apartament)' : ''}</span>
                              )}
                              {CATEGORIE_ARHIVA[f.categorie] && (
                                <span style={{ fontSize:9, fontWeight:600, padding:'1px 6px', borderRadius:4, background:`${CATEGORIE_ARHIVA[f.categorie].color}18`, color:CATEGORIE_ARHIVA[f.categorie].color, border:`1px solid ${CATEGORIE_ARHIVA[f.categorie].color}40`, textTransform:'uppercase' as const, letterSpacing:'.03em' }}>
                                  {CATEGORIE_ARHIVA[f.categorie].label}
                                </span>
                              )}
                            </div>
                            {f.nota && <div style={{ fontSize:10, color:'rgba(159,215,255,0.3)', marginTop:1 }}>{f.nota}</div>}
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                            <div style={{ fontSize:11, color:'rgba(159,215,255,0.5)', fontFamily:'monospace' }} title="Data plății / scadența din Cheltuieli">{f.data}</div>
                            {f.created_at && <div style={{ fontSize:10.5, color:'#7BC8FF', whiteSpace:'nowrap' }} title={'Adăugată în aplicație: ' + new Date(f.created_at).toLocaleString('ro-RO')}>＋ adăugat {new Date(f.created_at).toLocaleDateString('ro-RO', { day:'numeric', month:'short' })}</div>}
                          </div>
                          <div style={{ fontSize:13, fontWeight:600, color:'#E8F4FF', fontFamily:'monospace' }}>{Number(f.valoare).toLocaleString('ro-RO')} RON</div>
                          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:2 }}>
                            <span style={{ fontSize:11, padding:'2px 8px', borderRadius:5, background: f.status==='validat'?'rgba(74,222,128,0.12)':'rgba(252,211,77,0.1)', color: f.status==='validat'?'#4ADE80':'#FCD34D', fontWeight:500, textAlign:'center' as const }}>
                              {f.status==='validat'?'Plătit':'Neachitat'}
                            </span>
                            {f.status==='validat' && f.data_plata && (
                              <span style={{ fontSize:9, color:'rgba(159,215,255,0.35)' }}>din {f.data_plata}</span>
                            )}
                          </div>
                          <div style={{ display:'flex', gap:5, alignItems:'center' }}>
                            {f.fisier_url && (<>
                              <button data-deschide-arhiva onClick={() => setVezi({ url: f.fisier_url, titlu: f.descriere || 'Factură', sub: [`${Number(f.valoare).toLocaleString('ro-RO',{minimumFractionDigits:2})} RON`, f.data || '', (f.nota || '').split('|')[0].trim()].filter(Boolean).join(' · '), pdf: estePdf(f.fisier_url) })}
                                title="Deschide factura"
                                style={{ width:28, height:28, borderRadius:6, border:'1px solid rgba(77,163,255,0.25)', background:'rgba(77,163,255,0.08)', color:'#7BC8FF', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', padding:0 }}>
                                📄
                              </button>
                              <a href={f.fisier_url} download
                                title="Descarcă factura"
                                style={{ width:28, height:28, borderRadius:6, border:'1px solid rgba(74,222,128,0.25)', background:'rgba(74,222,128,0.08)', color:'#4ADE80', display:'flex', alignItems:'center', justifyContent:'center', textDecoration:'none', fontSize:13 }}>
                                ⬇
                              </a>
                            </>)}
                            <button
                              onClick={() => { setEditArchiva(f); setEditArchivaForm({apartament_id:f.apartament_id||'',valoare:String(f.valoare),status:f.status,data:f.data||'',categorie:f.categorie||'alte'}) }}
                              title="Editează"
                              style={{ width:28, height:28, borderRadius:6, border:'1px solid rgba(252,211,77,0.25)', background:'rgba(252,211,77,0.08)', color:'#FCD34D', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', fontSize:13 }}>
                              ✏️
                            </button>
                            <button onClick={() => deleteFacturaSalvata(f.id)}
                              title="Șterge"
                              style={{ width:28, height:28, borderRadius:6, border:'1px solid rgba(248,113,113,0.2)', background:'rgba(248,113,113,0.06)', color:'rgba(248,113,113,0.6)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}>
                              <Trash2 size={12}/>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    )}
                    </SortableAptGroup>
                    </div>
                  )
                })}
                </SortableContext>
                </DndContext>
              </div>
            </div>
          )
        })()}

      </div>

      {/* Modal editare arhiva */}
      {editArchiva && (
        <div onClick={()=>setEditArchiva(null)} style={{ position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center' }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:380,background:'rgba(8,18,36,0.99)',border:'1px solid rgba(100,160,255,0.25)',borderRadius:14,padding:'22px' }}>
            <div style={{ display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:18 }}>
              <div>
                <div style={{ fontSize:14,fontWeight:700,color:'#FCD34D' }}>✏️ Editează factură</div>
                <div style={{ fontSize:11,color:'rgba(159,215,255,0.4)',marginTop:2 }}>{editArchiva.descriere}</div>
              </div>
              <button onClick={()=>setEditArchiva(null)} style={{ background:'none',border:'none',cursor:'pointer',color:'rgba(159,215,255,0.4)',fontSize:18 }}>✕</button>
            </div>
            {/* Apartament */}
            <div style={{ marginBottom:12 }}>
              <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Apartament</div>
              <AptPicker apts={apts as any} value={editArchivaForm.apartament_id} placeholder="— Fără apartament —" style={{ width:'100%' }}
                onChange={id=>setEditArchivaForm(f=>({...f,apartament_id:id||''}))} />
            </div>
            {/* Categorie */}
            <div style={{ marginBottom:12 }}>
              <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Categorie</div>
              <select value={editArchivaForm.categorie} onChange={e=>setEditArchivaForm(f=>({...f,categorie:e.target.value}))}
                style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}>
                {Object.entries(CATEGORIE_ARHIVA).map(([key,{label}])=>(
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>
            {/* Valoare + Data */}
            <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:10,marginBottom:12 }}>
              <div>
                <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Valoare (RON)</div>
                <input type="number" value={editArchivaForm.valoare} onChange={e=>setEditArchivaForm(f=>({...f,valoare:e.target.value}))} min={0}
                  style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
              </div>
              <div>
                <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Data scadență</div>
                <input type="date" value={editArchivaForm.data} onChange={e=>setEditArchivaForm(f=>({...f,data:e.target.value}))}
                  style={{ width:'100%',background:'rgba(20,38,65,0.8)',border:'1px solid rgba(100,160,255,0.2)',borderRadius:8,color:'rgba(214,228,244,0.9)',fontSize:13,padding:'8px 10px',outline:'none' }}/>
              </div>
            </div>
            {/* Status */}
            <div style={{ marginBottom:20 }}>
              <div style={{ fontSize:10,color:'rgba(159,215,255,0.45)',marginBottom:5,textTransform:'uppercase',letterSpacing:'.06em' }}>Status plată</div>
              <div style={{ display:'flex',gap:8 }}>
                {['nevalidat','validat'].map(s=>(
                  <button key={s} onClick={()=>setEditArchivaForm(f=>({...f,status:s}))}
                    style={{ flex:1,padding:'8px',borderRadius:8,border:`1px solid ${editArchivaForm.status===s?(s==='validat'?'rgba(74,222,128,0.5)':'rgba(252,211,77,0.5)'):'rgba(159,215,255,0.15)'}`,background:editArchivaForm.status===s?(s==='validat'?'rgba(74,222,128,0.12)':'rgba(252,211,77,0.1)'):'transparent',color:editArchivaForm.status===s?(s==='validat'?'#4ADE80':'#FCD34D'):'rgba(159,215,255,0.4)',fontSize:12,fontWeight:600,cursor:'pointer' }}>
                    {s==='validat'?'✓ Plătit':'⏳ Neachitat'}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display:'flex',gap:8 }}>
              <button onClick={saveEditArchiva} disabled={saving==='archiva-edit'}
                style={{ flex:1,padding:'10px',borderRadius:9,border:'none',background:'rgba(252,211,77,0.8)',color:'#0E1B2B',fontSize:13,fontWeight:700,cursor:'pointer' }}>
                {saving==='archiva-edit'?'Se salvează...':'💾 Salvează modificările'}
              </button>
              <button onClick={()=>setEditArchiva(null)}
                style={{ padding:'10px 16px',borderRadius:9,border:'1px solid rgba(159,215,255,0.15)',background:'transparent',color:'rgba(159,215,255,0.5)',fontSize:13,cursor:'pointer' }}>
                Anulează
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
      <Toast toast={toast}/>
    </>
  )
}

function SortableAptGroup({ id, disabled, children }: { id:string; disabled?:boolean; children:(dragHandle?: { attributes:any; listeners:any; setActivatorNodeRef:(el:HTMLElement|null)=>void })=>React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : 'auto',
  }
  return (
    <div ref={setNodeRef} style={style}>
      {children(disabled ? undefined : { attributes, listeners, setActivatorNodeRef })}
    </div>
  )
}

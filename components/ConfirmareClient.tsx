'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Copy, Check, Download, FileText, MessageCircle, Loader2, Upload } from 'lucide-react'
import { supabase, normalizeWaPhone } from '@/lib/supabase'
import { citesteGhid, incarcaMedia } from '@/lib/ghid'
import { oreRezervare } from '@/lib/oreRezervare'

// Confirmare de rezervare pentru client, ca imagine / PDF - design „Futuristic Luxury” reprodus dupa imaginea de
// referinta aprobata (cerut direct: „1:1 cu imaginea de referință”, 1098×1432): antet AB HOMES, bifa neon, „Vă
// mulțumim, <prenume>!”, cardul apartamentului cu poza reala, check-in / check-out, cardul oaspeti / nopti / plata
// (total, avans, rest de plata), cardul compact WhatsApp, subsol cu nr. rezervare + site, curbe luminoase decorative.
// Se deseneaza local pe canvas, la rezolutie dubla (2196×2864) - identic pe orice telefon / browser, fara servicii externe.
// Observatiile INTERNE ale rezervarii (CNP etc.) nu apar niciodata pe confirmare.

import { SITE, WHATSAPP, T, codRezervare, nr, fmtBani, ziLunaAn, noptiIntre, numeSalutImplicit, incarcaFonturi, deseneaza, type Limba, type DateConfirmare } from '@/lib/confirmareDesen'
import { faraNrApartament } from '@/lib/adresaPublica'
import { patchDinConfirmare, numeComplet } from '@/lib/confirmareSync'
import { combinataDin } from '@/lib/rezervareCombinata'

const ziLunaScurtC = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
// Update 396: rezervare combinată -> toate rezervările ei (același cod CB-ABH-N, neanulate), în ordinea datelor; altfel null
const SEL_PARTE = 'id,apartament_id,data_checkin,data_checkout,valoare_bruta,suma_incasata,status_plata,avans,avans_cerut,avans_termen,status_rezervare,observatii, apartament:apartamente(id,nume,nota,adresa)'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Parte = Record<string, any>
async function partiCombinate(r: Parte | null | undefined): Promise<Parte[] | null> {
  const c = combinataDin(r?.observatii); if (!c) return null
  const { data, error } = await supabase.from('rezervari').select(SEL_PARTE).ilike('observatii', `%${c.cod}%`).neq('status_rezervare', 'anulata').order('data_checkin')
  if (error) return null
  const l = ((data || []) as Parte[]).filter(x => combinataDin(x.observatii)?.cod === c.cod)
  return l.length > 1 ? l : null
}
// totalul / plătitul pe tot sejurul + rândurile pentru confirmare
function dinParti(parti: Parte[]) {
  const im = parti.map(p => implicite(p)), sum = (f: (x: ReturnType<typeof implicite>) => number) => Math.round(im.reduce((s, x) => s + f(x), 0) * 100) / 100
  return { total: sum(x => x.totalImplicit), achitat: sum(x => x.achitatImplicit), ci: parti[0].data_checkin as string, co: parti[parti.length - 1].data_checkout as string, aptId: (parti[0].apartament?.id || parti[0].apartament_id) as string,
    randuri: parti.map(p => ({ apt: String(p.apartament?.nume || '').trim(), adresa: faraNrApartament(p.apartament?.adresa), ci: p.data_checkin as string, co: p.data_checkout as string })) }
}

// PDF minim (o pagina, imaginea JPEG pe toata pagina, fara margini) - fara biblioteci
function pdfDinJpeg(jpeg: Uint8Array, wPx: number, hPx: number): Blob {
  const pw = 595.28, ph = +(pw * hPx / wPx).toFixed(2)
  const enc = new TextEncoder(); const parti: Uint8Array[] = []; const offs: number[] = []; let len = 0
  const add = (p: string | Uint8Array) => { const b = typeof p === 'string' ? enc.encode(p) : p; parti.push(b); len += b.length }
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const obj = (n: number, body: string) => { offs[n] = len; add(`${n} 0 obj\n${body}\nendobj\n`) }
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  offs[4] = len
  add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
  add(jpeg); add('\nendstream\nendobj\n')
  const cont = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`
  obj(5, `<< /Length ${cont.length} >>\nstream\n${cont}\nendstream`)
  const xref = len
  add(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(n => String(offs[n]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parti as BlobPart[], { type: 'application/pdf' })
}

function textConfirmare(d: DateConfirmare) {
  const L = T[d.limba], data = (iso: string) => { const z = new Date(iso + 'T12:00:00'); return `${String(z.getDate()).padStart(2, '0')} ${L.luni[z.getMonth()]} · ${L.zile[z.getDay()]}` }
  const total = d.total, achitat = Math.min(d.achitat, total || d.achitat)
  const deP = total > 0 && achitat >= total ? 0 : Math.max(0, Math.min(Number(d.avansDePlata) || 0, Math.max(0, total - achitat)))
  // rest de plata = ce ramane DUPA avansul de platit (Total = avans de platit + rest de plata)
  const rest = Math.max(0, Math.round((total - achitat - deP) * 100) / 100)
  const plata = total > 0 && achitat >= total ? `✓ ${L.integral.toLowerCase()}` : achitat > 0 ? `${L.avans.toLowerCase()}: ${fmtBani(achitat, d.moneda)} · ${L.rest.toLowerCase()}: ${fmtBani(rest, d.moneda)}` : `${L.rest.toLowerCase()}: ${fmtBani(rest, d.moneda)}`
  const termenLung = d.avansTermen ? (() => { const z = new Date(d.avansTermen + 'T12:00:00'); return `${z.getDate()} ${L.luni[z.getMonth()]}` })() : ''
  return [
    `✅ *${L.titlu}* — AB Homes Iași`, '',
    `${L.multumim}${d.prenume}!`,
    `🔖 ${L.nr.charAt(0) + L.nr.slice(1).toLowerCase()}: ${d.cod}`,
    ...((d.parti?.length || 0) > 1 ? d.parti!.map(p => `🏠 ${p.apt}${p.adresa ? ` — ${p.adresa}` : ''}: ${data(p.ci)} → ${data(p.co)} (${L.nopti(noptiIntre(p.ci, p.co))})`) : [`🏠 ${d.apt}${d.adresa ? ` — ${d.adresa}` : ''}`]),
    `📅 ${L.checkin}: ${data(d.ci)} · ${L.dela}${d.oraCi}`,
    `📅 ${L.checkout}: ${data(d.co)} · ${L.panala}${d.oraCo}`,
    `👥 ${L.oaspeti(d.oaspeti)} · ${L.nopti(d.ci === d.co ? 0 : noptiIntre(d.ci, d.co))}`,
    // fara pret -> fara randurile de plata (ca pe poza)
    ...(total > 0 ? [`💳 ${L.total.charAt(0) + L.total.slice(1).toLowerCase()}: ${fmtBani(total, d.moneda)}${d.totalBaza ? ` (${d.totalBaza})` : ''}${d.discount && d.totalInitial && d.totalInitial > total ? ` — ${L.discountText} ${d.discount.toLocaleString('ro-RO', { maximumFractionDigits: 1 })}%, ${L.inLoc} ${fmtBani(d.totalInitial, d.moneda)}` : ''} · ${plata}`] : []),
    ...(total > 0 && deP > 0 ? [`⏳ ${L.avansDeText}: ${fmtBani(deP, d.moneda)}${termenLung ? ` ${L.panaText} ${termenLung}` : ''}`] : []),
    '', `💬 ${L.wa}`, `🔑 ${L.wa2}`, '', SITE,
  ].join('\n')
}

// Se deschide fie cu rezervarea deja incarcata (editorul), fie doar cu id-ul ei (ex. fereastra rapida din Calendar)
// onAvans: din fereastra rezervării (avansul de plătit ajunge în formular și se salvează odată cu el); fără el se scrie direct
// onModifica (Update 385): din fereastra rezervării - numele / prețul / oaspeții schimbați aici ajung în formular; fără el se scriu direct
export default function ConfirmareClient(props: { rezervare?: any; apt?: any; rezervareId?: string; onClose: () => void; onAvans?: (cerut: number | null, termen: string | null) => void; onModifica?: (patch: Record<string, unknown>) => void }) {
  const [incarcat, setIncarcat] = useState<{ r: any; apt: any } | null>(props.rezervare ? { r: props.rezervare, apt: props.apt } : null)
  const [eroare, setEroare] = useState<string | null>(null)
  useEffect(() => {
    if (props.rezervare || !props.rezervareId) return
    Promise.resolve(supabase.from('rezervari').select('*, apartament:apartamente(id,nume,nota,adresa)').eq('id', props.rezervareId).single())
      .then(({ data, error }) => error || !data ? setEroare(error?.message || 'Rezervarea nu a fost găsită') : setIncarcat({ r: data, apt: (data as any).apartament }))
      .catch((e: any) => setEroare(e.message))
  }, [props.rezervare, props.rezervareId])
  // rezervare combinată: panoul se deschide după ce sunt citite și celelalte apartamente (totalul pe tot sejurul)
  const [parti, setParti] = useState<{ id: string; l: Parte[] | null } | null>(null)
  useEffect(() => {
    const r = incarcat?.r; if (!r) return
    let v = true
    partiCombinate(r).then(l => v && setParti({ id: r.id, l })).catch(() => v && setParti({ id: r.id, l: null }))
    return () => { v = false }
  }, [incarcat])
  if (incarcat && parti && parti.id === incarcat.r.id) return <ConfirmareClientPanou rezervare={incarcat.r} apt={incarcat.apt} parti={parti.l} onClose={props.onClose} onAvans={props.onAvans} onModifica={props.onModifica} />
  return (
    <div onClick={props.onClose} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(3,7,15,0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', borderRadius: 12, background: '#0B1524', border: '1px solid rgba(159,215,255,0.14)', color: eroare ? '#F87171' : 'rgba(159,215,255,0.7)', fontSize: 13 }}>
        {eroare ? '⚠ ' + eroare : <><Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> Se încarcă rezervarea…</>}
      </div>
    </div>
  )
}

// poza apartamentului: aleasa pentru confirmari (setari confirmare_poza_<aptId>) sau, implicit, fundalul / prima poza din ghidul de check-in
const cheiePoza = (aptId: string) => 'confirmare_poza_' + aptId
function incarcaImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise(res => { if (!url) return res(null); const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = url })
}

const aziIso = () => { const z = new Date(); return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, '0')}-${String(z.getDate()).padStart(2, '0')}` }
// valorile implicite ale confirmarii (aceleasi in panou si in poza rapida din Asistent)
function implicite(rezervare: any) {
  const totalImplicit = nr(rezervare.valoare_bruta) || nr(rezervare.suma_incasata)
  const achitatImplicit = rezervare.status_plata === 'neplatit' ? 0
    : nr(rezervare.avans) > 0 && rezervare.status_plata !== 'achitat' ? nr(rezervare.avans)
    : rezervare.status_plata === 'avans' ? (nr(rezervare.suma_incasata) < totalImplicit ? nr(rezervare.suma_incasata) : 0)
    : nr(rezervare.suma_incasata) || (rezervare.status_plata === 'achitat' ? totalImplicit : 0)
  const l = Math.round((nr(rezervare.avans_cerut) - nr(rezervare.avans)) * 100) / 100
  const avansDe = rezervare.status_plata !== 'achitat' && l > 0 ? l : 0
  return { totalImplicit, achitatImplicit: Math.min(achitatImplicit, totalImplicit || achitatImplicit) || 0, avansDe, avansTermen: rezervare.avans_termen || aziIso() }
}
async function pozaApartament(aptId: string) {
  const [{ data: s }, g] = await Promise.all([supabase.from('setari').select('valoare').eq('cheie', cheiePoza(aptId)).maybeSingle(), citesteGhid(aptId)])
  const dinGhid = g ? [g.fundal, ...g.pasi.flatMap(p => p.media.filter(m => m.tip === 'img').map(m => m.url))].filter(Boolean) as string[] : []
  return { url: (s?.valoare as string) || dinGhid[0] || '', dinGhid: Array.from(new Set(dinGhid)).slice(0, 8) }
}
// Update 316 (cerut direct: „dacă o rezervare este generată în chat, să avem copiază poza de confirmare acolo rapid”):
// poza de confirmare cu valorile implicite, fara panou - pentru butonul din Asistent. Se paseaza ca Promise in ClipboardItem
// direct din click (asa o accepta si Safari).
export async function pozaConfirmareRapida(rezervareId: string): Promise<Blob> {
  const { data: r, error } = await supabase.from('rezervari').select('*, apartament:apartamente(id,nume,nota,adresa)').eq('id', rezervareId).single()
  if (error || !r) throw new Error(error?.message || 'Rezervarea nu a fost găsită')
  const pc = await partiCombinate(r).catch(() => null), m = pc ? dinParti(pc) : null
  const apt = (r as any).apartament, aptId = m?.aptId || apt?.id || r.apartament_id
  const im0 = implicite(r), im = m ? { ...im0, totalImplicit: m.total, achitatImplicit: m.achitat } : im0
  const [, poza] = await Promise.all([incarcaFonturi(), aptId ? pozaApartament(aptId).then(p => incarcaImg(p.url)).catch(() => null) : Promise.resolve(null)])
  const d: DateConfirmare = {
    limba: 'ro', prenume: numeSalutImplicit(r.nume_client, r.canal), nume: String(r.nume_client || '').trim(), cod: codRezervare(r), apt: String(apt?.nume || '').trim(), adresa: faraNrApartament(apt?.adresa),
    ci: m?.ci || r.data_checkin, co: m?.co || r.data_checkout, oraCi: oreRezervare(r)?.de || '15:00', oraCo: oreRezervare(r)?.pana || '11:00', oaspeti: Math.max(1, Number(r.nr_persoane) || 1),
    ...(m ? { parti: m.randuri } : {}),
    total: im.totalImplicit, achitat: im.achitatImplicit, avansDePlata: im.avansDe, moneda: String(r.moneda || 'RON').toUpperCase(), totalBaza: null,
    avansTermen: im.avansDe > 0 ? im.avansTermen : null,
  }
  const cv = document.createElement('canvas')
  const blob = () => new Promise<Blob>((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('canvas')), 'image/png'))
  deseneaza(cv, d, poza)
  try { return await blob() } catch { deseneaza(cv, d, null); return await blob() }  // poza fara CORS -> fara poza
}

function ConfirmareClientPanou({ rezervare, apt, parti, onClose, onAvans, onModifica }: { rezervare: any; apt: any; parti?: Parte[] | null; onClose: () => void; onAvans?: (cerut: number | null, termen: string | null) => void; onModifica?: (patch: Record<string, unknown>) => void }) {
  const multi = useMemo(() => parti && parti.length > 1 ? dinParti(parti) : null, [parti])
  const aptId = multi?.aptId || apt?.id || rezervare.apartament_id
  const im0 = implicite(rezervare)
  const totalImplicit = multi ? multi.total : im0.totalImplicit
  // platit = suma incasata; daca rezervarea e marcata „achitat” fara suma incasata, se considera achitata integral
  // avansul trecut la rezervare are prioritate (cat timp rezervarea nu e marcata „Achitat”)
  // „Neplătit” = nimic platit (Încasat efectiv e completat implicit cu totalul, deci nu se ia de acolo -> nu mai iese „Achitat integral”)
  const [limba, setLimba] = useState<Limba>('ro')
  const [prenume, setPrenume] = useState(() => numeSalutImplicit(rezervare.nume_client, rezervare.canal))
  // orele salvate pe rezervare (rezervare de zi / sosire-plecare stabilite), altfel 15:00 / 11:00
  const [oraCi, setOraCi] = useState(oreRezervare(rezervare)?.de || '15:00')
  const [oraCo, setOraCo] = useState(oreRezervare(rezervare)?.pana || '11:00')
  const [oaspeti, setOaspeti] = useState(String(Number(rezervare.nr_persoane) || 1))
  const [total, setTotal] = useState(String(totalImplicit || ''))
  // discount % (Update 339; inversat în Update 341 la cererea directă: „noi punem prețul stabilit pentru rezervare și
  // discountul și să ne arate prețul total”): „Total sejur” rămâne prețul stabilit (cât plătește clientul); din procent se
  // calculează prețul de dinainte de reducere (total / (1 - x%), rotunjit la leu), arătat tăiat pe confirmare cu „-x%”.
  // Doar pe confirmare - rezervarea nu se schimbă.
  const [discount, setDiscount] = useState('')
  const pDisc = Math.min(99, Math.max(0, nr(discount)))
  const totalCuDisc = nr(total)
  const totalFaraDisc = pDisc > 0 && nr(total) > 0 ? Math.round(nr(total) / (1 - pDisc / 100)) : nr(total)
  const [achitat, setAchitat] = useState(String(multi ? multi.achitat : im0.achitatImplicit))
  // avans de plata (cerut direct: „când avem avans de plată, să apară și aici informația”): implicit ce mai lipseste din
  // „Avans de încasat” al rezervarii, cu termenul ei; se poate schimba / goli aici
  const [avansDe, setAvansDe] = useState(im0.avansDe > 0 ? String(im0.avansDe) : '')
  // fara termen salvat: implicit azi, scris efectiv in camp (altfel Safari arata data de azi gri, dar pe poza nu aparea nimic)
  const [avansTermen, setAvansTermen] = useState<string>(im0.avansTermen)
  // avansul de plătit + termenul ajung și în rezervare (cerut direct: „când se setează avans de plată, până la data de, să apară
  // și în rezervarea principală”): rezervari.avans_cerut = avansul deja primit + cel de plătit, avans_termen = data. Doar după o
  // modificare făcută aici (deschiderea confirmării nu scrie nimic); golit = nu mai e avans de primit.
  const avansAtins = useRef(false)
  const [avansSalvat, setAvansSalvat] = useState<'' | 'salvez' | 'ok' | string>('')
  useEffect(() => {
    if (!avansAtins.current || !rezervare?.id) return
    const t = setTimeout(async () => {
      const de = nr(avansDe), cerut = de > 0 ? Math.round((nr(rezervare.avans) + de) * 100) / 100 : null, termen = de > 0 ? (avansTermen || null) : null
      if (onAvans) { onAvans(cerut, termen); setAvansSalvat('ok'); return }
      setAvansSalvat('salvez')
      const { error } = await supabase.from('rezervari').update({ avans_cerut: cerut, avans_termen: termen }).setHeader('x-sursa', 'aplicatie').eq('id', rezervare.id)
      setAvansSalvat(error ? `Nu s-a salvat în rezervare: ${error.message}` : 'ok')
      if (!error) window.dispatchEvent(new CustomEvent('rezervari:modificate'))
    }, 800)
    return () => clearTimeout(t)
  }, [avansDe, avansTermen])  // eslint-disable-line react-hooks/exhaustive-deps
  // Update 385 (cerut direct: „orice actualizare facem în zona de confirmare client de preț, număr oaspeți, nume, să se salveze și
  // în toată rezervarea”): după o modificare făcută aici (nu la deschidere), lib/confirmareSync -> rezervarea
  const sincAtins = useRef(false), bazaRez = useRef<Record<string, unknown>>(rezervare || {})
  const [sinc, setSinc] = useState<'' | 'salvez' | string>('')
  const ETICHETE: Record<string, string> = { nume_client: 'numele', nr_persoane: 'nr. oaspeți', valoare_bruta: 'prețul' }
  useEffect(() => {
    if (!sincAtins.current || !rezervare?.id) return
    const t = setTimeout(async () => {
      // combinată: totalul e pe tot sejurul - nu se scrie într-o singură rezervare
      const patch = patchDinConfirmare(bazaRez.current, { nume: prenume, oaspeti, ...(multi ? {} : { total }) })
      const ce = Object.keys(patch).filter(k => ETICHETE[k]).map(k => ETICHETE[k]).join(', ')
      if (!Object.keys(patch).length) { setSinc(''); return }
      if (onModifica) { onModifica(patch); bazaRez.current = { ...bazaRez.current, ...patch }; setSinc(`ok:${ce}`); return }
      setSinc('salvez')
      const { error } = await supabase.from('rezervari').update(patch).setHeader('x-sursa', 'aplicatie').eq('id', rezervare.id)
      if (error) { setSinc(`Nu s-a salvat în rezervare: ${error.message}`); return }
      bazaRez.current = { ...bazaRez.current, ...patch }; setSinc(`ok:${ce}`)
      window.dispatchEvent(new CustomEvent('rezervari:modificate'))
    }, 800)
    return () => clearTimeout(t)
  }, [prenume, oaspeti, total])  // eslint-disable-line react-hooks/exhaustive-deps
  // salutul cu un singur cuvânt nu schimbă numele din rezervare (ar pierde numele de familie) - se spune lângă câmp
  const doarSalut = !!prenume.trim() && !numeComplet(prenume) && prenume.trim().toLowerCase() !== numeSalutImplicit(rezervare.nume_client, rezervare.canal).trim().toLowerCase()
  // moneda afisata pe confirmare (cerut direct: „să putem selecta să apară prețul și în euro sau alte monede”):
  // sumele se scriu in moneda rezervarii, se convertesc la cursul BNR al zilei; suma in moneda rezervarii ramane scrisa mic
  const monedaBaza = String(rezervare.moneda || 'RON').toUpperCase()
  const [monedaAfis, setMonedaAfis] = useState(monedaBaza)
  const [arataBaza, setArataBaza] = useState(true)
  const [curs, setCurs] = useState<{ toate: Record<string, number>; date: string | null; aprox: boolean } | null>(null)
  useEffect(() => { fetch('/api/curs-bnr').then(r => r.json()).then(j => j?.toate && setCurs({ toate: j.toate, date: j.date || null, aprox: !!j.error })).catch(() => {}) }, [])
  const leiPer = (m: string) => m === 'RON' ? 1 : curs?.toate?.[m] || 0
  const factor = monedaAfis === monedaBaza ? 1 : (leiPer(monedaBaza) && leiPer(monedaAfis) ? leiPer(monedaBaza) / leiPer(monedaAfis) : 0)
  const monedeOptiuni = Array.from(new Set([monedaBaza, 'RON', 'EUR', 'USD', 'GBP', ...Object.keys(curs?.toate || {}).sort()]))
  const [pozaUrl, setPozaUrl] = useState('')
  const [pozeGhid, setPozeGhid] = useState<string[]>([])
  const [poza, setPoza] = useState<HTMLImageElement | null>(null)
  const [incarcPoza, setIncarcPoza] = useState(false)
  const [img, setImg] = useState<string | null>(null)
  const [stare, setStare] = useState<string | null>(null)
  const [gata, setGata] = useState(false)
  const cvRef = useRef<HTMLCanvasElement | null>(null)
  const pngRef = useRef<Blob | null>(null), jpgRef = useRef<Blob | null>(null)

  // poza: cea salvata pentru confirmari, altfel din ghidul apartamentului
  useEffect(() => {
    if (!aptId) return
    ;(async () => {
      const p = await pozaApartament(aptId)
      setPozeGhid(p.dinGhid); setPozaUrl(p.url)
    })().catch(() => {})
  }, [aptId])
  useEffect(() => { let v = true; incarcaImg(pozaUrl).then(im => v && setPoza(im)); return () => { v = false } }, [pozaUrl])

  const d: DateConfirmare = useMemo(() => ({
    limba, prenume, nume: String(rezervare.nume_client || '').trim(), cod: codRezervare(rezervare), apt: String(apt?.nume || '').trim(), adresa: faraNrApartament(apt?.adresa),
    ci: multi?.ci || rezervare.data_checkin, co: multi?.co || rezervare.data_checkout, oraCi, oraCo, oaspeti: Math.max(1, Number(oaspeti) || 1),
    ...(multi ? { parti: multi.randuri } : {}),
    ...(() => {
      const f = factor || 1, afis = factor ? monedaAfis : monedaBaza, conv = (x: number) => Math.round(x * f * 100) / 100
      return { total: conv(totalCuDisc), achitat: conv(nr(achitat)), avansDePlata: conv(nr(avansDe)), moneda: afis,
        totalBaza: afis !== monedaBaza && arataBaza ? fmtBani(totalCuDisc, monedaBaza) : null,
        discount: pDisc > 0 && nr(total) > 0 ? pDisc : 0, totalInitial: pDisc > 0 && nr(total) > 0 ? conv(totalFaraDisc) : null }
    })(),
    avansTermen: nr(avansDe) > 0 ? (avansTermen || null) : null,
  }), [limba, prenume, rezervare, apt, multi, oraCi, oraCo, oaspeti, total, totalCuDisc, totalFaraDisc, pDisc, achitat, avansDe, avansTermen, factor, monedaAfis, monedaBaza, arataBaza])

  useEffect(() => { let v = true; incarcaFonturi().then(() => v && setGata(true)); return () => { v = false } }, [])
  useEffect(() => {
    if (!gata) return
    const t = setTimeout(() => {
      const cv = cvRef.current || (cvRef.current = document.createElement('canvas'))
      deseneaza(cv, d, poza)
      try { setImg(cv.toDataURL('image/png')) } catch { deseneaza(cv, d, null); setImg(cv.toDataURL('image/png')) }  // poza fara CORS -> fara poza
      cv.toBlob(b => { pngRef.current = b }, 'image/png'); cv.toBlob(b => { jpgRef.current = b }, 'image/jpeg', 0.92)
    }, 120)
    return () => clearTimeout(t)
  }, [gata, d, poza])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onClose() } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true) }, [onClose])

  const flash = (m: string) => { setStare(m); setTimeout(() => setStare(s => s === m ? null : s), 2400) }
  async function alegePoza(url: string) {
    setPozaUrl(url)
    if (aptId) await supabase.from('setari').upsert({ cheie: cheiePoza(aptId), valoare: url }, { onConflict: 'cheie' })
    flash('Poza a fost salvată pentru confirmările acestui apartament')
  }
  async function incarcaPozaNoua(f?: File) {
    if (!f) return
    setIncarcPoza(true)
    const { media, eroare } = await incarcaMedia(String(apt?.nota || aptId || 'confirmari'), f)
    setIncarcPoza(false)
    if (eroare || !media) { flash('Eroare la încărcare: ' + (eroare || '')); return }
    setPozeGhid(p => [media.url, ...p]); await alegePoza(media.url)
  }
  const blobPng = () => new Promise<Blob>((res, rej) => cvRef.current ? cvRef.current.toBlob(b => b ? res(b) : rej(new Error('canvas')), 'image/png') : rej(new Error('canvas')))
  const numeFisier = `Confirmare-${d.cod}-${d.nume.replace(/\s+/g, '-')}`
  async function copiazaPoza() {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPng() })]); flash('Poza a fost copiată — lipește-o în WhatsApp (⌘/Ctrl+V)') }
    catch { flash('Browserul n-a permis copierea pozei — folosește „Descarcă PNG”') }
  }
  async function copiazaText() { try { await navigator.clipboard.writeText(textConfirmare(d)); flash('Textul a fost copiat') } catch { flash('Nu s-a putut copia textul') } }
  function descarca(blob: Blob, nume: string) { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = nume; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000) }
  async function descarcaPng() { try { descarca(await blobPng(), numeFisier + '.png') } catch { flash('Eroare la generare') } }
  async function descarcaPdf() {
    const cv = cvRef.current; if (!cv) return
    const jb = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/jpeg', 0.94)); if (!jb) return
    descarca(pdfDinJpeg(new Uint8Array(await jb.arrayBuffer()), cv.width, cv.height), numeFisier + '.pdf')
  }
  const tel = normalizeWaPhone(String(rezervare.telefon_client || ''))
  // trimitere directa pe WhatsApp-ul clientului (cerut direct: „buton direct de trimis confirmarea pe telefon” - „e pe WhatsApp”):
  const [trimit, setTrimit] = useState(false)
  // Pe telefon (iPhone / iPad / Android): meniul de partajare cu poza atasata - acolo apare WhatsApp.
  // Pe calculator (Mac / Windows): meniul de partajare al Mac-ului NU are WhatsApp (raportat direct: „se deschide sub
  // forma de mesaj, nu e bine”) -> poza se copiaza si se deschide WhatsApp direct in chatul clientului (⌘V + Enter).
  // Totul pornește sincron din click (poza e deja pregatita), altfel Safari refuza copierea / partajarea.
  function trimitePeTelefon() {
    if (!cvRef.current) return
    const ua = navigator.userAgent
    const mobil = /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    const nav: any = navigator
    const jpg = jpgRef.current, png = pngRef.current
    if (mobil && jpg) {
      const fisier = new File([jpg], numeFisier + '.jpg', { type: 'image/jpeg' })
      if (nav.canShare && nav.canShare({ files: [fisier] })) {
        nav.share({ files: [fisier], title: 'Confirmare rezervare' }).then(() => flash('Confirmarea a fost trimisă'))
          .catch((e: any) => { if (e?.name !== 'AbortError') flash('Nu s-a putut deschide meniul de partajare — folosește „Copiază poza”') })
        return
      }
    }
    if (!tel) { flash('Rezervarea nu are telefon — folosește „Copiază poza” și trimite-o din WhatsApp'); return }
    setTrimit(true)
    const scrie = navigator.clipboard?.write ? navigator.clipboard.write([new ClipboardItem({ 'image/png': png || blobPng() })]) : Promise.reject(new Error('clipboard'))
    window.open(`https://wa.me/${tel}`, '_blank', 'noopener')
    scrie.then(() => flash('Poza e copiată și s-a deschis WhatsApp cu clientul — apasă ⌘V / Ctrl+V și Enter'))
      .catch(() => flash('S-a deschis WhatsApp cu clientul — poza n-a putut fi copiată: „Descarcă PNG” și atașeaz-o'))
      .finally(() => setTrimit(false))
  }

  const btn = (bgc: string, fg: string, br: string): React.CSSProperties => ({ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '10px 12px', borderRadius: 10, border: `1px solid ${br}`, background: bgc, color: fg, fontSize: 13, fontWeight: 700, cursor: 'pointer', textDecoration: 'none' })
  const camp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: 9, background: 'rgba(20,38,65,0.8)', border: '1px solid rgba(159,215,255,0.2)', color: '#FFFFFF', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', outline: 'none' }
  const et = (t: string, el: React.ReactNode, c = 'rgba(159,215,255,0.6)') => <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: c, minWidth: 0 }}>{t}{el}</label>

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(3,7,15,0.78)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} className="cf-wrap" style={{ width: 'min(1100px,100%)', maxHeight: 'calc(100vh - 32px)', overflow: 'auto', background: '#0B1524', border: '1px solid rgba(159,215,255,0.14)', borderRadius: 18, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 360px', boxShadow: '0 30px 80px rgba(0,0,0,0.5)' }}>
        <div style={{ padding: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(5,10,20,0.6)', borderRight: '1px solid rgba(159,215,255,0.08)', minHeight: 300 }}>
          {img ? <img data-confirmare src={img} alt="Confirmare rezervare" style={{ width: '100%', maxWidth: 540, maxHeight: 'calc(100vh - 70px)', objectFit: 'contain', borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.5)' }} />
            : <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'rgba(159,215,255,0.6)', fontSize: 13 }}><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Se generează confirmarea…</div>}
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#FFFFFF' }}>Confirmare pentru client</div>
              <div style={{ fontSize: 12, color: 'rgba(159,215,255,0.5)', marginTop: 2 }}>Verifică datele — previzualizarea se actualizează pe loc</div>
            </div>
            <button onClick={onClose} title="Închide" style={{ width: 32, height: 32, borderRadius: 9, border: '1px solid rgba(159,215,255,0.18)', background: 'transparent', color: 'rgba(214,228,244,0.7)', display: 'grid', placeItems: 'center', cursor: 'pointer' }}><X size={15} /></button>
          </div>

          <div style={{ display: 'flex', gap: 4, padding: 3, borderRadius: 10, background: 'rgba(14,27,43,0.6)', border: '1px solid rgba(159,215,255,0.1)' }}>
            {(['ro', 'en'] as Limba[]).map(l => (
              <button key={l} onClick={() => setLimba(l)} style={{ flex: 1, padding: '7px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, background: limba === l ? 'rgba(77,163,255,0.2)' : 'transparent', color: limba === l ? '#7BC8FF' : 'rgba(159,215,255,0.5)' }}>{l === 'ro' ? '🇷🇴 Română' : '🇬🇧 English'}</button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {et('Nume („Vă mulțumim, …!”)', <input data-camp="prenume" value={prenume} onChange={e => { sincAtins.current = true; setPrenume(e.target.value) }} style={camp} />)}
            {et('Oaspeți', <input data-camp="oaspeti" type="number" min={1} value={oaspeti} onChange={e => { sincAtins.current = true; setOaspeti(e.target.value) }} style={camp} />)}
            {et('Ora check-in', <input data-camp="ora-ci" value={oraCi} onChange={e => setOraCi(e.target.value)} style={camp} />)}
            {et('Ora check-out', <input data-camp="ora-co" value={oraCo} onChange={e => setOraCo(e.target.value)} style={camp} />)}
            {et(multi ? `Total sejur, ${multi.randuri.length} apartamente (${monedaBaza})` : `Total sejur (${monedaBaza})`, <input data-camp="total" inputMode="decimal" value={total} onChange={e => { sincAtins.current = true; setTotal(e.target.value) }} style={camp} />, '#E8CCFF')}
            {et(`Plătit / avans (${monedaBaza})`, <input data-camp="achitat" inputMode="decimal" value={achitat} onChange={e => setAchitat(e.target.value)} style={camp} />, '#E8CCFF')}
          </div>
          <div data-discount style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'end' }}>
            {et('Discount (%)', <input data-camp="discount" inputMode="decimal" placeholder="gol = fără reducere" value={discount} onChange={e => setDiscount(e.target.value)} style={camp} />, '#F3A6E0')}
            <div data-discount-info style={{ fontSize: 11.5, paddingBottom: 9, color: pDisc > 0 && nr(total) > 0 ? '#F3A6E0' : 'rgba(159,215,255,0.45)' }}>
              {pDisc > 0 && nr(total) > 0 ? <>Preț fără reducere: <b style={{ color: '#FFFFFF' }}>{fmtBani(totalFaraDisc, monedaBaza)}</b> <span style={{ whiteSpace: 'nowrap' }}>(−{fmtBani(totalFaraDisc - totalCuDisc, monedaBaza)})</span></>
                : pDisc > 0 ? 'Completează „Total sejur”' : '„Total sejur” = prețul stabilit; pe confirmare apare și prețul fără reducere, tăiat'}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {et(`Avans de plătit (${monedaBaza})`, <input data-camp="avans-de-platit" inputMode="decimal" placeholder="gol = fără rând" value={avansDe} onChange={e => { avansAtins.current = true; setAvansDe(e.target.value) }} style={camp} />, '#F3A6E0')}
            {et('Până la data', <input data-camp="avans-termen" type="date" value={avansTermen} onChange={e => { avansAtins.current = true; setAvansTermen(e.target.value) }} style={{ ...camp, colorScheme: 'dark' }} />, '#F3A6E0')}
          </div>
          {multi && <div data-comb-confirmare style={{ fontSize: 11.5, marginTop: -4, color: '#7DD3FC', lineHeight: 1.45 }}>🔗 Rezervare combinată: {multi.randuri.map(p => `${p.apt} ${ziLunaScurtC(p.ci)}–${ziLunaScurtC(p.co)}`).join(' + ')}. Totalul de aici e pentru tot sejurul și apare doar pe confirmare; prețul fiecărui apartament se schimbă în rezervarea lui.</div>}
          {(sinc || doarSalut) && <div data-sinc-rezervare style={{ fontSize: 11.5, marginTop: -4, color: sinc.startsWith('ok:') ? '#5EEAD4' : sinc === 'salvez' || !sinc ? 'rgba(159,215,255,0.6)' : '#F87171' }}>
            {sinc.startsWith('ok:') ? `✓ Salvat și în rezervare: ${sinc.slice(3)}` : sinc === 'salvez' ? 'Se salvează în rezervare…' : sinc}
            {doarSalut && <div data-sinc-salut style={{ color: 'rgba(159,215,255,0.6)' }}>Numele cu un singur cuvânt rămâne doar salut; ca să schimbi numele din rezervare, scrie-l complet (prenume și nume).</div>}
          </div>}
          {avansSalvat && <div data-avans-rezervare style={{ fontSize: 11.5, marginTop: -4, color: avansSalvat === 'ok' ? '#5EEAD4' : avansSalvat === 'salvez' ? 'rgba(159,215,255,0.6)' : '#F87171' }}>
            {avansSalvat === 'ok' ? (nr(avansDe) > 0 ? `✓ Trecut și în rezervare: avans de primit ${fmtBani(nr(avansDe), monedaBaza)}${avansTermen ? ` până la ${avansTermen.split('-').reverse().join('.')}` : ''}` : '✓ Scos din rezervare: niciun avans de primit') : avansSalvat === 'salvez' ? 'Se salvează în rezervare…' : avansSalvat}
          </div>}
          <div data-plata-info style={{ fontSize: 11.5, color: !(nr(total) > 0) ? 'rgba(159,215,255,0.6)' : nr(total) > 0 && nr(achitat) >= totalCuDisc ? '#5EEAD4' : '#E8CCFF' }}>
            {!(nr(total) > 0) ? 'Fără preț — secțiunea de plată nu apare pe confirmare' : nr(total) > 0 && nr(achitat) >= totalCuDisc ? '✓ Pe confirmare: „Achitat integral”' : `Rest de plată pe confirmare: ${fmtBani(Math.max(0, Math.round((Math.max(0, d.total - d.achitat) - Math.max(0, Number(d.avansDePlata) || 0)) * 100) / 100), d.moneda)}${nr(achitat) > 0 ? '' : ' (fără rândul „Avans plătit”)'}${d.avansDePlata && d.avansDePlata > 0 ? ` · avans de plătit ${fmtBani(d.avansDePlata, d.moneda)}${d.avansTermen ? ` până la ${ziLunaAn(d.avansTermen)}` : ''}` : ''}`}
          </div>

          <div data-moneda-confirmare style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'end' }}>
            {et('Prețul pe confirmare în', <select data-camp="moneda" value={monedaAfis} onChange={e => setMonedaAfis(e.target.value)} style={{ ...camp, colorScheme: 'dark' }}>
              {monedeOptiuni.map(m => <option key={m} value={m} disabled={m !== monedaBaza && !(leiPer(m) && leiPer(monedaBaza))}>{m}{m === monedaBaza ? ' (moneda rezervării)' : ''}</option>)}
            </select>)}
            {monedaAfis !== monedaBaza && <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'rgba(214,228,244,0.8)', paddingBottom: 9, cursor: 'pointer' }}>
              <input data-camp="arata-baza" type="checkbox" checked={arataBaza} onChange={e => setArataBaza(e.target.checked)} /> arată mic și în {monedaBaza}
            </label>}
          </div>
          {monedaAfis !== monedaBaza && <div data-curs-info style={{ fontSize: 11, marginTop: -6, color: !factor ? '#F87171' : curs?.aprox ? '#FCD34D' : 'rgba(159,215,255,0.5)' }}>
            {!factor ? 'Cursul nu s-a putut încărca — confirmarea rămâne în ' + monedaBaza
              : `Curs BNR${curs?.date ? ' ' + curs.date.split('-').reverse().join('.') : ''}: 1 ${monedaAfis} = ${(leiPer(monedaAfis)).toLocaleString('ro-RO', { maximumFractionDigits: 4 })} RON${curs?.aprox ? ' (aproximativ — BNR indisponibil)' : ''}`}
          </div>}

          {et('Poza apartamentului', <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {pozeGhid.map(u => (
              <button key={u} type="button" onClick={() => alegePoza(u)} title="Folosește poza aceasta" style={{ width: 54, height: 40, padding: 0, borderRadius: 7, overflow: 'hidden', cursor: 'pointer', border: `2px solid ${u === pozaUrl ? '#C794F6' : 'rgba(159,215,255,0.15)'}`, background: '#000' }}>
                <img src={u} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              </button>
            ))}
            <label style={{ width: 54, height: 40, borderRadius: 7, border: '1.5px dashed rgba(199,148,246,0.6)', display: 'grid', placeItems: 'center', cursor: 'pointer', color: '#C794F6' }} title="Încarcă o poză nouă">
              {incarcPoza ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : <Upload size={14} />}
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { incarcaPozaNoua(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            {!pozeGhid.length && !incarcPoza && <span style={{ fontSize: 11, fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'rgba(159,215,255,0.45)' }}>Încarcă o poză (se ține minte pentru apartament)</span>}
          </div>)}

          <button data-trimite onClick={trimitePeTelefon} disabled={!img || trimit} style={{ ...btn('linear-gradient(135deg,#25D366,#128C7E)', '#FFFFFF', 'transparent'), padding: '13px 14px', fontSize: 14.5, marginTop: 'auto', boxShadow: '0 8px 24px rgba(37,211,102,0.25)', opacity: !img || trimit ? 0.6 : 1 }}>
            {trimit ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <MessageCircle size={16} />} Trimite pe WhatsApp{tel ? ` · ${String(rezervare.telefon_client || '').trim()}` : ''}
          </button>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {([
              ['Poză', <>
                <button key="cp" onClick={copiazaPoza} disabled={!img} style={{ ...btn('linear-gradient(135deg,#7C3AED,#2563EB)', '#FFFFFF', 'transparent'), flex: 1.4 }}><Copy size={14} /> Copiază poza</button>
                <button key="png" onClick={descarcaPng} disabled={!img} style={{ ...btn('rgba(159,215,255,0.06)', 'rgba(214,228,244,0.85)', 'rgba(159,215,255,0.2)'), flex: 1 }}><Download size={14} /> PNG</button>
              </>],
              ['Text', <>
                <button key="ct" onClick={copiazaText} style={{ ...btn('rgba(77,163,255,0.1)', '#7BC8FF', 'rgba(77,163,255,0.3)'), flex: 1.4 }}><FileText size={14} /> Copiază text</button>
              </>],
              ['PDF', <>
                <button key="pdf" onClick={descarcaPdf} disabled={!img} style={{ ...btn('rgba(159,215,255,0.06)', 'rgba(214,228,244,0.85)', 'rgba(159,215,255,0.2)'), flex: 1 }}><Download size={14} /> Descarcă PDF</button>
              </>],
            ] as [string, React.ReactNode][]).map(([e, c]) => (
              <div key={e} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 38, flexShrink: 0, fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'rgba(159,215,255,0.45)' }}>{e}</span>
                {c}
              </div>
            ))}
          </div>
          {stare && <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: /Browserul|Nu |Eroare/.test(stare) ? '#FCD34D' : '#4ADE80' }}><Check size={13} /> {stare}</div>}
          <div style={{ fontSize: 11, color: 'rgba(159,215,255,0.4)', lineHeight: 1.5 }}>„Trimite pe WhatsApp”: pe calculator poza se copiază și se deschide WhatsApp direct în chatul clientului → apeși ⌘V / Ctrl+V și Enter; pe telefon se deschide meniul de partajare cu poza atașată → alegi WhatsApp. Nimic nu se trimite fără tine. Contact AB Homes: {WHATSAPP}.</div>
        </div>
      </div>
      <style>{`@media (max-width: 780px){ .cf-wrap{ grid-template-columns: 1fr !important } }`}</style>
    </div>
  )
}

'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { supabase, getStorageUrl, type Apartament } from '@/lib/supabase'
import { SELECT_REZERVARE, cuApartament, payloadRezervare, salveazaRezervare, scrieRezervare } from '@/lib/rezervareEdit'
import RezervareEditor from '@/components/RezervareEditor'
import ConfirmareClient, { pozaConfirmareRapida } from '@/components/ConfirmareClient'
import { marcheazaEliberat, anuleazaEliberat } from '@/lib/eliberare'
import { CHEIE_MENTENANTA, parseMentenanta, type Mentenanta } from '@/lib/mentenanta'
import { textMultumireImplicit, VARIANTE_MULTUMIRE, alegeVariantaMultumire, MSG_RECENZIE_FB, marcheazaMesajZi } from '@/lib/sugestii'
import { majuscule } from '@/lib/actIdentitate'
import PragZilnic from '@/components/PragZilnic'
import { pregatesteCaptura, miniatura, MAX_CAPTURI, type Captura } from '@/lib/capturiScan'
import { doarPagina1Furnizor, doarPrimaPagina } from '@/lib/pdfPrimaPagina'
import { lunaRand } from '@/lib/facturaLuna'
import { cautaDubluri, descrieDublura, ePlatita, potrivesteApartament, ETICHETA_CATEGORIE, CATEGORII_FACTURA, ETICHETA_DUO, colSalvare, lei, ziScurt, aziRo } from '@/lib/facturiPlata'
import { Sparkles, X, Send, Loader2, Mic, Paperclip, Copy, Check, MessageCircle, RotateCcw, History, Trash2, Pin, AlertTriangle, CalendarPlus, Ban, MoveRight, Pencil, ListTodo, DoorOpen, Receipt, FileText, Wallet, Clock } from 'lucide-react'
import { verificaPeriodic } from '@/lib/verificarePeriodica'
import { notaCombinata } from '@/lib/rezervareCombinata'
import { urmatorulNrAbh } from '@/lib/nrRezervare'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyR = any

// Asistentul AB Homes (cerut direct: agent personal care vede tot ce se intampla in platforma si poate face /
// anula / muta rezervari si pregati mesaje). Serverul (/api/agent) citeste baza si PROPUNE actiuni; aici le
// afisam ca un card „Confirmă / Renunță” si le executam DOAR dupa click, cu aceleasi functii ca formularul de
// rezervare (decontul se recalculeaza identic). Fiecare actiune intra in jurnal (setari „agent_jurnal”) cu „Anulează acțiunea”.

type Card = Record<string, any> & { stare?: 'asteapta' | 'gata' | 'renuntat' | 'eroare' | 'anulat'; info?: string; jurnalId?: string }
type FacturaAtasata = { nume_fisier: string; fisier_url: string | null; extras?: any; apt_sugerat?: string | null; apt_sugerat_nume?: string | null; conflict?: string | null; eroare?: string }
// acte (Update 383) = buletinele / pașapoartele citite și verificate de sistem în răspunsul acesta - rămân în istoric
type Msg = { role: 'user' | 'assistant'; content: string; cards?: Card[]; nota?: boolean; ts: number; imagini?: string[]; facturi?: FacturaAtasata[]; acte?: string[] }  // imagini = miniaturi
type Mod = 'general' | 'facturi'
type Ctx = { rezervare_id: string; rezervare_nume?: string } | null
type Jurnal = { id: string; ts: number; actiune: string; titlu: string; descriere: string; undo: any; anulat?: boolean }

const CHEIE_CONV = 'agent_conv_v1', CHEIE_JURNAL = 'agent_jurnal', CHEIE_INBOX_VAZUT = 'agent_inbox_vazut', CHEIE_MOD = 'agent_mod', CHEIE_DIM = 'agent_dim', CHEIE_INP_H = 'agent_inp_h'
// fiecare mod are conversatia lui (cerut direct: „acesta e generalul, să putem să selectăm cumva unul prin care să identifice facturile”)
const cheieConv = (m: Mod) => m === 'facturi' ? 'agent_conv_facturi_v1' : CHEIE_CONV
const SUGESTII_FACTURI = ['Ce facturi am de plătit?', 'Ce facturi sunt restante?', 'Ce am de plătit săptămâna asta?']
const MAX_FACTURI = 6, MAX_FISIER = 4 * 1024 * 1024

// Citeste o factura atasata in modul Facturi: AI-ul de la /facturi (/api/facturi-extract) scoate furnizorul, suma,
// scadenta, adresa; fisierul se urca in bucket-ul „Facturi” (E.ON / Hidroelectrica: doar pagina 1, ca la /facturi);
// apartamentul se potriveste dupa adresa cu aceleasi reguli ca pagina Facturi. Nu scrie nimic in Cheltuieli.
async function citesteFactura(file: File, apts: Apartament[]): Promise<FacturaAtasata> {
  const nume = file.name || 'factura'
  try {
    if (file.size > MAX_FISIER) throw new Error('fișier prea mare (max 4 MB)')
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(nume)
    let b64 = '', mime = pdf ? 'application/pdf' : 'image/jpeg', deUrcat: Blob = file
    if (pdf) b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file) })
    else { const c = await pregatesteCaptura(file); b64 = c.base64Data; mime = c.mimeType; deUrcat = await (await fetch(`data:${mime};base64,${b64}`)).blob() }
    const res = await fetch('/api/facturi-extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base64Data: b64, mimeType: mime, filename: nume }) })
    const ex = await res.json().catch(() => ({ error: `Eroare ${res.status}` }))
    if (!res.ok || ex.error) throw new Error(ex.error || `Eroare ${res.status}`)
    if (pdf && doarPagina1Furnizor(ex.furnizor)) { const p1 = await doarPrimaPagina(file).catch(() => null); if (p1) deUrcat = p1 }
    const d = new Date(), cale = `facturi/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}/asistent-${Date.now().toString(36)}-${nume.replace(/[^a-zA-Z0-9._-]/g, '_')}${pdf || /\.jpe?g$/i.test(nume) ? '' : '.jpg'}`
    const { error: eUp } = await supabase.storage.from('Facturi').upload(cale, deUrcat, { contentType: pdf ? 'application/pdf' : mime, upsert: true })
    const m = potrivesteApartament(ex, apts as any)
    const apt = m.id ? apts.find(a => a.id === m.id) : null
    const { base64Data: _b, ...curat } = ex
    return { nume_fisier: nume, fisier_url: eUp ? null : getStorageUrl('Facturi', cale), extras: curat, apt_sugerat: m.id, apt_sugerat_nume: apt ? `${apt.nota ? apt.nota + ' · ' : ''}${apt.nume}` : null, conflict: m.conflict }
  } catch (e: any) { return { nume_fisier: nume, fisier_url: null, eroare: e?.message || 'nu s-a putut citi' } }
}
const SUGESTII = ['Ce am de făcut azi?', 'Ce apartamente sunt libere weekendul ăsta?', 'Ce rezervări nu au telefon?', 'Ce aș putea îmbunătăți săptămâna asta?']

// ── jurnal (setari key/value, fara migrare) ──
async function citesteJurnal(): Promise<Jurnal[]> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_JURNAL).maybeSingle()
  try { return JSON.parse(data?.valoare || '[]') } catch { return [] }
}
async function scrieJurnal(j: Jurnal[]) {
  await supabase.from('setari').upsert({ cheie: CHEIE_JURNAL, valoare: JSON.stringify(j.slice(0, 150)) }, { onConflict: 'cheie' })
}

async function incarcaApts(): Promise<Apartament[]> {
  const { data } = await supabase.from('apartamente').select('*')
  return (data as Apartament[]) || []
}
async function ocupat(aptId: string, ci: string, co: string, exceptId?: string) {
  let q = supabase.from('rezervari').select('id,nume_client,data_checkin,data_checkout,camera_semnalata').eq('apartament_id', aptId).neq('status_rezervare', 'anulata').lt('data_checkin', co).gt('data_checkout', ci).limit(3)
  if (exceptId) q = q.neq('id', exceptId)
  const { data } = await q
  return (data || []).filter((r: any) => r.camera_semnalata !== 'NEALOCAT')
}

// marcheaza platite (status 'validat' + data platii, ca bifa din Cheltuieli); sare peste cele deja platite
async function marcheazaPlatite(ids: string[], dataPlata: string): Promise<{ text: string; undo: any }> {
  const { data: rows, error: e1 } = await supabase.from('cheltuieli').select('id,status,data_plata,valoare').in('id', ids)
  if (e1) throw new Error(e1.message)
  const de = (rows || []).filter((r: any) => !ePlatita(r.status))
  if (!de.length) throw new Error('Sunt deja marcate plătite')
  const { error } = await supabase.from('cheltuieli').update({ status: 'validat', data_plata: dataPlata }).in('id', de.map((r: any) => r.id))
  if (error) throw new Error(error.message)
  const total = de.reduce((s: number, r: any) => s + Number(r.valoare), 0)
  return { text: `${de.length === 1 ? 'factură marcată plătită' : `${de.length} facturi marcate plătite`} (${lei(total)} lei, ${ziScurt(dataPlata)})`, undo: { tip: 'plata_facturi', prev: de.map((r: any) => ({ id: r.id, status: r.status, data_plata: r.data_plata ?? null })) } }
}

// Executa o propunere confirmata. Intoarce textul pentru conversatie + datele de anulare.
async function executaCard(c: Card, fortat: boolean): Promise<{ text: string; undo: any }> {
  const p = c.payload || {}
  if (c.actiune === 'plata_facturi') return marcheazaPlatite(p.ids || [], p.data_plata || aziRo())
  if (c.actiune === 'factura_noua') {
    if (!p.apartament_id) throw new Error('Alege apartamentul')
    const valoare = Math.round(Number(String(p.valoare).replace(',', '.')) * 100) / 100
    if (!(valoare > 0)) throw new Error('Scrie suma de plată')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.scadenta || '')) throw new Error('Alege scadența')
    // reverificat la confirmare (apartamentul / suma se pot schimba in card): o factura existenta nu se salveaza a doua oara
    if (!fortat) {
      const d = await cautaDubluri({ nr: p.nr_factura, valoare, apartament_id: p.apartament_id, scadenta: p.scadenta, luna: lunaRand({ nota: p.nota }) })
      if (d.length) throw Object.assign(new Error(`Factura există deja în sistem: ${descrieDublura(d[0])}${d.length > 1 ? ` (+${d.length - 1})` : ''}. Dacă e totuși alta, apasă „Confirmă oricum”.`), { blocat: true })
    }
    // E.ON DUO se salveaza la E.ON Energie, cu „E.ON DUO” in descriere; schimbata in card din/spre DUO -> eticheta urmeaza alegerea
    const col = colSalvare(p.categorie), restDesc = String(p.descriere || '').split(' — ').slice(1).join(' — ')
    const descriere = p.categorie === 'eon_duo' ? `${ETICHETA_DUO} — ${restDesc || 'E.ON Energie România'}`.slice(0, 200)
      : /^E\.ON DUO/i.test(String(p.descriere || '')) ? `${ETICHETA_CATEGORIE[p.categorie] || p.categorie} — ${restDesc}`.slice(0, 200) : p.descriere
    const rand = { valoare, data: p.scadenta, status: p.platita ? 'validat' : 'nevalidat', data_plata: p.platita ? (p.data_plata || aziRo()) : null, descriere, nota: p.nota, fisier_url: p.fisier_url || null }
    // plata lunii deja existenta fara factura (Internet / Chirie / Salubris puse automat in Cheltuieli) -> factura se leaga de ea
    const luna = String(p.scadenta).slice(0, 7), ultima = new Date(Number(luna.slice(0, 4)), Number(luna.slice(5, 7)), 0).getDate()
    const { data: ex } = await supabase.from('cheltuieli').select('id,valoare,data,status,data_plata,descriere,nota,fisier_url').eq('apartament_id', p.apartament_id).eq('categorie', col)
      .is('fisier_url', null).not('status', 'in', '(validat,platit)').gte('data', `${luna}-01`).lte('data', `${luna}-${ultima}`).order('data').limit(1)
    const apt = (await incarcaApts()).find(a => a.id === p.apartament_id)
    const et = `${ETICHETA_CATEGORIE[p.categorie] || p.categorie} ${lei(valoare)} lei → ${apt?.nota || apt?.nume || ''}, ${p.platita ? 'plătită' : `de plată, scadența ${ziScurt(p.scadenta)}`}`
    if (ex?.length) {
      const e0 = ex[0], prev = { valoare: e0.valoare, data: e0.data, status: e0.status, data_plata: e0.data_plata, descriere: e0.descriere, nota: e0.nota, fisier_url: e0.fisier_url }
      const { error } = await supabase.from('cheltuieli').update(rand).eq('id', e0.id)
      if (error) throw new Error(error.message)
      return { text: `factură salvată și legată de plata existentă din Cheltuieli (${e0.descriere || ''} ${lei(Number(e0.valoare))} lei): ${et}`, undo: { tip: 'factura_legata', id: e0.id, prev } }
    }
    // chiria deja platita in luna asta, fara factura (cazul VMD la Urban Oasis): factura doar se ataseaza platii - nu apare a doua
    // chirie de plata (cerut direct: „factura de la VMD se pune în locul chiriei”)
    if (col === 'chirie') {
      const { data: pl } = await supabase.from('cheltuieli').select('id,valoare,data,status,data_plata,descriere,nota,fisier_url').eq('apartament_id', p.apartament_id).eq('categorie', 'chirie')
        .is('fisier_url', null).in('status', ['validat', 'platit']).gte('data', `${luna}-01`).lte('data', `${luna}-${ultima}`).order('data').limit(1)
      if (pl?.length) {
        const e0 = pl[0], prev = { descriere: e0.descriere, nota: e0.nota, fisier_url: e0.fisier_url }
        const { error } = await supabase.from('cheltuieli').update({ descriere, nota: p.nota, fisier_url: p.fisier_url || null }).eq('id', e0.id)
        if (error) throw new Error(error.message)
        return { text: `factura de chirie atașată chiriei deja plătite (${lei(Number(e0.valoare))} lei${e0.data_plata ? ', plătită pe ' + ziScurt(String(e0.data_plata)) : ''}) → ${apt?.nota || apt?.nume || ''}`, undo: { tip: 'factura_legata', id: e0.id, prev } }
      }
    }
    const { data, error } = await supabase.from('cheltuieli').insert({ ...rand, apartament_id: p.apartament_id, categorie: col, suportat_de: 'administrator', tva: 0 }).select('id').single()
    if (error) throw new Error(error.message)
    return { text: `factură salvată în Cheltuieli: ${et}`, undo: { tip: 'factura_noua', id: data.id } }
  }
  if (c.actiune === 'creare') {
    if (!fortat) { const ov = await ocupat(p.apartament_id, p.data_checkin, p.data_checkout); if (ov.length) throw new Error('Apartamentul s-a ocupat între timp: ' + ov.map((o: any) => o.nume_client).join(', ')) }
    const apts = await incarcaApts()
    const editing = { ...p, moneda: p.moneda || 'RON', status_rezervare: 'confirmata', status_decont: 'nedecontat', status_facturare: 'nefacturat' }
    const { data, error } = await scrieRezervare(payloadRezervare(editing, apts), null, 'asistent', 'id')
    if (error) throw new Error(error.message)
    // Update 371: datele din buletinul atașat -> fișa de cazare precompletată (oaspetele mai confirmă doar scopul)
    let fisa = ''
    if ((c as any).fisaAct) {
      const r = await fetch(`/api/fisa-admin/${data.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ precompletare: (c as any).fisaAct, sursa: 'asistent' }) }).then(x => x.json()).catch(() => null)
      fisa = r?.ok ? (r.completa ? ' · datele din buletin salvate în fișa de cazare (oaspetele confirmă doar scopul)' : ' · datele din act salvate, dar incomplete: oaspetele completează fișa întreagă') : ` · fișa de cazare NU s-a salvat (${r?.eroare || 'eroare'})`
    }
    return { text: `rezervare creată [[rez:${data.id}|${p.nume_client} · ${p.data_checkin} → ${p.data_checkout}]]${fisa}`, undo: { tip: 'creare', id: data.id } }
  }
  // Update 396: rezervare combinată - câte o rezervare pe apartament (doar nopțile lui), toate într-o singură inserare
  if (c.actiune === 'creare_combinata') {
    const rz: AnyR[] = p.rezervari || []
    if (rz.length < 2) throw new Error('Rezervarea combinată nu are apartamentele')
    if (!fortat) for (const x of rz) { const ov = await ocupat(x.apartament_id, x.data_checkin, x.data_checkout); if (ov.length) throw new Error(`${x.eticheta} s-a ocupat între timp: ` + ov.map((o: AnyR) => o.nume_client).join(', ')) }
    const apts = await incarcaApts()
    const nr = await urmatorulNrAbh()
    const cod = `CB-ABH-${nr}`
    const nota = notaCombinata(cod, Number(p.total) || 0, p.moneda || 'RON', rz.map(x => ({ eticheta: x.eticheta, checkin: x.data_checkin, checkout: x.data_checkout })))
    const randuri = rz.map((x, i) => { const { eticheta: _e, ...r } = x; void _e
      return payloadRezervare({ ...r, moneda: r.moneda || 'RON', status_rezervare: 'confirmata', status_decont: 'nedecontat', status_facturare: 'nefacturat',
        observatii: [`ABH-${nr + i}`, nota, r.observatii].filter(Boolean).join(' | ') }, apts) })
    const { data, error } = await scrieRezervare(randuri, null, 'asistent', 'id')
    if (error) throw new Error(error.message)
    const ids: string[] = (data || []).map((d: AnyR) => d.id)
    return { text: `rezervare combinată ${cod} creată: ${ids.map((id, i) => `[[rez:${id}|${rz[i].eticheta} · ${rz[i].data_checkin} → ${rz[i].data_checkout}]]`).join(' + ')}`, undo: { tip: 'creare_multe', ids } }
  }
  // rezervare temporară (Update 316): intră în blocările calendarului ca „ținută temporar” și expiră singură după N ore
  if (c.actiune === 'temporar') {
    const { data: s0 } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MENTENANTA).maybeSingle()
    const lista = parseMentenanta(s0?.valoare)
    const expira = new Date(Date.now() + Number(p.ore) * 3600000)
    const m: Mentenanta = { id: `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, apt: p.apt, de_la: p.de_la, pana_la: p.pana_la, nota: p.nota || '', creat_la: new Date().toISOString(), rezolvata_la: null,
      tip: 'temporar', expira_la: expira.toISOString(), client: p.client || '', telefon: p.telefon || '', pret: p.pret || null, persoane: p.persoane || null, moneda: p.moneda || 'RON' }
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_MENTENANTA, valoare: JSON.stringify([...lista, m]) }, { onConflict: 'cheie' })
    if (error) throw new Error(error.message)
    return { text: `perioada e ținută până ${expira.toLocaleDateString('ro-RO', { weekday: 'short', day: 'numeric', month: 'short' })} la ${expira.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}, apoi se eliberează singură (o transformi în rezervare din Calendar → „Fă rezervarea”)`, undo: { tip: 'temporar', id: m.id } }
  }
  if (c.actiune === 'task') {
    const { data, error } = await supabase.from('taskuri').insert({ ...p, status: 'de_facut', impact_score: 5, effort_score: 5, priority_score: 5 }).select('id').single()
    if (error) throw new Error(error.message)
    return { text: `task creat: „${p.titlu}”`, undo: { tip: 'task', id: data.id } }
  }
  if (c.actiune === 'eliberare') {
    const { ora, viitor, prev } = await marcheazaEliberat(p.apartament_id, p.nota || '', p.data, p.ora || null)
    return { text: viitor ? `${p.nota} marcat în Curățenie: oaspeții pleacă la ${ora}` : `${p.nota} marcat eliberat în Curățenie (${ora})`, undo: { tip: 'eliberare', apartament_id: p.apartament_id, data: p.data, prev } }
  }
  // actiuni pe o rezervare existenta: incarcam randul complet + apartamentele si salvam ca formularul
  const [{ data: r, error: e1 }, apts] = await Promise.all([supabase.from('rezervari').select(SELECT_REZERVARE).eq('id', c.rezervare_id).single(), incarcaApts()])
  if (e1 || !r) throw new Error('Rezervarea nu mai există')
  if (c.actiune === 'anulare') {
    const prev = { status_rezervare: r.status_rezervare, observatii: r.observatii }
    const obs = [r.observatii, `Anulată de Asistent${p.motiv ? ': ' + p.motiv : ''} (${new Date().toLocaleDateString('ro-RO')})`].filter(Boolean).join('\n')
    const { error } = await supabase.from('rezervari').update({ status_rezervare: 'anulata', observatii: obs }).setHeader('x-sursa', 'asistent').eq('id', r.id)
    if (error) throw new Error(error.message)
    return { text: `rezervare anulată [[rez:${r.id}|${r.nume_client}]]`, undo: { tip: 'camp', id: r.id, prev } }
  }
  if (c.actiune === 'mutare') {
    if (!fortat) { const ov = await ocupat(p.apartament_id, p.data_checkin, p.data_checkout, r.id); if (ov.length) throw new Error('Destinația s-a ocupat între timp: ' + ov.map((o: any) => o.nume_client).join(', ')) }
    const prev = { apartament_id: r.apartament_id, data_checkin: r.data_checkin, data_checkout: r.data_checkout }
    let ed: any = { ...r }
    if (p.apartament_id !== r.apartament_id) ed = cuApartament(ed, p.apartament_id, apts)
    ed.data_checkin = p.data_checkin; ed.data_checkout = p.data_checkout
    const err = await salveazaRezervare(ed, apts)
    if (err) throw new Error(err)
    return { text: `rezervare mutată [[rez:${r.id}|${r.nume_client} · ${p.data_checkin} → ${p.data_checkout}]]`, undo: { tip: 'mutare', id: r.id, prev } }
  }
  if (c.actiune === 'modificare') {
    const prev: any = {}
    for (const k of Object.keys(p)) prev[k] = r[k] ?? null
    const err = await salveazaRezervare({ ...r, ...p }, apts)
    if (err) throw new Error(err)
    return { text: `rezervare modificată [[rez:${r.id}|${r.nume_client}]]`, undo: { tip: 'camp_complet', id: r.id, prev } }
  }
  throw new Error('Acțiune necunoscută')
}

async function anuleazaActiune(u: any) {
  if (u.tip === 'plata_facturi') { for (const x of u.prev || []) { const { error } = await supabase.from('cheltuieli').update({ status: x.status, data_plata: x.data_plata }).eq('id', x.id); if (error) throw new Error(error.message) } return }
  if (u.tip === 'factura_noua') { const { error } = await supabase.from('cheltuieli').delete().eq('id', u.id); if (error) throw new Error(error.message); return }
  if (u.tip === 'factura_legata') { const { error } = await supabase.from('cheltuieli').update(u.prev).eq('id', u.id); if (error) throw new Error(error.message); return }
  if (u.tip === 'creare') {
    const { error } = await supabase.from('rezervari').update({ status_rezervare: 'anulata', observatii: 'Creată din greșeală de Asistent — anulată' }).setHeader('x-sursa', 'asistent').eq('id', u.id)
    if (error) throw new Error(error.message)
    return
  }
  if (u.tip === 'creare_multe') {
    const { error } = await supabase.from('rezervari').update({ status_rezervare: 'anulata', observatii: 'Creată din greșeală de Asistent — anulată' }).setHeader('x-sursa', 'asistent').in('id', u.ids || [])
    if (error) throw new Error(error.message)
    return
  }
  if (u.tip === 'eliberare') { await anuleazaEliberat(u.apartament_id, u.data, u.prev); return }
  if (u.tip === 'temporar') {
    const { data: s0 } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MENTENANTA).maybeSingle()
    const lista = parseMentenanta(s0?.valoare).map(x => x.id === u.id ? { ...x, rezolvata_la: new Date().toISOString() } : x)
    const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_MENTENANTA, valoare: JSON.stringify(lista) }, { onConflict: 'cheie' })
    if (error) throw new Error(error.message)
    return
  }
  if (u.tip === 'task') { const { error } = await supabase.from('taskuri').delete().eq('id', u.id); if (error) throw new Error(error.message); return }
  if (u.tip === 'camp') { const { error } = await supabase.from('rezervari').update(u.prev).setHeader('x-sursa', 'asistent').eq('id', u.id); if (error) throw new Error(error.message); return }
  const [{ data: r }, apts] = await Promise.all([supabase.from('rezervari').select(SELECT_REZERVARE).eq('id', u.id).single(), incarcaApts()])
  if (!r) throw new Error('Rezervarea nu mai există')
  let ed: any = { ...r, ...u.prev }
  if (u.tip === 'mutare' && u.prev.apartament_id !== r.apartament_id) ed = { ...cuApartament(r, u.prev.apartament_id, apts), data_checkin: u.prev.data_checkin, data_checkout: u.prev.data_checkout }
  const err = await salveazaRezervare(ed, apts)
  if (err) throw new Error(err)
}

// Buton de copiere (cerut direct: „să avem funcția de copy atunci când cerem link-uri sau alte informații”)
function Copiaza({ v, eticheta, mic }: { v: string; eticheta?: ReactNode; mic?: boolean }) {
  const [ok, setOk] = useState(false)
  const copiaza = () => {
    const gata = () => { setOk(true); setTimeout(() => setOk(false), 1500) }
    navigator.clipboard.writeText(v).then(gata).catch(() => {
      try { const ta = document.createElement('textarea'); ta.value = v; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); gata() } catch {}
    })
  }
  if (mic) return <button onClick={copiaza} title="Copiază" data-copiaza={v} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, margin: '0 2px', padding: '1px 7px', borderRadius: 6, border: `1px solid ${ok ? 'rgba(74,222,128,0.45)' : 'rgba(124,155,255,0.3)'}`, background: ok ? 'rgba(74,222,128,0.12)' : 'rgba(124,155,255,0.1)', color: ok ? '#4ADE80' : '#A5B4FC', fontSize: 11, fontWeight: 700, cursor: 'pointer', verticalAlign: 'baseline' }}>{ok ? <Check size={11} /> : <Copy size={11} />}{ok ? 'Copiat' : (eticheta ?? 'Copiază')}</button>
  return <button onClick={copiaza} title="Copiază" data-copiaza={v} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', margin: '2px 2px', padding: '3px 9px', borderRadius: 8, border: `1px solid ${ok ? 'rgba(74,222,128,0.45)' : 'rgba(124,155,255,0.3)'}`, background: ok ? 'rgba(74,222,128,0.1)' : 'rgba(124,155,255,0.08)', color: ok ? '#4ADE80' : '#E0E7FF', fontSize: 12.5, fontWeight: 600, fontFamily: 'ui-monospace,Menlo,monospace', cursor: 'pointer', verticalAlign: 'baseline', textAlign: 'left', wordBreak: 'break-all' }}>
    <span>{eticheta ?? v}</span>{ok ? <Check size={12} style={{ flexShrink: 0 }} /> : <Copy size={12} style={{ flexShrink: 0, opacity: 0.7 }} />}
  </button>
}

// ── text: **bold**, liste, [[rez:ID|eticheta]] -> buton care deschide rezervarea; linkuri si `valori` -> buton Copiază ──
// notele din chat: reamintirile și facturile au alte culori, discrete (Update 316, cerut direct: „să avem alte culori la
// reamintire și facturi, dar nu accentuat, doar să fie alte culori”); restul ca înainte
function tonNota(t: string): { bg: string; c: string; bord?: string } {
  const x = String(t || '').trimStart()
  if (x.startsWith('⏰')) return { bg: 'rgba(251,191,36,0.07)', c: '#EEDDB0', bord: 'rgba(251,191,36,0.16)' }
  if (x.startsWith('📄') || x.startsWith('🧾')) return { bg: 'rgba(45,212,191,0.07)', c: '#BDE8E0', bord: 'rgba(45,212,191,0.16)' }
  return { bg: 'rgba(124,155,255,0.08)', c: '#C7D2FE' }
}

function Text({ t, onRez }: { t: string; onRez: (id: string) => void }) {
  const linii = t.split('\n')
  const inline = (s: string, k: number): ReactNode[] => {
    const out: ReactNode[] = []
    const re = /\[\[rez:([0-9a-f-]{8,})\|([^\]]+)\]\]|\*\*([^*]+)\*\*|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"„”])/gi
    let last = 0, m: RegExpExecArray | null, i = 0
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index))
      if (m[1]) { const id = m[1]; out.push(<button key={`${k}-${i++}`} onClick={() => onRez(id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, margin: '1px 2px', padding: '1px 8px', borderRadius: 7, border: '1px solid rgba(77,163,255,0.35)', background: 'rgba(77,163,255,0.12)', color: '#7BC8FF', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', verticalAlign: 'baseline' }}>↗ {m[2]}</button>) }
      else if (m[3] != null) out.push(<b key={`${k}-${i++}`} style={{ color: '#FFFFFF' }}>{m[3]}</b>)
      else if (m[4] != null) out.push(<Copiaza key={`${k}-${i++}`} v={m[4]} />)
      else { const url = m[6] || m[7]; out.push(<span key={`${k}-${i++}`} style={{ display: 'inline' }}><a href={url} target="_blank" rel="noreferrer" style={{ color: '#7BC8FF', textDecoration: 'underline', wordBreak: 'break-all' }}>{m[5] || url}</a><Copiaza v={url} mic /></span>) }
      last = re.lastIndex
    }
    if (last < s.length) out.push(s.slice(last))
    return out
  }
  return <>{linii.map((l, k) => {
    const li = /^\s*([-•*]|\d+\.)\s+/.exec(l)
    if (!l.trim()) return <div key={k} style={{ height: 6 }} />
    return li
      ? <div key={k} style={{ display: 'flex', gap: 7, paddingLeft: 2 }}><span style={{ color: '#7C9BFF', flexShrink: 0 }}>{/\d/.test(li[1]) ? li[1] : '•'}</span><span>{inline(l.slice(li[0].length), k)}</span></div>
      : <div key={k}>{inline(l.replace(/^#+\s*/, ''), k)}</div>
  })}</>
}

const ICON: Record<string, any> = { plata_facturi: Wallet, factura_noua: Receipt, creare: CalendarPlus, creare_combinata: CalendarPlus, anulare: Ban, mutare: MoveRight, modificare: Pencil, task: ListTodo, eliberare: DoorOpen, temporar: Clock }

export default function Agent() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [ctx, setCtx] = useState<Ctx>(null)
  const [rezDeschisa, setRezDeschisa] = useState<string | null>(null)
  const [confId, setConfId] = useState<string | null>(null)
  const [eroarePoza, setEroarePoza] = useState<Record<string, string>>({})
  // poza de confirmare copiata direct (Promise in ClipboardItem, pornit sincron din click - asa merge si in Safari)
  function copiazaPozaConfirmare(rezervareId: string, k: string) {
    setEroarePoza(e => ({ ...e, [k]: '' }))
    try {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': pozaConfirmareRapida(rezervareId) })])
        .then(() => { setCopiatK('poza-' + k); setTimeout(() => setCopiatK(x => x === 'poza-' + k ? null : x), 2600) })
        .catch(() => setEroarePoza(e => ({ ...e, [k]: 'Browserul n-a permis copierea — apasă „Deschide confirmarea” și „Copiază poza” de acolo.' })))
    } catch { setEroarePoza(e => ({ ...e, [k]: 'Browserul n-a permis copierea — apasă „Deschide confirmarea”.' })) }
  }
  const [jurnal, setJurnal] = useState<Jurnal[] | null>(null)
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [copiatK, setCopiatK] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const recRef = useRef<any>(null)
  const inpRef = useRef<HTMLTextAreaElement>(null)
  // fereastra si campul de text se pot trage mai mari (cerut direct: „sa putem sa o tragem, atat zona de adaugat text cat si
  // restul cadranului”) - marimea ramane salvata in browser; dublu-clic pe maner = marimea initiala
  const panelRef = useRef<HTMLDivElement>(null)
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null)
  const [inpH, setInpH] = useState<number | null>(null)
  useEffect(() => { try { const d = JSON.parse(localStorage.getItem(CHEIE_DIM) || 'null'); if (d?.w && d?.h) setDim(d); const h = Number(localStorage.getItem(CHEIE_INP_H)); if (h > 0) setInpH(h) } catch {} }, [])
  const limDim = (w: number, h: number) => ({ w: Math.round(Math.max(340, Math.min(w, window.innerWidth - 48))), h: Math.round(Math.max(380, Math.min(h, window.innerHeight - 110))) })
  function trageFereastra(e: React.PointerEvent, ax: 'x' | 'y' | 'xy') {
    const r = panelRef.current?.getBoundingClientRect(); if (!r) return
    e.preventDefault(); const x0 = e.clientX, y0 = e.clientY; let ult = { w: r.width, h: r.height }
    const mv = (ev: PointerEvent) => { ult = limDim(ax === 'y' ? r.width : r.width + x0 - ev.clientX, ax === 'x' ? r.height : r.height + y0 - ev.clientY); setDim(ult) }
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); try { localStorage.setItem(CHEIE_DIM, JSON.stringify(ult)) } catch {} }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up)
  }
  function trageText(e: React.PointerEvent) {
    const ta = inpRef.current; if (!ta) return
    e.preventDefault(); const y0 = e.clientY, h0 = ta.getBoundingClientRect().height; let ult = h0
    const max = () => Math.max(80, (panelRef.current?.getBoundingClientRect().height || 600) * 0.65)
    const mv = (ev: PointerEvent) => { ult = Math.round(Math.max(40, Math.min(h0 + y0 - ev.clientY, max()))); setInpH(ult) }
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); try { localStorage.setItem(CHEIE_INP_H, String(ult)) } catch {} }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up)
  }
  function marimeInitiala() { setDim(null); try { localStorage.removeItem(CHEIE_DIM) } catch {} }
  function textInitial() { setInpH(null); try { localStorage.removeItem(CHEIE_INP_H) } catch {} }
  // campul de text creste singur cu continutul (pana la 160 px) cat timp nu i-ai tras tu inaltimea
  useEffect(() => { const ta = inpRef.current; if (!ta) return; if (inpH) { ta.style.height = inpH + 'px'; return } ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 160) + 'px' }, [input, inpH, open, jurnal])
  // capturi atasate la mesaj (cerut direct: „să putem adăuga poze din clipboard, chiar mai multe, și să facă rezervarea direct”):
  // lipite (Cmd+V) in campul de text sau alese cu 📎 - Airbnb / Booking / buletin; se trimit la AI odata cu mesajul
  const [atasate, setAtasate] = useState<Captura[]>([])
  // modul Facturi: fisierele (PDF / poze) atasate se citesc ca facturi, nu ca rezervari
  const [mod, setMod] = useState<Mod>('general')
  const [fisiereFact, setFisiereFact] = useState<{ file: File; url: string }[]>([])
  const [pasIncarcare, setPasIncarcare] = useState('')
  const [aptsFact, setAptsFact] = useState<Apartament[]>([])
  useEffect(() => { if (open && mod === 'facturi' && !aptsFact.length) incarcaApts().then(l => setAptsFact(l.sort((a, b) => String(a.nota || a.nume).localeCompare(String(b.nota || b.nume))))).catch(() => {}) }, [open, mod, aptsFact.length])
  function schimbaMod(m: Mod) {
    if (m === mod) return
    try { localStorage.setItem(CHEIE_MOD, m) } catch {}
    let v: Msg[] = []; try { const x = JSON.parse(localStorage.getItem(cheieConv(m)) || '[]'); if (Array.isArray(x)) v = x } catch {}
    setMod(m); setMsgs(v); setJurnal(null); setAtasate([]); setFisiereFact([])
  }
  function adaugaFisiereFact(files: File[]) {
    const ok = files.filter(f => (f.type || '').startsWith('image/') || f.type === 'application/pdf' || /\.(pdf|jpe?g|png|webp|heic)$/i.test(f.name || ''))
    setFisiereFact(a => [...a, ...ok.map(file => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_FACTURI))
  }
  const [pregatesc, setPregatesc] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  async function adaugaImagini(files: (File | Blob)[]) {
    if (mod === 'facturi') { adaugaFisiereFact(files as File[]); return }
    const img = files.filter(f => (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test((f as File).name || ''))
    if (!img.length) return
    setPregatesc(true)
    try {
      const loc = Math.max(0, MAX_CAPTURI - atasate.length)
      const noi = await Promise.all(img.slice(0, loc).map(pregatesteCaptura))
      setAtasate(a => [...a, ...noi].slice(0, MAX_CAPTURI))
    } finally { setPregatesc(false) }
  }

  // „gata” e stare (nu ref): salvarea de mai jos asteapta randarea cu modul + conversatia incarcate - altfel prima rulare
  // ar scrie conversatia goala peste cea a modului General cand ultimul mod folosit a fost Facturi
  const [convGata, setConvGata] = useState(false)
  useEffect(() => {
    let m: Mod = 'general'; try { if (localStorage.getItem(CHEIE_MOD) === 'facturi') m = 'facturi' } catch {}
    try { const v = JSON.parse(localStorage.getItem(cheieConv(m)) || '[]'); if (Array.isArray(v)) setMsgs(v) } catch {}
    setMod(m); setConvGata(true)
  }, [])
  // mesajele „din oficiu” (reamintiri programate, încasările zilei - setari „agent_inbox”, scrise de cron): punct roșu pe
  // buton cât timp sunt necitite; la deschidere intră în conversație, o singură dată pe dispozitiv
  const [inboxNou, setInboxNou] = useState<{ id: string; text: string; la: string }[]>([])
  useEffect(() => {
    let viu = true
    const verifica = () => Promise.resolve(supabase.from('setari').select('valoare').eq('cheie', 'agent_inbox').maybeSingle()).then(({ data }) => {
      let l: any[] = []; try { const v = JSON.parse(data?.valoare || '[]'); if (Array.isArray(v)) l = v } catch {}
      let vazute: string[] = []; try { vazute = JSON.parse(localStorage.getItem(CHEIE_INBOX_VAZUT) || '[]') } catch {}
      // pe un dispozitiv nou nu umple conversatia cu tot istoricul: doar ultimele 3 zile
      const prag = Date.now() - 3 * 86400000
      if (viu) setInboxNou(l.filter(m => m?.id && !vazute.includes(m.id) && new Date(m.la).getTime() > prag))
    }).catch(() => {})
    verifica(); const opreste = verificaPeriodic(verifica, 10 * 60 * 1000)
    return () => { viu = false; opreste() }
  }, [])
  useEffect(() => {
    if (!open || !inboxNou.length) return
    setMsgs(m => [...m, ...inboxNou.map(x => ({ role: 'assistant' as const, content: x.text, ts: new Date(x.la).getTime() || Date.now(), nota: true }))])
    try { const v = JSON.parse(localStorage.getItem(CHEIE_INBOX_VAZUT) || '[]'); localStorage.setItem(CHEIE_INBOX_VAZUT, JSON.stringify([...(Array.isArray(v) ? v : []), ...inboxNou.map(x => x.id)].slice(-200))) } catch {}
    setInboxNou([])
  }, [open, inboxNou])
  useEffect(() => { if (convGata) try { localStorage.setItem(cheieConv(mod), JSON.stringify(msgs.slice(-60))) } catch {} }, [msgs, mod, convGata])
  useEffect(() => { if (open) setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60) }, [msgs, open, loading])
  // contextul: ultima rezervare deschisa pe ecran (formular / calendar) - trimis de RezervareModal si Calendar
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.rezervare_id) setCtx(d) }
    window.addEventListener('agent:context', h)
    const deschide = (e: Event) => { setOpen(true); const t = (e as CustomEvent).detail?.text; if (t) setTimeout(() => trimite(t), 50) }
    window.addEventListener('agent:deschide', deschide)
    return () => { window.removeEventListener('agent:context', h); window.removeEventListener('agent:deschide', deschide) }
  })

  async function trimite(text?: string) {
    const imgs = text == null && mod === 'general' ? atasate : []
    const fis = text == null && mod === 'facturi' ? fisiereFact : []
    const t = ((text ?? input).trim()) || (imgs.length ? 'Procesează capturile atașate (rezervare nouă din Airbnb / Booking / buletin, sau mesajul unui oaspete că pleacă)' : fis.length ? `Adaugă ${fis.length === 1 ? 'factura atașată' : 'facturile atașate'}` : '')
    if (!t || loading || pregatesc) return
    setInput(''); setAtasate([]); setFisiereFact([])
    const mini = imgs.length ? (await Promise.all(imgs.map(c => miniatura(c)))).filter(Boolean) : undefined
    setLoading(true)
    let facturiNoi: FacturaAtasata[] | undefined
    if (fis.length) {
      // intai fisierele: citite + urcate in „Facturi”; abia apoi intrebarea catre Asistent (cu datele citite)
      setMsgs(m => [...m, { role: 'user', content: t, ts: Date.now(), facturi: fis.map(f => ({ nume_fisier: f.file.name, fisier_url: null })) }])
      const apts = aptsFact.length ? aptsFact : await incarcaApts()
      facturiNoi = []
      for (let i = 0; i < fis.length; i++) { setPasIncarcare(`Citesc factura ${fis.length > 1 ? `${i + 1}/${fis.length} ` : ''}„${fis[i].file.name}”…`); facturiNoi.push(await citesteFactura(fis[i].file, apts)) }
      setPasIncarcare('')
    }
    // pe modul Facturi, pozele atașate merg și ca imagini la Asistent (raportat direct: buletinul atașat pe Facturi era citit doar
    // ca factură, Asistentul nu-l vedea și propunea rezervarea cu „client necunoscut”) - așa citește numele din buletin / captură
    const imgsFact = fis.length ? (await Promise.all(fis.filter(f => !(f.file.type === 'application/pdf' || /\.pdf$/i.test(f.file.name))).slice(0, MAX_CAPTURI).map(f => pregatesteCaptura(f.file).catch(() => null)))).filter((c): c is Captura => !!c) : []
    const nou: Msg[] = [...msgs, { role: 'user', content: t, ts: Date.now(), ...(mini?.length ? { imagini: mini } : {}), ...(facturiNoi ? { facturi: facturiNoi } : {}) }]
    setMsgs(nou)
    window.dispatchEvent(new CustomEvent('observator:eveniment', { detail: { tip: 'agent', tinta: t.slice(0, 300), detalii: { context: ctx?.rezervare_nume || null } } }))
    try {
      // istoricul pentru AI: textul + starea cardurilor (ca sa stie ce s-a confirmat / renuntat)
      // imaginile intregi pleaca doar cu mesajul curent; in istoric ramane doar mentiunea lor
      const mesaje = nou.map((m, i) => ({ role: m.role, content: m.content + (m.imagini?.length && i < nou.length - 1 ? `\n[a atașat ${m.imagini.length} capturi — deja citite]` : '') + (m.facturi?.length ? `\n[a atașat ${m.facturi.length === 1 ? 'factura' : m.facturi.length + ' facturi'}: ${m.facturi.map(f => f.nume_fisier).join(', ')}]` : '') + (m.acte?.length ? '\n' + m.acte.map(a => `[act citit și verificat de sistem (singura sursă pentru datele actului):\n${a}]`).join('\n') : '') + (m.cards?.length ? '\n' + m.cards.map(c => `[card ${c.tip}${c.actiune ? ' ' + c.actiune : ''}: ${c.titlu || ''} — ${c.stare || 'afișat'}${c.info ? ' · ' + c.info : ''}]`).join('\n') : '') }))
      const res = await fetch('/api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mesaje, context: { pagina: pathname, mod, ...(mod === 'general' && ctx ? ctx : {}) }, imagini: [...imgs, ...imgsFact].map(c => ({ base64Data: c.base64Data, mimeType: c.mimeType })),
        // toate facturile atasate in conversatie, in ordine (#1, #2…) - Asistentul le propune dupa numar
        facturi: mod === 'facturi' ? nou.flatMap((m, i) => (m.facturi || []).map(f => ({ ...f, trimisa_acum: i === nou.length - 1 }))) : [] }) })
      const j = await res.json()
      if (!j.ok) setMsgs(m => [...m, { role: 'assistant', content: '⚠ ' + (j.error || 'Eroare'), ts: Date.now(), nota: true }])
      else setMsgs(m => [...m, { role: 'assistant', content: j.reply || (j.cards?.length ? 'Ți-am pregătit mai jos:' : '…'), cards: (j.cards || []).map((c: Card) => c.tip === 'actiune' ? { ...c, stare: 'asteapta' } : c), ts: Date.now(), ...(Array.isArray(j.acte) && j.acte.length ? { acte: j.acte } : {}) }])
    } catch (e: any) {
      setMsgs(m => [...m, { role: 'assistant', content: '⚠ Nu am putut contacta asistentul: ' + e.message, ts: Date.now(), nota: true }])
    }
    setLoading(false)
  }

  const actualizeazaCard = (mi: number, ci: number, patch: Partial<Card>) => setMsgs(ms => ms.map((m, i) => i !== mi ? m : { ...m, cards: m.cards?.map((c, j) => j !== ci ? c : { ...c, ...patch }) }))

  async function confirma(mi: number, ci: number, fortat = false) {
    const c = msgs[mi].cards![ci]; const k = `${mi}-${ci}`
    setBusy(k)
    try {
      const { text, undo } = await executaCard(c, fortat)
      const jid = Math.random().toString(36).slice(2, 10)
      const j = await citesteJurnal()
      await scrieJurnal([{ id: jid, ts: Date.now(), actiune: c.actiune, titlu: c.titlu, descriere: c.actiune === 'factura_noua' ? text : (c.randuri || []).map((r: any[]) => `${r[0]}: ${r[1] ? r[1] + ' → ' : ''}${r[2]}`).join(' · '), undo }, ...j])
      actualizeazaCard(mi, ci, { stare: 'gata', info: text.replace(/\[\[rez:[^|]+\|([^\]]+)\]\]/g, '$1'), jurnalId: jid, ...(c.actiune === 'creare' && (undo as any)?.id ? { rezervareCreata: (undo as any).id } : c.actiune === 'creare_combinata' && (undo as AnyR)?.ids?.[0] ? { rezervareCreata: (undo as AnyR).ids[0] } : {}) })
      setMsgs(ms => [...ms, { role: 'assistant', content: `✓ Gata: ${text}.`, ts: Date.now(), nota: true }])
      // dupa plecare: recomandarea de a trimite mesajul de multumire (cerut direct: „când se setează check-out-ul făcut,
      // să apară și recomandarea să trimitem mesajul de mulțumire”) - acelasi text ca in „Mesaje de azi” → Mulțumiri
      if (c.actiune === 'eliberare') {
        const p = c.payload || {}, prenume = majuscule(String(p.nume || '').split(/\s+/)[0])
        const viitor = /pleacă la/.test(text)
        setMsgs(ms => [...ms, { role: 'assistant', ts: Date.now(),
          content: viitor ? `🙏 Recomand și mesajul de mulțumire pentru ${prenume || 'oaspete'} — trimite-l după ora ${p.ora}, când a plecat:` : `🙏 Recomand să-i trimiți și mesajul de mulțumire lui ${prenume || 'oaspete'}:`,
          cards: [{ tip: 'mesaj', titlu: `Mulțumire după plecare — ${p.nume || ''}${p.nota ? ' · ' + p.nota : ''}`, text: textMultumireImplicit(), telefon: p.telefon || null, rezervare_id: p.rezervare_id || null,
            idMesajZi: p.checkout_azi && p.rezervare_id ? 'mul-' + p.rezervare_id : null,
            // cererea de recenzie e optionala: o adaugi doar daca oaspetele a reactionat bine
            recenzie: { nume: p.nume || '', nota: p.nota || '', telefon: p.telefon || null, rezervare_id: p.rezervare_id || null, idMesajZi: p.checkout_azi && p.rezervare_id ? 'rec-' + p.rezervare_id : null } }] }])
      }
      window.dispatchEvent(new CustomEvent('rezervari:modificate'))
    } catch (e: any) {
      actualizeazaCard(mi, ci, { stare: 'eroare', info: e.message, ...(e.blocat ? { blocat: true } : {}) })
    }
    setBusy(null)
  }

  // lista de facturi cu bife: „Marchează plătite” direct din card (cu „Anulează” dupa)
  async function platesteDinLista(mi: number, ci: number) {
    const c = msgs[mi].cards![ci], sel: string[] = c.sel || []
    if (!sel.length) return
    const k = `${mi}-${ci}`; setBusy(k)
    try {
      const { text, undo } = await marcheazaPlatite(sel, aziRo())
      const jid = Math.random().toString(36).slice(2, 10)
      const ales = (c.items || []).filter((x: any) => sel.includes(x.id))
      const j = await citesteJurnal()
      await scrieJurnal([{ id: jid, ts: Date.now(), actiune: 'plata_facturi', titlu: 'Facturi marcate plătite', descriere: ales.map((x: any) => `${x.ce} ${lei(x.valoare)} lei`).join(' · '), undo }, ...j])
      actualizeazaCard(mi, ci, { platite: [...(c.platite || []), ...sel], sel: [], jurnalIds: [...(c.jurnalIds || []), jid], undos: [...(c.undos || []), undo], eroare: null })
      setMsgs(ms => [...ms, { role: 'assistant', content: `✓ Gata: ${text}: ${ales.map((x: any) => x.ce).join(', ')}.`, ts: Date.now(), nota: true }])
    } catch (e: any) { actualizeazaCard(mi, ci, { eroare: e.message }) }
    setBusy(null)
  }
  async function anuleazaListaPlata(mi: number, ci: number) {
    // datele de anulare sunt tinute in card (nu depinde de jurnal); jurnalul doar se marcheaza „anulat”
    const c = msgs[mi].cards![ci], ids: string[] = c.jurnalIds || [], undos: any[] = c.undos || []
    const k = `${mi}-${ci}`; setBusy(k)
    try {
      for (const u of undos) await anuleazaActiune(u)
      const j = await citesteJurnal()
      if (j.some(x => ids.includes(x.id))) await scrieJurnal(j.map(x => ids.includes(x.id) ? { ...x, anulat: true } : x))
      // doar cele marcate aici revin la „de plată” (cardul „Deja în sistem” vine cu cele deja plătite bifate)
      const scoase = undos.flatMap((u: any) => (u.prev || []).map((x: any) => x.id))
      actualizeazaCard(mi, ci, { platite: (c.platite || []).filter((id: string) => !scoase.includes(id)), jurnalIds: [], undos: [], eroare: null })
      setMsgs(ms => [...ms, { role: 'assistant', content: '↺ Am readus facturile la „de plată”.', ts: Date.now(), nota: true }])
    } catch (e: any) { actualizeazaCard(mi, ci, { eroare: e.message }) }
    setBusy(null)
  }

  function cardFacturi(c: Card, mi: number, ci: number) {
    const k = `${mi}-${ci}`, sel: string[] = c.sel || [], platite: string[] = c.platite || [], azi = aziRo()
    const items: any[] = c.items || []
    const deSel = items.filter(x => !platite.includes(x.id))
    const totalSel = items.filter(x => sel.includes(x.id)).reduce((s, x) => s + Number(x.valoare), 0)
    const comuta = (id: string) => actualizeazaCard(mi, ci, { sel: sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id] })
    const grupe = c.dublura ? [{ t: '', f: () => true, cul: 'rgba(186,214,255,0.7)' }] : [
      { t: 'Restante', f: (x: any) => x.scadenta && x.scadenta < azi, cul: '#F87171' },
      { t: 'Scad în 7 zile', f: (x: any) => x.scadenta >= azi && x.zile != null && x.zile <= 7, cul: '#FCD34D' },
      { t: 'Mai târziu', f: (x: any) => x.zile == null || x.zile > 7, cul: 'rgba(159,215,255,0.6)' },
    ]
    return (
      <div key={ci} data-card-facturi data-dublura={c.dublura ? '1' : undefined} style={{ marginTop: 8, borderRadius: 14, border: `1px solid ${c.dublura ? 'rgba(245,158,11,0.5)' : 'rgba(159,215,255,0.18)'}`, background: 'rgba(14,27,48,0.85)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', borderBottom: '1px solid rgba(159,215,255,0.08)' }}>
          {c.dublura ? <AlertTriangle size={15} color="#FCD34D" /> : <Receipt size={15} color="#7BC8FF" />}<span style={{ fontSize: 13, fontWeight: 800, color: c.dublura ? '#FCD34D' : '#FFFFFF', flex: 1 }}>{c.titlu}</span>
          {!c.dublura && <span style={{ fontSize: 11.5, fontWeight: 700, color: 'rgba(186,214,255,0.7)' }}>{deSel.length} · {lei(deSel.reduce((s, x) => s + Number(x.valoare), 0))} lei</span>}
        </div>
        <div style={{ maxHeight: 320, overflowY: 'auto', padding: '4px 0' }}>
          {grupe.map(g => { const l = items.filter(g.f); if (!l.length) return null
            return <div key={g.t}>
              {g.t && <div style={{ padding: '6px 12px 2px', fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: g.cul }}>{g.t} · {l.length}</div>}
              {l.map(x => { const pl = platite.includes(x.id), bif = sel.includes(x.id)
                return <label key={x.id} data-factura-rand={x.id} style={{ display: 'grid', gridTemplateColumns: '18px 1fr auto', gap: 8, alignItems: 'center', padding: '5px 12px', cursor: pl ? 'default' : 'pointer', opacity: pl ? 0.55 : 1, background: bif ? 'rgba(74,222,128,0.07)' : 'transparent' }}>
                  {pl ? <Check size={14} color="#4ADE80" /> : <input type="checkbox" checked={bif} onChange={() => comuta(x.id)} style={{ accentColor: '#22C55E', width: 14, height: 14, margin: 0 }} />}
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: '#E8F4FF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: pl ? 'line-through' : 'none' }}>{x.ce}</span>
                    <span style={{ fontSize: 11, color: pl ? '#4ADE80' : g.cul }}>{pl ? 'plătită' : c.dublura ? `de plată · scadența ${ziScurt(x.scadenta)}` : x.zile < 0 ? `scadența ${ziScurt(x.scadenta)} · de ${-x.zile} ${-x.zile === 1 ? 'zi' : 'zile'}` : x.zile === 0 ? 'scadența azi' : `scadența ${ziScurt(x.scadenta)}`}</span>
                    {x.fisier_url && <a href={x.fisier_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ marginLeft: 8, fontSize: 11, color: '#7BC8FF', textDecoration: 'none' }}><FileText size={10} style={{ verticalAlign: -1 }} /> factura</a>}
                  </span>
                  <span style={{ fontSize: 12.5, fontWeight: 800, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>{lei(x.valoare)} lei</span>
                </label> })}
            </div> })}
        </div>
        {c.eroare && <div style={{ padding: '0 12px 6px', fontSize: 12, color: '#F87171' }}>⚠ {c.eroare}</div>}
        {c.dublura && !deSel.length && !(c.jurnalIds || []).length ? <div style={{ padding: '7px 12px 10px', fontSize: 12, color: '#86EFAC', borderTop: '1px solid rgba(159,215,255,0.08)' }}>✓ E deja salvată și plătită — nu mai trebuie adăugată.</div> :
        <div style={{ display: 'flex', gap: 6, padding: '8px 12px 11px', borderTop: '1px solid rgba(159,215,255,0.08)', flexWrap: 'wrap' }}>
          <button data-marcheaza-platite disabled={!sel.length || busy === k} onClick={() => platesteDinLista(mi, ci)} style={{ ...btn(sel.length ? 'linear-gradient(135deg,#22C55E,#16A34A)' : 'rgba(255,255,255,0.04)', sel.length ? '#FFFFFF' : 'rgba(214,228,244,0.4)', 'transparent'), flex: 1, cursor: sel.length ? 'pointer' : 'default' }}>
            {busy === k ? <Loader2 size={13} className="ag-spin" /> : <Check size={14} />} {sel.length ? `Marchează plătite (${sel.length} · ${lei(totalSel)} lei)` : 'Bifează ce ai plătit'}</button>
          {deSel.length > 1 && <button onClick={() => actualizeazaCard(mi, ci, { sel: sel.length === deSel.length ? [] : deSel.map(x => x.id) })} style={btn('transparent', 'rgba(214,228,244,0.75)', 'rgba(159,215,255,0.2)')}>{sel.length === deSel.length ? 'Niciuna' : 'Toate'}</button>}
          {(c.jurnalIds || []).length > 0 && <button data-anuleaza-platite disabled={busy === k} onClick={() => anuleazaListaPlata(mi, ci)} style={btn('transparent', '#FCD34D', 'rgba(245,158,11,0.35)')}><RotateCcw size={12} /> Anulează</button>}
        </div>}
      </div>
    )
  }

  // campurile editabile ale unei facturi noi (apartament, suma, scadenta, stare) - inainte de „Confirmă”
  function campuriFactura(c: Card, mi: number, ci: number) {
    const p = c.payload || {}, poate = c.stare === 'asteapta' || c.stare === 'eroare'
    const set = (patch: any) => actualizeazaCard(mi, ci, { payload: { ...p, ...patch } })
    const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(159,215,255,0.2)', background: 'rgba(5,12,24,0.6)', color: '#E8F4FF', fontSize: 12.5, fontFamily: 'inherit', outline: 'none', colorScheme: 'dark' }
    const rand = (et: string, el: ReactNode) => <div style={{ display: 'grid', gridTemplateColumns: '78px 1fr', gap: 8, alignItems: 'center', fontSize: 12.5 }}><span style={{ color: 'rgba(159,215,255,0.5)' }}>{et}</span>{el}</div>
    const apt = aptsFact.find(a => a.id === p.apartament_id)
    if (!poate) return <>
      {rand('Apartament', <span style={{ color: '#E8F4FF', fontWeight: 600 }}>{apt ? `${apt.nota ? apt.nota + ' · ' : ''}${apt.nume}` : '—'}</span>)}
      {rand('Sumă', <span style={{ color: '#E8F4FF', fontWeight: 600 }}>{lei(Number(p.valoare) || 0)} lei</span>)}
      {rand('Stare', <span style={{ color: p.platita ? '#4ADE80' : '#FCD34D', fontWeight: 700 }}>{p.platita ? 'Plătită' : `De plată · scadența ${ziScurt(p.scadenta)}`}</span>)}
    </>
    return <div data-factura-campuri style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
      {rand('Apartament', <select data-factura-apt value={p.apartament_id || ''} onChange={e => set({ apartament_id: e.target.value })} style={{ ...inp, borderColor: p.apartament_id ? 'rgba(159,215,255,0.2)' : 'rgba(245,158,11,0.6)' }}>
        <option value="">— alege —</option>
        {aptsFact.map(a => <option key={a.id} value={a.id}>{a.nota ? a.nota + ' · ' : ''}{a.nume}{a.status && a.status !== 'activ' ? ' (inactiv)' : ''}</option>)}
      </select>)}
      {rand('Categorie', <select data-factura-cat value={p.categorie} onChange={e => set({ categorie: e.target.value })} style={inp}>{CATEGORII_FACTURA.map(k => <option key={k} value={k}>{k === 'eon_duo' ? ETICHETA_DUO : ETICHETA_CATEGORIE[k]}</option>)}</select>)}
      {rand('Sumă (lei)', <input data-factura-suma inputMode="decimal" value={String(p.valoare ?? '')} onChange={e => set({ valoare: e.target.value })} style={inp} />)}
      {rand('Scadența', <input data-factura-scadenta type="date" value={p.scadenta || ''} onChange={e => set({ scadenta: e.target.value })} style={inp} />)}
      {rand('Stare', <div style={{ display: 'flex', gap: 4 }}>
        {[[false, 'De plată', '#FCD34D'], [true, 'Plătită', '#4ADE80']].map(([v, l, cul]) => { const a = !!p.platita === v
          return <button key={String(v)} data-factura-stare={v ? 'platita' : 'de_plata'} onClick={() => set({ platita: v, data_plata: v ? (p.data_plata || aziRo()) : null })} style={{ flex: 1, padding: '5px 8px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${a ? cul : 'rgba(159,215,255,0.18)'}`, background: a ? `${cul}22` : 'transparent', color: a ? (cul as string) : 'rgba(214,228,244,0.65)' }}>{l as string}</button> })}
      </div>)}
      {p.platita && rand('Plătită pe', <input type="date" value={p.data_plata || ''} max={aziRo()} onChange={e => set({ data_plata: e.target.value })} style={inp} />)}
      {p.fisier_url && rand('Fișier', <a href={p.fisier_url} target="_blank" rel="noreferrer" style={{ color: '#7BC8FF', fontSize: 12.5, textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><FileText size={11} style={{ verticalAlign: -1 }} /> {p.nume_fisier || 'factura'}</a>)}
      {!p.platita && <div style={{ fontSize: 11.5, color: 'rgba(186,214,255,0.6)', lineHeight: 1.4 }}>⏰ Primești reamintire cu 3 zile înainte și în ziua scadenței, până o marchezi plătită.</div>}
    </div>
  }

  async function anuleaza(jid: string, mi?: number, ci?: number) {
    setBusy('u-' + jid)
    try {
      const j = await citesteJurnal(); const it = j.find(x => x.id === jid)
      if (!it) throw new Error('Acțiunea nu mai e în jurnal')
      if (it.anulat) throw new Error('Acțiunea a fost deja anulată')
      await anuleazaActiune(it.undo)
      const j2 = j.map(x => x.id === jid ? { ...x, anulat: true } : x)
      await scrieJurnal(j2); if (jurnal) setJurnal(j2)
      if (mi != null && ci != null) actualizeazaCard(mi, ci, { stare: 'anulat' })
      setMsgs(ms => [...ms, { role: 'assistant', content: `↺ Am anulat acțiunea: ${it.titlu} (${it.descriere.slice(0, 120)}).`, ts: Date.now(), nota: true }])
      window.dispatchEvent(new CustomEvent('rezervari:modificate'))
    } catch (e: any) {
      setMsgs(ms => [...ms, { role: 'assistant', content: '⚠ Nu am putut anula: ' + e.message, ts: Date.now(), nota: true }])
    }
    setBusy(null)
  }

  function voce() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) return
    if (listening) { recRef.current?.stop(); setListening(false); return }
    const r = new SR(); r.lang = 'ro-RO'; r.continuous = true; r.interimResults = true
    let fin = ''
    r.onresult = (e: any) => { let inter = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) fin += t + ' '; else inter = t } setInput(fin + inter) }
    r.onend = () => setListening(false)
    recRef.current = r; r.start(); setListening(true)
  }

  const btn = (bg: string, fg: string, br: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '7px 12px', borderRadius: 9, border: `1px solid ${br}`, background: bg, color: fg, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', textDecoration: 'none' })

  function cardActiune(c: Card, mi: number, ci: number) {
    const Ic = ICON[c.actiune] || Sparkles
    const k = `${mi}-${ci}`
    const culoare = c.actiune === 'anulare' ? '#F87171' : c.actiune === 'creare' || c.actiune === 'creare_combinata' ? '#4ADE80' : c.actiune === 'temporar' ? '#FCD34D' : '#7BC8FF'
    return (
      <div key={ci} style={{ marginTop: 8, borderRadius: 14, border: `1px solid ${c.stare === 'gata' ? 'rgba(74,222,128,0.4)' : 'rgba(159,215,255,0.18)'}`, background: 'rgba(14,27,48,0.85)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', borderBottom: '1px solid rgba(159,215,255,0.08)' }}>
          <Ic size={15} color={culoare} /><span style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', flex: 1 }}>{c.titlu}</span>
          {c.stare === 'gata' && <span style={{ fontSize: 11, fontWeight: 700, color: '#4ADE80' }}>✓ executat</span>}
          {c.stare === 'renuntat' && <span style={{ fontSize: 11, color: 'rgba(159,215,255,0.5)' }}>renunțat</span>}
          {c.stare === 'anulat' && <span style={{ fontSize: 11, fontWeight: 700, color: '#FCD34D' }}>↺ anulat</span>}
        </div>
        <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {c.actiune === 'factura_noua' && campuriFactura(c, mi, ci)}
          {(c.randuri || []).map((r: any[], i: number) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '78px 1fr', gap: 8, fontSize: 12.5 }}>
              <span style={{ color: 'rgba(159,215,255,0.5)' }}>{r[0]}</span>
              <span style={{ color: '#E8F4FF', fontWeight: 600 }}>{r[1] != null && <><s style={{ color: 'rgba(248,113,113,0.8)', fontWeight: 400 }}>{String(r[1])}</s> → </>}{String(r[2])}</span>
            </div>
          ))}
          {(c.avertismente || []).map((a: string, i: number) => <div key={i} style={{ display: 'flex', gap: 6, marginTop: 4, fontSize: 12, color: '#FCD34D', lineHeight: 1.4 }}><AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />{a}</div>)}
          {c.stare === 'eroare' && <div style={{ marginTop: 4, fontSize: 12, color: '#F87171' }}>⚠ {c.info}</div>}
        </div>
        {(c.stare === 'asteapta' || c.stare === 'eroare') && (
          <div style={{ display: 'flex', gap: 6, padding: '0 12px 11px' }}>
            {c.blocat
              ? <button disabled={busy === k} onClick={() => confirma(mi, ci, true)} style={{ ...btn('rgba(245,158,11,0.15)', '#FCD34D', 'rgba(245,158,11,0.45)'), flex: 1 }}>{busy === k ? <Loader2 size={13} className="ag-spin" /> : null} Confirmă oricum</button>
              : <button disabled={busy === k} onClick={() => confirma(mi, ci)} style={{ ...btn('linear-gradient(135deg,#22C55E,#16A34A)', '#FFFFFF', 'transparent'), flex: 1 }}>{busy === k ? <Loader2 size={13} className="ag-spin" /> : <Check size={14} />} Confirmă</button>}
            <button onClick={() => actualizeazaCard(mi, ci, { stare: 'renuntat' })} style={btn('transparent', 'rgba(214,228,244,0.7)', 'rgba(159,215,255,0.2)')}>Renunță</button>
          </div>
        )}
        {c.stare === 'gata' && (c.actiune === 'creare' || c.actiune === 'creare_combinata') && c.rezervareCreata && (
          <div data-confirmare-rapida style={{ display: 'flex', gap: 6, padding: '0 12px 8px', flexWrap: 'wrap' }}>
            <button data-copiaza-poza-confirmare onClick={() => copiazaPozaConfirmare(c.rezervareCreata, k)} style={{ ...btn('linear-gradient(135deg,#7C3AED,#2563EB)', '#FFFFFF', 'transparent'), flex: 1.4 }}>{copiatK === 'poza-' + k ? <Check size={13} /> : <Copy size={13} />} {copiatK === 'poza-' + k ? 'Poza copiată — lipește-o în WhatsApp' : 'Copiază poza de confirmare'}</button>
            <button onClick={() => setConfId(c.rezervareCreata)} style={{ ...btn('transparent', '#7DD3FC', 'rgba(56,189,248,0.35)'), flex: 1 }}>✦ Deschide confirmarea</button>
            {eroarePoza[k] && <div style={{ flexBasis: '100%', fontSize: 11.5, color: '#FCD34D' }}>{eroarePoza[k]}</div>}
          </div>
        )}
        {c.stare === 'gata' && c.jurnalId && (
          <div style={{ padding: '0 12px 11px' }}>
            <button disabled={busy === 'u-' + c.jurnalId} onClick={() => anuleaza(c.jurnalId!, mi, ci)} style={btn('transparent', '#FCD34D', 'rgba(245,158,11,0.35)')}><RotateCcw size={12} /> Anulează acțiunea</button>
          </div>
        )}
      </div>
    )
  }

  function cardMesaj(c: Card, mi: number, ci: number) {
    const k = `${mi}-${ci}`, copiat = copiatK === k
    const tel = String(c.telefon || '').replace(/[^0-9]/g, '')
    return (
      <div key={ci} style={{ marginTop: 8, borderRadius: 14, border: '1px solid rgba(37,211,102,0.3)', background: 'rgba(10,30,24,0.6)', padding: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#4ADE80', marginBottom: 6 }}>💬 {c.titlu}</div>
        {(String(c.idMesajZi || '').startsWith('mul-') || String(c.titlu || '').startsWith('Mulțumire')) && <div data-variante-multumire style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          {VARIANTE_MULTUMIRE.map(v => { const activ = c.text === v.text
            return <button key={v.k} data-varianta={v.k} onClick={() => { alegeVariantaMultumire(v.k); actualizeazaCard(mi, ci, { text: v.text }) }}
              style={{ padding: '3px 9px', borderRadius: 20, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', border: `1px solid ${activ ? '#4ADE80' : 'rgba(159,215,255,0.18)'}`, background: activ ? 'rgba(74,222,128,0.15)' : 'transparent', color: activ ? '#4ADE80' : 'rgba(214,228,244,0.7)' }}>{v.l}</button> })}
        </div>}
        <textarea value={c.text} onChange={e => actualizeazaCard(mi, ci, { text: e.target.value })} rows={Math.min(14, String(c.text).split('\n').length + 1)}
          style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: '8px 10px', borderRadius: 9, border: '1px solid rgba(159,215,255,0.12)', background: 'rgba(5,12,24,0.6)', color: '#E8F4FF', fontSize: 12.5, lineHeight: 1.5, fontFamily: 'inherit', outline: 'none' }} />
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button onClick={() => navigator.clipboard.writeText(c.text).then(() => { setCopiatK(k); setTimeout(() => setCopiatK(x => x === k ? null : x), 1800) }).catch(() => {})} style={{ ...btn('rgba(77,163,255,0.1)', '#7BC8FF', 'rgba(77,163,255,0.3)'), flex: 1 }}>{copiat ? <Check size={13} /> : <Copy size={13} />} {copiat ? 'Copiat' : 'Copiază'}</button>
          {tel.length >= 9 && <a href={`https://wa.me/${tel}?text=${encodeURIComponent(c.text)}`} target="_blank" rel="noreferrer" data-wa-mesaj
            // trimisa din Asistent -> bifata si in „Mesaje de azi” (nu mai apare de trimis acolo)
            onClick={() => { if (c.idMesajZi) marcheazaMesajZi(c.idMesajZi, 't').then(() => actualizeazaCard(mi, ci, { trimis: true })).catch(() => {}) }}
            style={{ ...btn('#25D366', '#03250F', 'transparent'), flex: 1.3 }}><MessageCircle size={13} /> Trimite pe WhatsApp</a>}
        </div>
        {c.recenzie && !c.recenzieAdaugata && <button data-adauga-recenzie onClick={() => {
            const r = c.recenzie; actualizeazaCard(mi, ci, { recenzieAdaugata: true })
            setMsgs(ms => [...ms, { role: 'assistant', ts: Date.now(), content: '⭐ Cererea de recenzie pe Facebook:', cards: [{ tip: 'mesaj', titlu: `Recenzie Facebook — ${r.nume}${r.nota ? ' · ' + r.nota : ''}`, text: MSG_RECENZIE_FB, telefon: r.telefon, rezervare_id: r.rezervare_id, idMesajZi: r.idMesajZi }] }])
          }} style={{ ...btn('rgba(96,165,250,0.1)', '#93C5FD', 'rgba(96,165,250,0.35)'), marginTop: 8, width: '100%' }}>⭐ Adaugă și cererea de recenzie pe Facebook</button>}
        {c.trimis && <div data-mesaj-trimis style={{ marginTop: 6, fontSize: 11.5, fontWeight: 700, color: '#4ADE80' }}>✓ Marcat trimis și în „Mesaje de azi”</div>}
        {!tel && <div style={{ marginTop: 6, fontSize: 11.5, color: '#FCD34D' }}>Rezervarea nu are telefon — copiază mesajul și trimite-l manual.</div>}
      </div>
    )
  }

  async function deschideJurnal() { setJurnal(await citesteJurnal()) }

  return (
    <>
      <style>{`.ag-spin{animation:spin 1s linear infinite} @keyframes agPulse{0%,100%{box-shadow:0 0 0 0 rgba(124,155,255,.45)}50%{box-shadow:0 0 0 10px rgba(124,155,255,0)}}
        .ag-panel{position:fixed;bottom:90px;right:24px;width:var(--ag-w,440px);height:var(--ag-h,min(680px,calc(100vh - 120px)));max-width:calc(100vw - 48px);max-height:calc(100vh - 110px);z-index:1001}
        .ag-tr{position:absolute;z-index:3;touch-action:none} .ag-tr-x{left:0;top:18px;bottom:18px;width:7px;cursor:ew-resize} .ag-tr-y{top:0;left:18px;right:18px;height:7px;cursor:ns-resize}
        .ag-tr-xy{left:0;top:0;width:18px;height:18px;cursor:nwse-resize} .ag-tr-xy::after{content:'';position:absolute;left:5px;top:5px;width:8px;height:8px;border-left:2px solid rgba(159,215,255,.45);border-top:2px solid rgba(159,215,255,.45);border-top-left-radius:3px}
        .ag-tr:hover::before{content:'';position:absolute;inset:0;background:rgba(124,155,255,.25)} .ag-tr-xy:hover::before{border-top-left-radius:20px}
        .ag-tt{height:10px;margin-bottom:-4px;display:grid;place-items:center;cursor:ns-resize;touch-action:none} .ag-tt span{width:38px;height:4px;border-radius:4px;background:rgba(159,215,255,.25)} .ag-tt:hover span{background:rgba(124,155,255,.7)}
        @media (max-width:640px){.ag-panel{inset:0;width:auto;height:auto;bottom:0;right:0;max-width:none;max-height:none;border-radius:0!important}.ag-tr{display:none}}`}</style>
      <button className="flot-ag" onClick={() => setOpen(o => !o)} title="Asistent AB Homes"
        style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 1000, width: 54, height: 54, borderRadius: '50%', border: 'none', cursor: 'pointer', display: 'grid', placeItems: 'center',
          background: 'linear-gradient(135deg,#2563EB,#7C3AED)', color: '#FFFFFF', boxShadow: '0 10px 30px rgba(37,99,235,0.45)', animation: open ? 'none' : 'agPulse 3s ease-in-out infinite' }}>
        {open ? <X size={22} /> : <Sparkles size={23} />}
        {!open && inboxNou.length > 0 && <span data-agent-inbox title={`${inboxNou.length} mesaj${inboxNou.length === 1 ? '' : 'e'} nou${inboxNou.length === 1 ? '' : 'i'}`} style={{ position: 'absolute', top: -3, right: -3, minWidth: 20, height: 20, padding: '0 5px', borderRadius: 999, background: '#EF4444', color: '#fff', fontSize: 11, fontWeight: 800, display: 'grid', placeItems: 'center', border: '2px solid #0A1322' }}>{inboxNou.length}</span>}
      </button>

      {open && (
        <div ref={panelRef} className="ag-panel" style={{ ...(dim ? { '--ag-w': dim.w + 'px', '--ag-h': dim.h + 'px' } as React.CSSProperties : {}), display: 'flex', flexDirection: 'column', borderRadius: 20, overflow: 'hidden', background: '#0A1322', border: '1px solid rgba(124,155,255,0.3)', boxShadow: '0 30px 80px rgba(0,0,0,0.55)' }}>
          <div className="ag-tr ag-tr-x" data-agent-trage="x" onPointerDown={e => trageFereastra(e, 'x')} onDoubleClick={marimeInitiala} title="Trage ca să lărgești fereastra · dublu-clic = mărimea inițială" />
          <div className="ag-tr ag-tr-y" data-agent-trage="y" onPointerDown={e => trageFereastra(e, 'y')} onDoubleClick={marimeInitiala} title="Trage ca să înalți fereastra · dublu-clic = mărimea inițială" />
          <div className="ag-tr ag-tr-xy" data-agent-trage="xy" onPointerDown={e => trageFereastra(e, 'xy')} onDoubleClick={marimeInitiala} title="Trage ca să mărești fereastra · dublu-clic = mărimea inițială" />
          {/* antet */}
          <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, background: 'linear-gradient(135deg,rgba(37,99,235,0.2),rgba(124,58,237,0.2))', borderBottom: '1px solid rgba(124,155,255,0.2)' }}>
            <div style={{ width: 34, height: 34, borderRadius: 11, display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg,#38BDF8,#8B5CF6)' }}><Sparkles size={17} color="#fff" /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>Asistent AB Homes</div>
              <div style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)' }}>{mod === 'facturi' ? 'facturi de plată, plăți, scadențe · acțiunile cer confirmare' : 'vede rezervările, disponibilitatea, mesajele · acțiunile cer confirmare'}</div>
            </div>
            <button onClick={deschideJurnal} title="Jurnal acțiuni" style={{ ...btn('transparent', 'rgba(214,228,244,0.75)', 'rgba(159,215,255,0.2)'), padding: 7 }}><History size={14} /></button>
            <button onClick={() => { if (msgs.length) setMsgs([]) }} title="Conversație nouă" style={{ ...btn('transparent', 'rgba(214,228,244,0.75)', 'rgba(159,215,255,0.2)'), padding: 7 }}><Trash2 size={14} /></button>
            <button onClick={() => setOpen(false)} title="Închide" style={{ ...btn('transparent', 'rgba(214,228,244,0.75)', 'rgba(159,215,255,0.2)'), padding: 7 }}><X size={14} /></button>
          </div>

          <PragZilnic />
          <div data-agent-moduri style={{ display: 'flex', gap: 4, padding: '7px 14px', borderBottom: '1px solid rgba(124,155,255,0.15)', background: 'rgba(10,19,34,0.9)' }}>
            {([['general', 'General', Sparkles], ['facturi', 'Facturi', Receipt]] as [Mod, string, any][]).map(([k, l, Ic]) => { const a = mod === k
              return <button key={k} data-agent-mod={k} aria-pressed={a} onClick={() => schimbaMod(k)} style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '6px 10px', borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
                border: `1px solid ${a ? 'rgba(124,155,255,0.55)' : 'rgba(159,215,255,0.14)'}`, background: a ? 'linear-gradient(135deg,rgba(37,99,235,0.35),rgba(124,58,237,0.35))' : 'transparent', color: a ? '#FFFFFF' : 'rgba(214,228,244,0.6)' }}><Ic size={13} /> {l}</button> })}
          </div>

          {ctx && mod === 'general' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', fontSize: 11.5, color: '#C4B5FD', background: 'rgba(139,92,246,0.08)', borderBottom: '1px solid rgba(139,92,246,0.15)' }}>
              <Pin size={12} /> <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Rezervarea de pe ecran: <b>{ctx.rezervare_nume || ctx.rezervare_id.slice(0, 8)}</b></span>
              <button onClick={() => setCtx(null)} title="Nu mai folosi această rezervare" style={{ border: 'none', background: 'none', color: 'rgba(196,181,253,0.7)', cursor: 'pointer', padding: 0 }}><X size={12} /></button>
            </div>
          )}

          {/* conversatie / jurnal */}
          <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {jurnal ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'rgba(186,214,255,0.7)' }}>Jurnal acțiuni</span>
                  <button onClick={() => setJurnal(null)} style={btn('transparent', '#7BC8FF', 'rgba(77,163,255,0.3)')}>← Înapoi la chat</button>
                </div>
                {jurnal.length === 0 && <div style={{ fontSize: 12.5, color: 'rgba(159,215,255,0.5)' }}>Nicio acțiune încă.</div>}
                {jurnal.map(it => (
                  <div key={it.id} style={{ padding: '9px 11px', borderRadius: 11, border: '1px solid rgba(159,215,255,0.12)', background: 'rgba(14,27,48,0.6)', opacity: it.anulat ? 0.55 : 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 800, color: '#FFFFFF', flex: 1 }}>{it.titlu}{it.anulat ? ' · anulată' : ''}</span>
                      <span style={{ fontSize: 10.5, color: 'rgba(159,215,255,0.45)' }}>{new Date(it.ts).toLocaleString('ro-RO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'rgba(214,228,244,0.7)', marginTop: 3, lineHeight: 1.45 }}>{it.descriere}</div>
                    {!it.anulat && <button disabled={busy === 'u-' + it.id} onClick={() => anuleaza(it.id)} style={{ ...btn('transparent', '#FCD34D', 'rgba(245,158,11,0.35)'), marginTop: 7, padding: '5px 10px', fontSize: 11.5 }}><RotateCcw size={11} /> Anulează acțiunea</button>}
                  </div>
                ))}
              </>
            ) : msgs.length === 0 && mod === 'facturi' ? (
              <div data-facturi-gol style={{ margin: 'auto 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF' }}>🧾 Facturi</div>
                <div style={{ fontSize: 12.5, color: 'rgba(186,214,255,0.65)', lineHeight: 1.5 }}>Îți spun ce ai de plătit și ce e restant, marchez plătite facturile pe care le bifezi sau mi le spui („am plătit gazul la HD02”) și salvez facturi noi: atașează-le cu 📎 (PDF sau poză) și spune-mi la ce apartament sunt și dacă sunt plătite. Pentru cele de plată primești reamintire la scadență.</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                  {SUGESTII_FACTURI.map(s => <button key={s} onClick={() => trimite(s)} style={{ ...btn('rgba(124,155,255,0.08)', '#C7D2FE', 'rgba(124,155,255,0.25)'), justifyContent: 'flex-start', fontWeight: 600 }}>{s}</button>)}
                  <button onClick={() => fileRef.current?.click()} style={{ ...btn('rgba(74,222,128,0.08)', '#86EFAC', 'rgba(74,222,128,0.3)'), justifyContent: 'flex-start', fontWeight: 600 }}><Paperclip size={13} /> Adaugă o factură (PDF sau poză)</button>
                </div>
              </div>
            ) : msgs.length === 0 ? (
              <div style={{ margin: 'auto 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF' }}>Salut! Cu ce te ajut?</div>
                <div style={{ fontSize: 12.5, color: 'rgba(186,214,255,0.65)', lineHeight: 1.5 }}>Pot să caut rezervări, să verific disponibilitatea, să fac / anulez / mut rezervări (cu confirmarea ta), să scriu mesaje pentru clienți și să-ți spun ce ai de făcut.</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                  {SUGESTII.map(s => <button key={s} onClick={() => trimite(s)} style={{ ...btn('rgba(124,155,255,0.08)', '#C7D2FE', 'rgba(124,155,255,0.25)'), justifyContent: 'flex-start', fontWeight: 600 }}>{s}</button>)}
                  {ctx && <button onClick={() => trimite('Ce trebuie să știu despre rezervarea asta și ce mesaj ar trebui să-i trimit clientului acum?')} style={{ ...btn('rgba(139,92,246,0.1)', '#C4B5FD', 'rgba(139,92,246,0.3)'), justifyContent: 'flex-start', fontWeight: 600 }}>📌 Ce fac cu rezervarea de pe ecran?</button>}
                </div>
              </div>
            ) : msgs.map((m, mi) => { const tn = m.nota ? tonNota(m.content) : null; return (
              <div key={mi} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'stretch', maxWidth: m.role === 'user' ? '85%' : '100%' }}>
                <div style={{ padding: m.role === 'user' ? '8px 12px' : m.nota ? '6px 10px' : '2px 0', borderRadius: 13, fontSize: m.nota ? 12 : 13.5, lineHeight: 1.55,
                  background: m.role === 'user' ? 'linear-gradient(135deg,#2563EB,#4F46E5)' : tn ? tn.bg : 'transparent', ...(tn?.bord ? { border: `1px solid ${tn.bord}` } : {}),
                  color: m.role === 'user' ? '#FFFFFF' : tn ? tn.c : 'rgba(232,244,255,0.92)', whiteSpace: m.role === 'user' ? 'pre-wrap' : undefined }}>
                  {m.role === 'user' && m.imagini?.length ? <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>{m.imagini.map((src, k) => <img key={k} src={src} alt="" style={{ width: 46, height: 64, objectFit: 'cover', objectPosition: 'top', borderRadius: 6, border: '1px solid rgba(255,255,255,0.35)' }} />)}</div> : null}
                  {m.role === 'user' && m.facturi?.length ? <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>{m.facturi.map((f, k) => <span key={k} data-factura-atasata title={f.eroare || ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 7, fontSize: 11.5, background: 'rgba(255,255,255,0.14)', border: `1px solid ${f.eroare ? 'rgba(248,113,113,0.7)' : 'rgba(255,255,255,0.3)'}`, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><FileText size={11} /> {f.nume_fisier}{f.eroare ? ' ⚠' : ''}</span>)}</div> : null}
                  {m.role === 'user' ? m.content : <Text t={m.content} onRez={setRezDeschisa} />}
                </div>
                {m.role === 'assistant' && !m.nota && m.content.length > 3 && <div style={{ marginTop: 4, opacity: 0.75 }}><Copiaza mic eticheta="Copiază tot" v={m.content.replace(/\[\[rez:[^|]+\|([^\]]+)\]\]/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1: $2')} /></div>}
                {(() => { // mai multe plecari dintr-o captura (lista WhatsApp) -> confirmate dintr-un click
                  const lista = (m.cards || []).map((c, ci) => ({ c, ci })).filter(x => x.c.actiune === 'eliberare' && x.c.stare === 'asteapta' && !x.c.blocat)
                  return lista.length >= 2 ? <button data-confirma-toate disabled={!!busy} onClick={async () => { for (const x of lista) await confirma(mi, x.ci) }} style={{ ...btn('linear-gradient(135deg,#22C55E,#16A34A)', '#FFFFFF', 'transparent'), marginTop: 8, width: '100%' }}>{busy ? <Loader2 size={13} className="ag-spin" /> : <Check size={14} />} Confirmă toate plecările ({lista.length})</button> : null
                })()}
                {m.cards?.map((c, ci) => c.tip === 'facturi' ? cardFacturi(c, mi, ci)
                  : c.tip === 'actiune' ? cardActiune(c, mi, ci)
                  : c.tip === 'mesaj' ? cardMesaj(c, mi, ci)
                  : c.tip === 'confirmare' ? <button key={ci} onClick={() => setConfId(c.rezervare_id)} style={{ ...btn('linear-gradient(135deg,rgba(37,99,235,0.2),rgba(124,58,237,0.2))', '#7DD3FC', 'rgba(56,189,248,0.4)'), marginTop: 8, width: '100%' }}>✦ Deschide confirmarea pentru {c.titlu} (poză / PDF)</button>
                  : null)}
              </div>
            ) })}
            {loading && <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'rgba(186,214,255,0.6)' }}><Loader2 size={14} className="ag-spin" /> {pasIncarcare || 'Mă uit în sistem…'}</div>}
            <div ref={endRef} />
          </div>

          {/* intrare */}
          {!jurnal && (
            <div style={{ borderTop: '1px solid rgba(124,155,255,0.15)' }}>
            <div className="ag-tt" data-agent-trage-text onPointerDown={trageText} onDoubleClick={textInitial} title="Trage în sus ca să mărești câmpul de text · dublu-clic = înapoi automat"><span /></div>
            {mod === 'facturi' && fisiereFact.length > 0 && (
              <div data-facturi-atasate style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '8px 10px 0', overflowX: 'auto' }}>
                {fisiereFact.map((f, k) => (
                  <span key={f.url} style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 6px 5px 9px', borderRadius: 8, fontSize: 11.5, color: '#E8F4FF', background: 'rgba(124,155,255,0.1)', border: '1px solid rgba(124,155,255,0.35)', maxWidth: 200 }}>
                    <FileText size={12} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.file.name}</span>
                    <button onClick={() => setFisiereFact(a => a.filter((_, j) => j !== k))} title="Scoate" style={{ border: 'none', background: 'none', color: 'rgba(214,228,244,0.7)', cursor: 'pointer', padding: '0 2px', fontSize: 13 }}>×</button>
                  </span>
                ))}
                <span style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)', whiteSpace: 'nowrap' }}>scrie la ce apartament e și dacă e plătită</span>
              </div>
            )}
            {mod === 'general' && (atasate.length > 0 || pregatesc) && (
              <div data-atasate style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '8px 10px 0', overflowX: 'auto' }}>
                {atasate.map((c, k) => (
                  <div key={c.url} style={{ position: 'relative', flexShrink: 0, width: 46, height: 64, borderRadius: 7, overflow: 'hidden', border: '1px solid rgba(124,155,255,0.4)' }}>
                    <img src={c.url} alt={`Captura ${k + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
                    <button onClick={() => setAtasate(a => a.filter((_, j) => j !== k))} title="Scoate" style={{ position: 'absolute', top: 2, right: 2, width: 16, height: 16, borderRadius: 8, border: 'none', background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 10, lineHeight: '16px', padding: 0, cursor: 'pointer' }}>×</button>
                  </div>
                ))}
                {pregatesc && <Loader2 size={14} className="ag-spin" />}
                <span style={{ fontSize: 11, color: 'rgba(186,214,255,0.6)', whiteSpace: 'nowrap' }}>{atasate.length} {atasate.length === 1 ? 'captură' : 'capturi'} · scrie ce mai știi (apartament, date, preț)</span>
              </div>
            )}
            <div style={{ padding: 10, display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              <input ref={fileRef} type="file" accept={mod === 'facturi' ? 'image/*,application/pdf,.pdf' : 'image/*'} multiple style={{ display: 'none' }} onChange={e => { const f = Array.from(e.target.files || []); e.target.value = ''; adaugaImagini(f) }} />
              <button onClick={() => fileRef.current?.click()} title={mod === 'facturi' ? 'Atașează facturi (PDF sau poză) — sau lipește-le cu Cmd+V' : 'Atașează capturi (Airbnb, Booking, buletin) — sau lipește-le cu Cmd+V în câmpul de text'} style={{ ...btn('transparent', 'rgba(214,228,244,0.7)', 'rgba(159,215,255,0.2)'), padding: 10 }}><Paperclip size={16} /></button>
              <textarea ref={inpRef} value={input} onChange={e => setInput(e.target.value)} rows={1} placeholder={mod === 'facturi' ? (fisiereFact.length ? 'ex. e la L99, plătită' : 'ex. ce am de plătit? / am plătit gazul la HD02') : atasate.length ? 'ex. creează rezervare, N32, 3–5 nov., 600 lei' : 'Întreabă sau cere ceva…'}
                onPaste={e => { const f = Array.from(e.clipboardData?.files || []).filter(x => x.type.startsWith('image/') || (mod === 'facturi' && x.type === 'application/pdf')); if (f.length) { e.preventDefault(); adaugaImagini(f) } }}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); trimite() } }}
                style={{ flex: 1, resize: 'none', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12, border: '1px solid rgba(124,155,255,0.25)', background: 'rgba(14,27,48,0.8)', color: '#FFFFFF', fontSize: 13.5, fontFamily: 'inherit', outline: 'none', lineHeight: 1.4 }} />
              <button onClick={voce} title="Dictează" style={{ ...btn(listening ? 'rgba(239,68,68,0.2)' : 'transparent', listening ? '#F87171' : 'rgba(214,228,244,0.7)', 'rgba(159,215,255,0.2)'), padding: 10 }}><Mic size={16} /></button>
              <button onClick={() => trimite()} disabled={loading || pregatesc || (!input.trim() && !atasate.length && !fisiereFact.length)} title="Trimite" style={{ ...btn('linear-gradient(135deg,#2563EB,#7C3AED)', '#FFFFFF', 'transparent'), padding: 10, opacity: loading || (!input.trim() && !atasate.length && !fisiereFact.length) ? 0.5 : 1 }}><Send size={16} /></button>
            </div>
            </div>
          )}
        </div>
      )}
      {/* formularul are z-index 50 - il ridicam deasupra ferestrei asistentului */}
      {rezDeschisa && <div style={{ position: 'relative', zIndex: 1100 }}><RezervareEditor rezervareId={rezDeschisa} onClose={() => setRezDeschisa(null)} onSaved={() => window.dispatchEvent(new CustomEvent('rezervari:modificate'))} /></div>}
      {confId && <ConfirmareClient rezervareId={confId} onClose={() => setConfId(null)} />}
    </>
  )
}

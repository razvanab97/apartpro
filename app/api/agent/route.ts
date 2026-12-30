import { NextRequest, NextResponse } from 'next/server'
import { supabase, areDecontProprietar } from '@/lib/supabase'
import { rezervareDublata, pretPeNoapte } from '@/lib/dublare'
import { imparteTotal, verificaSegmente } from '@/lib/rezervareCombinata'
import { agregaActivitate } from '@/lib/analizaActivitate'
import { MSG_RECENZIE_FB } from '@/lib/sugestii'
import { cursRezervareServer, cursServer } from '@/lib/cursBnr'
import { adaugaReamintire, citesteReamintiri, stergeReamintire } from '@/lib/reamintiri'
import { lunaDin, lunaRand, numeLuna, aceeasiSumaSiLuna, furnizorNecitit } from '@/lib/facturaLuna'
import { UTILITATI, filtreaza, grupeaza, type Dupa, type Grupare, type RandTotal } from '@/lib/totaluriPlati'
import { cautaDubluri, descrieDublura, CATEGORII_FACTURA, ETICHETA_CATEGORIE, SELECT_PLATA, citestePlatiNeplatite, colDinFactura, colSalvare, ePlatita, etichetaPlata, nrDinNota, scadentaRand, validNr, zileIntre, plusZile as plusZileF, type RandPlata } from '@/lib/facturiPlata'
import { fisaDinAct, precompletareCompleta, ascundeCnp } from '@/lib/fisaCazare'
import { citesteAct } from '@/lib/citireAct'
import { textActVerificat, type ActVerificat } from '@/lib/actCombinat'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyR = any
// moneda ceruta de utilizator (EUR / USD / GBP / RON) sau '' daca n-a spus
const monedaArg = (v: any) => { const m = String(v || '').trim().toUpperCase().replace('€', 'EUR').replace(/^EURO?S?$/, 'EUR').replace(/^LEI$/, 'RON'); return ['RON', 'EUR', 'USD', 'GBP'].includes(m) ? m : '' }

// ── Asistent AB Homes (cerut direct: „un agent personal care să vadă tot ce se întâmplă în platformă,
// cu care să putem vorbi ca într-un chat, să facem / anulăm / mutăm rezervări și să pregătească mesaje”).
// Modelul (OpenAI, cheia doar pe server) primeste UNELTE: cele de citire se executa aici, pe loc, pe baza
// de date reala; cele de scriere NU scriu nimic - intorc o PROPUNERE validata (card cu „Confirmă”), pe care
// o executa browserul doar dupa click-ul tau (vezi components/Agent.tsx). Asa agentul nu poate strica nimic singur.

export const maxDuration = 60

const OPENAI_KEY = process.env.OPENAI_API_KEY ?? ''
const OPENAI_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions'
const MODEL = process.env.OPENAI_AGENT_MODEL || 'gpt-4.1'
const MODEL_REZERVA = 'gpt-4o-mini'

const aziRO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date())
const plusZile = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const nopti = (ci: string, co: string) => Math.max(0, Math.round((new Date(co + 'T12:00:00Z').getTime() - new Date(ci + 'T12:00:00Z').getTime()) / 86400000))
const ISO = /^\d{4}-\d{2}-\d{2}$/
// rezervarile venite din 5starDesk au ID-ul extern in observatii („camera | 1399390 | status”) - vezi lib/syncFivestar idsDinObs
const din5star = (obs: any) => String(obs || '').split('|').some(s => /^\d{5,9}$/.test(s.trim()))
const curat = (s: any) => String(s ?? '').trim()

type Apt = { id: string; nota: string | null; nume: string; adresa: string | null; zona: string | null; capacitate_max: number | null; pret_standard: number | null; link_site: string | null; instructiuni_checkin: string | null; proprietar_id: string | null; status: string }

async function apartamente(toate = false): Promise<Apt[]> {
  let q = supabase.from('apartamente').select('id,nota,nume,adresa,zona,capacitate_max,pret_standard,link_site,instructiuni_checkin,proprietar_id,status').order('nota')
  if (!toate) q = q.eq('status', 'activ')
  const { data } = await q
  return (data || []) as Apt[]
}
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
function gasesteApt(apts: Apt[], q: any): Apt | null {
  const t = norm(curat(q)); if (!t) return null
  return apts.find(a => a.id === curat(q)) || apts.find(a => a.nota && norm(a.nota) === t) || apts.find(a => norm(a.nume) === t)
    || apts.find(a => norm(a.nume).includes(t) || (a.nota && t.includes(norm(a.nota)))) || null
}
const etApt = (x: any) => { const a = Array.isArray(x) ? x[0] : x; return a ? `${a.nota ? a.nota + ' · ' : ''}${curat(a.nume)}` : '—' }

// „*” (nu lista explicita): coloanele de avans pot lipsi pana la migrare - o lista explicita ar strica toata cautarea
const SEL = '*,apartament:apartamente(nota,nume)'
function compact(r: any) {
  return {
    id: r.id, apartament: etApt(r.apartament), client: curat(r.nume_client), telefon: r.telefon_client || null,
    checkin: r.data_checkin, checkout: r.data_checkout, nopti: nopti(r.data_checkin, r.data_checkout), persoane: r.nr_persoane,
    valoare_bruta: Number(r.valoare_bruta) || 0, incasat: Number(r.suma_incasata) || 0, moneda: r.moneda || 'RON',
    status: r.status_rezervare, plata: r.status_plata, canal: r.canal, cod: r.cod_rezervare_platforma || null,
    avans_incasat: Number(r.avans) || undefined, avans_de_incasat: Number(r.avans_cerut) || undefined, avans_termen: r.avans_termen || undefined,
    observatii: curat(r.observatii).slice(0, 220) || null, din_5stardesk: din5star(r.observatii),
    nealocata_5stardesk: r.camera_semnalata === 'NEALOCAT' || undefined,
  }
}
async function suprapuneri(aptId: string, ci: string, co: string, exceptId?: string) {
  let q = supabase.from('rezervari').select('id,nume_client,data_checkin,data_checkout,camera_semnalata').eq('apartament_id', aptId)
    .neq('status_rezervare', 'anulata').lt('data_checkin', co).gt('data_checkout', ci).limit(5)
  if (exceptId) q = q.neq('id', exceptId)
  const { data } = await q
  return (data || []).filter((r: any) => r.camera_semnalata !== 'NEALOCAT')
}

// ── Site-ul nostru + linkuri (cerut direct: „să poată citi link-uri și să deschidă site-ul nostru ca să ia de acolo
// informația de care are nevoie — toate apartamentele, pe baza link-ului pe care să mi-l dea când îl cer”).
// ATENTIE: link_site din baza de date e de pe site-ul vechi (abhomesiasi.ro/apN.html → 404); linkurile bune vin de pe site.
const SITE = 'https://www.abhomesiasi.ro'
const UA = { 'User-Agent': 'Mozilla/5.0 (AB Homes asistent)' }
const entitati = (t: string) => t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
function textDinHtml(h: string) {
  return entitati(h.replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li|section|tr|article|header|footer)>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
}
// doar adrese publice http(s) - fara localhost / IP-uri interne (functia ruleaza pe server)
function urlPermis(u: string): URL | null {
  try {
    const x = new URL(/^https?:\/\//i.test(u) ? u : u.startsWith('/') ? SITE + u : 'https://' + u)
    if (!/^https?:$/.test(x.protocol)) return null
    const h = x.hostname.toLowerCase()
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return null
    return x
  } catch { return null }
}
async function descarca(u: URL): Promise<{ ok: boolean; status: number; url: string; html: string }> {
  const r = await fetch(u.toString(), { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(9000) })
  const tip = r.headers.get('content-type') || ''
  const html = /text|html|json|xml/.test(tip) ? (await r.text()).slice(0, 600_000) : ''
  return { ok: r.ok, status: r.status, url: r.url || u.toString(), html }
}
let cacheSite: { la: number; lista: { nume: string; link: string; descriere: string }[] } | null = null
async function apartamenteSite() {
  if (cacheSite && Date.now() - cacheSite.la < 10 * 60_000) return cacheSite.lista
  const { html } = await descarca(new URL(SITE + '/apartamente'))
  const vazute = new Set<string>(), lista: { nume: string; link: string; descriere: string }[] = []
  for (const m of Array.from(html.matchAll(/<a[^>]+href="(\/apartamente\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi))) {
    if (vazute.has(m[1])) continue; vazute.add(m[1])
    const txt = entitati(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    // „Apartament 200 lei / noapte Green Station Zona Gării, Iași 6 persoane · …” -> numele din titlul cardului
    const titlu = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(m[2])?.[1]
    lista.push({ nume: titlu ? entitati(titlu.replace(/<[^>]+>/g, '')).trim() : m[1].split('/').pop()!.replace(/-/g, ' '), link: SITE + m[1], descriere: txt.slice(0, 160) })
  }
  cacheSite = { la: Date.now(), lista }
  return lista
}

// ───────────────────────── UNELTE ─────────────────────────
const fn = (name: string, description: string, properties: any = {}, required: string[] = []) =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } })
const S = (d: string) => ({ type: 'string', description: d })
const N = (d: string) => ({ type: 'number', description: d })

const TOOLS = [
  fn('situatia_zilei', 'Ce se întâmplă într-o zi: sosiri, plecări, oaspeți în casă, rezervări fără telefon, cereri noi, nealocate 5starDesk. Folosește pentru „ce am azi / mâine”.', { data: S('YYYY-MM-DD; implicit azi') }),
  fn('cauta_rezervari', 'Caută rezervări după client / telefon / cod / apartament / perioadă / status. Întoarce id-urile necesare pentru acțiuni.', {
    text: S('nume client, telefon sau cod rezervare (opțional)'), apartament: S('cod (ex. N32) sau nume (opțional)'),
    de_la: S('YYYY-MM-DD: rezervări care se termină după această dată (opțional)'), pana_la: S('YYYY-MM-DD: rezervări care încep înainte de această dată (opțional)'),
    status: S('confirmata | anulata | finalizata | cerere | toate (implicit: fără anulate)'), limita: N('max rezultate, implicit 15'),
  }),
  fn('site_abhomes', 'Site-ul nostru www.abhomesiasi.ro: fără parametri → lista TUTUROR apartamentelor de pe site cu linkul corect al fiecăruia; cu apartament → linkul + tot textul paginii lui (descriere, dotări, preț, capacitate, etaj, check-in). Folosește-l ORI de câte ori se cere linkul unui apartament sau informații de pe site.', { apartament: S('cod (ex. GS08) sau nume (opțional)') }),
  fn('citeste_link', 'Deschide orice link (pagină web publică, inclusiv de pe site-ul nostru, Booking, Airbnb etc.) și întoarce textul paginii + linkurile din ea. Folosește-l când utilizatorul dă un link sau cere informații dintr-o pagină.', { url: S('adresa completă (https://…) sau o cale de pe site-ul nostru (ex. /contact)') }, ['url']),
  fn('detalii_rezervare', 'Toate detaliile unei rezervări (inclusiv apartament, adresă, instrucțiuni check-in, decont).', { rezervare_id: S('id rezervare') }, ['rezervare_id']),
  fn('disponibilitate', 'Ce apartamente sunt libere / ocupate pe o perioadă (cu capacitate și preț standard).', { checkin: S('YYYY-MM-DD'), checkout: S('YYYY-MM-DD'), persoane: N('nr. oaspeți (opțional)') }, ['checkin', 'checkout']),
  fn('lista_apartamente', 'Lista apartamentelor active: cod, nume, adresă, zonă, capacitate, preț standard, link site, instrucțiuni de check-in.'),
  fn('analiza_activitate', 'Jurnalul de activitate al aplicației (observatorul): ce pagini se folosesc și cât timp, ce butoane, ce scrieri în baza de date (tabel / operație / statusuri), WhatsApp-uri trimise, ore active, secvențe de pași repetate, întrebări către asistent, erori, sincronizări. Folosește-l DOAR când utilizatorul întreabă despre cum lucrează / ce se poate automatiza.', { zile: N('câte zile în urmă, implicit 7'), rol: S('admin | staff | toate (implicit toate)') }),
  fn('sabloane_mesaje', 'Șabloanele de mesaje WhatsApp (Setări + mesajele personalizate ale apartamentului). Cu rezervare_id le întoarce DEJA completate (prenume, apartament, date) — folosește-le ca atare.', { rezervare_id: S('id rezervare (recomandat)') }),
  fn('cereri_inbox', 'Cererile de rezervare din Inbox (Smart Booking).', { status: S('noua | contactat | confirmat | pierdut | toate') }),
  fn('statistici_luna', 'Statistici pe o lună: nr. rezervări, nopți vândute, grad de ocupare, încasări, pe canale.', { an: N('ex. 2026'), luna: N('1-12') }, ['an', 'luna']),
  fn('recomandari', 'Analizează următoarele 14 zile și spune ce ar trebui făcut / îmbunătățit: rezervări fără telefon, neplătite aproape de sosire, nopți libere, cereri neatinse, nealocate.'),
  fn('propune_rezervare_noua', 'PROPUNE o rezervare nouă (utilizatorul confirmă cu un click; nu se scrie nimic până atunci).', {
    apartament: S('cod sau nume apartament'), nume_client: S('nume'), telefon: S('opțional'), checkin: S('YYYY-MM-DD'), checkout: S('YYYY-MM-DD'),
    persoane: N('nr. oaspeți'), pret_total: N('valoare totală (opțional), în moneda de la „moneda”'), moneda: S('RON | EUR | USD | GBP — moneda sumelor, DOAR dacă utilizatorul spune „euro” / „€” / „dolari” etc. (implicit RON); sumele rămân exact cum le spune, nu le converti'), canal: S('direct | airbnb | booking | intern (implicit direct)'),
    status_plata: S('neplatit | avans | achitat (implicit neplatit)'), incasat: N('suma încasată deja, ex. avansul (opțional)'), observatii: S('opțional'),
    cod_rezervare: S('codul rezervării de pe platformă, ex. Airbnb HMNYEBMCCY / Booking 6012345678 (opțional)'),
    ora_sosire: S('HH:MM — ora de sosire; OBLIGATORIE la rezervarea de zi (checkout = checkin), opțională altfel'), ora_plecare: S('HH:MM — ora de plecare; OBLIGATORIE la rezervarea de zi'),
    suma_platita_oaspete: N('Airbnb / Booking: suma PLĂTITĂ DE OASPETE = de facturat (Airbnb: „Oaspetele a plătit” → Total) (opțional)'),
    suma_primita: N('Airbnb / Booking: suma pe care o primim NOI de la platformă, după comision (Airbnb: „Câștigi” / cardul „Total pentru N nopți”) (opțional)'),
    act: { type: 'object', description: 'DOAR dacă e atașat un buletin / pașaport: datele citite de pe act, exact cum sunt scrise (se salvează ca fișă de cazare; oaspetele mai confirmă doar scopul). Fără act atașat: nu trimite.', properties: {
      tip_act: S('buletin | pasaport'), nume: S('Prenume Nume, cu cratimele de pe act'), cnp: S('CNP-ul, 13 cifre (gol la pașaport străin)'), serie: S('seria buletinului, 2 litere (gol la pașaport)'),
      numar: S('numărul buletinului (6 cifre) sau numărul pașaportului'), tara: S('codul de 3 litere al țării de pe act, ex. ROU, MDA'), judet: S('județul din Domiciliu (buletin)'),
      localitate: S('localitatea din Domiciliu (buletin), fără „Mun.” / „Sat”'), strada: S('strada cu nr., bloc, scară, ap. din Domiciliu (buletin)'),
    } },
  }, ['apartament', 'nume_client', 'checkin', 'checkout']),
  fn('propune_rezervare_combinata', 'PROPUNE o rezervare COMBINATĂ: același client, un sejur continuu împărțit pe 2+ apartamente la rând („4-7.01 HD02, 7-23.01 NT9, total 2800”). Sistemul face câte o rezervare pe apartament, DOAR pe nopțile lui (calendarul arată exact zilele), și împarte totalul proporțional cu nopțile. Utilizatorul confirmă cu un click toate rezervările odată.', {
    segmente: { type: 'array', description: 'apartamentele în ordine; check-out-ul unuia = check-in-ul următorului', items: { type: 'object', properties: { apartament: S('cod sau nume apartament'), checkin: S('YYYY-MM-DD'), checkout: S('YYYY-MM-DD') }, required: ['apartament', 'checkin', 'checkout'], additionalProperties: false } },
    nume_client: S('nume'), telefon: S('opțional'), persoane: N('nr. oaspeți'), pret_total: N('TOTALUL pentru tot sejurul (opțional), în moneda de la „moneda” — NU îl împărți tu'),
    moneda: S('RON | EUR | USD | GBP — DOAR dacă utilizatorul spune altă monedă (implicit RON)'), canal: S('direct | airbnb | booking | intern (implicit direct)'),
    status_plata: S('neplatit | avans | achitat (implicit neplatit)'), incasat: N('suma încasată deja pe tot sejurul, ex. avansul (opțional)'), observatii: S('opțional'),
  }, ['segmente', 'nume_client']),
  fn('propune_dublare', 'PROPUNE o rezervare NOUĂ pentru același client ca o rezervare existentă („dublează / copiază comanda / rezervarea lui X”, „încă o rezervare pentru X”): copiază numele, telefonul, emailul, persoanele, canalul și prețul pe noapte; plata / factura / codul platformei NU. Utilizatorul confirmă cu un click.', {
    rezervare_id: S('id-ul rezervării de copiat (cea mai recentă a clientului, din cauta_rezervari)'), apartament: S('cod / nume apartament nou (opțional; implicit același)'),
    checkin: S('YYYY-MM-DD (opțional; implicit azi)'), checkout: S('YYYY-MM-DD (opțional; implicit checkin + același nr. de nopți)'), nopti: N('nr. nopți, dacă e spus în loc de checkout (opțional)'),
    pret_total: N('total, doar dacă utilizatorul îl spune (opțional; implicit prețul pe noapte × nopți)'),
    moneda: S('RON | EUR | USD | GBP — moneda sumelor, DOAR dacă utilizatorul spune „euro” / „€” / „dolari” etc. (implicit RON); sumele rămân exact cum le spune, nu le converti'),
  }, ['rezervare_id']),
  fn('programeaza_reamintire', 'Programează o reamintire (cerut direct: „să ne reamintească și să ne trimită un mesaj în ziua plății”): în ziua aleasă primește notificare pe telefon, în clopoțel și mesaj aici, în Asistent. Se salvează direct (nu e nevoie de confirmare).', {
    data: S('YYYY-MM-DD — ziua reamintirii'), ora: S('HH:MM — ora reamintirii, DOAR dacă e spusă („la 17:00”, „cu o oră înainte de termen”); fără oră = dimineața zilei'), text: S('ce să-i amintești, scurt și concret, ex. „încasează restul de 1.200 RON de la Popescu (C64, 12-15 dec.)”'),
    rezervare_id: S('id-ul rezervării, dacă e despre una (opțional)'),
  }, ['data', 'text']),
  fn('lista_reamintiri', 'Reamintirile programate care n-au fost încă trimise.'),
  fn('sterge_reamintire', 'Șterge o reamintire programată (după id-ul din lista_reamintiri).', { id: S('id') }, ['id']),
  fn('facturi_de_plata', 'Facturile și plățile NEPLĂTITE (utilități, asociație, chirii, internet, taxe — din Cheltuieli), cu scadența și restantele. Afișează un card cu bife din care utilizatorul le poate marca plătite. Folosește-l pentru „ce am de plătit / ce facturi sunt restante / ce scade săptămâna asta”.', {
    apartament: S('cod / nume apartament (opțional)'), pana_la: S('YYYY-MM-DD — doar cele cu scadența până la această dată (implicit azi + 31 de zile; restantele apar mereu)'),
    doar_restante: { type: 'boolean', description: 'true = doar cele cu scadența trecută' },
  }),
  fn('cauta_facturi', 'Caută facturi / plăți (plătite sau nu) după apartament, furnizor / text, perioadă. Întoarce id-urile pentru propune_plata_facturi.', {
    text: S('furnizor, categorie sau nr. factură, ex. „E.ON gaz”, „Urbica”, „internet” (opțional)'), apartament: S('cod / nume apartament (opțional)'),
    status: S('de_plata | platite | toate (implicit toate)'), de_la: S('YYYY-MM-DD scadența de la (opțional)'), pana_la: S('YYYY-MM-DD scadența până la (opțional)'), limita: N('max rezultate, implicit 20'),
  }),
  fn('totaluri_plati', 'TOTALURI calculate de sistem pentru plățile / facturile din Cheltuieli: cât s-a plătit (sau e de plătit) într-o perioadă, cu total general și grupat pe apartament / categorie / furnizor / zi. Folosește-l ORI de câte ori se cere o sumă sau un total („cât am plătit azi”, „totalul pe apartamente”, „cât am dat pe utilități luna asta”, „cât am de plătit pe fiecare apartament”). Nu aduna tu din cauta_facturi.', {
    dupa: S('plata = după ziua în care s-a plătit (implicit; „ce am plătit azi”) | scadenta = după scadență | adaugare = după ziua în care au fost introduse în aplicație („ce am adăugat azi”)'),
    de_la: S('YYYY-MM-DD (implicit azi)'), pana_la: S('YYYY-MM-DD (implicit = de_la, dacă e dat, altfel azi)'),
    grupare: S('total | apartament | categorie | furnizor | zi (implicit total)'), status: S('platite | de_plata | toate (implicit: platite la dupa=plata, altfel toate)'),
    categorii: S('„utilitati” (asociație, E.ON, internet, Salubris — fără chirii și taxe) sau chei separate prin virgulă: asociatie, eon_curent, eon_gaz, eon_duo, internet, salubris, chirie, alte, contabilitate, consumabile, salariati, taxa_proprietati… (opțional = toate)'),
    apartament: S('cod / nume apartament (opțional)'), text: S('furnizor / text din descriere, ex. „Urbica”, „E.ON” (opțional)'),
  }),
  fn('propune_plata_facturi', 'PROPUNE marcarea uneia sau mai multor facturi / plăți ca PLĂTITE (utilizatorul confirmă). id-urile vin din facturi_de_plata / cauta_facturi.', {
    ids: { type: 'array', items: { type: 'string' }, description: 'id-urile facturilor plătite' }, data_plata: S('YYYY-MM-DD, implicit azi'),
  }, ['ids']),
  fn('propune_factura_noua', 'PROPUNE salvarea unei facturi (atașată ca fișier sau dictată) la un apartament, ca plătită sau de plată (utilizatorul confirmă și poate corecta în card apartamentul, suma, scadența, starea). Dacă există deja plata lunii fără factură (ex. Internet / Chirie din Cheltuieli), factura se leagă de ea.', {
    fisier: N('numărul facturii atașate (#1, #2…) din lista „FACTURI ATAȘATE” (opțional dacă e dictată)'), luna: N('la Royal cu mai multe luni într-o captură: indexul lunii din facturi_multiple, de la 1 (opțional)'),
    apartament: S('cod / nume apartament — din mesajul utilizatorului (are prioritate), altfel lasă gol și se folosește potrivirea automată'),
    categorie: S('asociatie | eon_curent | eon_gaz | eon_duo (E.ON DUO = energie + gaz pe aceeași factură) | internet | salubris | chirie | alte — doar dacă utilizatorul o spune sau e clar greșită (implicit din factură)'),
    furnizor: S('opțional'), valoare: N('suma de plată, doar dacă utilizatorul o corectează sau factura e dictată'), scadenta: S('YYYY-MM-DD, doar dacă utilizatorul o spune / factura e dictată'),
    nr_factura: S('opțional'), perioada: S('opțional, ex. „Octombrie 2026”'),
    platita: { type: 'boolean', description: 'true dacă utilizatorul spune că e plătită / achitată; false = de plată (implicit)' }, data_plata: S('YYYY-MM-DD, dacă e plătită (implicit azi)'),
  }),
  fn('propune_anulare', 'PROPUNE anularea unei rezervări (după confirmarea utilizatorului).', { rezervare_id: S('id'), motiv: S('opțional') }, ['rezervare_id']),
  fn('propune_mutare', 'PROPUNE mutarea unei rezervări pe alt apartament și/sau alte date. Verifică singur disponibilitatea.', {
    rezervare_id: S('id'), apartament_nou: S('cod/nume apartament nou (opțional)'), checkin_nou: S('YYYY-MM-DD (opțional)'), checkout_nou: S('YYYY-MM-DD (opțional)'),
  }, ['rezervare_id']),
  fn('propune_modificare', 'PROPUNE modificarea unor câmpuri ale unei rezervări (preț, plată, persoane, telefon, nume, email, observații).', {
    rezervare_id: S('id'), nume_client: S('opțional'), telefon: S('opțional'), email: S('opțional'), persoane: N('opțional'),
    pret_total: N('valoare brută totală, opțional'), incasat: N('suma încasată, opțional'), moneda: S('RON | EUR | USD | GBP — moneda sumelor, DOAR dacă utilizatorul spune „euro” / „€” / „dolari” etc. (implicit RON); sumele rămân exact cum le spune, nu le converti'), status_plata: S('neplatit | avans | achitat (opțional)'),
    observatii_adauga: S('text de adăugat la observații (opțional)'),
  }, ['rezervare_id']),
  fn('propune_eliberare', 'PROPUNE marcarea în Curățenie că oaspeții au plecat / pleacă (apartamentul apare liber pentru curățenie). Folosește-l când utilizatorul trimite captura unui mesaj de la oaspete (WhatsApp / SMS / notificare) despre plecare, sau spune că un oaspete a plecat. Identifică rezervarea după telefon (din captură) sau apartament.', {
    telefon: S('numărul expeditorului din captură, ex. +40 751 305 969 (opțional)'), apartament: S('cod / nume apartament (opțional)'), rezervare_id: S('id rezervare, dacă îl știi (opțional)'),
    ora: S('HH:MM — DOAR dacă mesajul spune ora plecării (ex. „la ora 11:00 o să părăsim” → 11:00); fără oră = au plecat acum'), data: S('YYYY-MM-DD, implicit azi'),
  }),
  fn('propune_rezervare_temporara', 'PROPUNE o rezervare TEMPORARĂ / limitată în timp: perioada se ține blocată în calendar N ore (ex. 4 ore, până plătește clientul avansul), apoi se eliberează singură dacă nu e transformată în rezervare. Utilizatorul confirmă cu un click.', {
    apartament: S('cod sau nume apartament'), checkin: S('YYYY-MM-DD'), checkout: S('YYYY-MM-DD'), ore: N('câte ore e valabilă (implicit 4)'),
    nume_client: S('opțional'), telefon: S('opțional'), persoane: N('opțional'), pret_total: N('opțional'), moneda: S('RON | EUR | USD | GBP, doar dacă e spusă (implicit RON)'), observatii: S('opțional'),
  }, ['apartament', 'checkin', 'checkout']),
  fn('propune_task', 'PROPUNE un task / reminder în lista de Task-uri. NU pentru rezervări (pentru ele: propune_rezervare_noua / propune_rezervare_temporara).', { titlu: S('titlu'), descriere: S('opțional'), prioritate: S('urgenta | normala | scazuta'), data_limita: S('YYYY-MM-DD opțional') }, ['titlu']),
  fn('arata_mesaj', 'Afișează un mesaj gata de trimis clientului / proprietarului, cu butoane Copiază și WhatsApp. Folosește-l ORI de câte ori scrii un mesaj de trimis.', {
    text: S('textul mesajului, exact cum se trimite'), telefon: S('numărul destinatarului (opțional)'), titlu: S('ex. „Date de acces — Ramona”'), rezervare_id: S('opțional'),
  }, ['text']),
  fn('arata_confirmare_client', 'Afișează butonul care deschide confirmarea premium (poză / PDF) pentru o rezervare.', { rezervare_id: S('id') }, ['rezervare_id']),
]

type Card = Record<string, any>

// acte = buletinele / pașapoartele atașate acum, citite și verificate de sistem (Update 383, lib/citireAct)
type Env = { facturi: any[]; acte?: ActVerificat[] }
const lista = (r: RandPlata, azi: string) => { const sc = scadentaRand(r); return { id: r.id, ce: etichetaPlata(r), valoare: Number(r.valoare), scadenta: sc, zile: sc ? zileIntre(azi, sc) : null, cu_factura: !!r.fisier_url, nr_factura: validNr(nrDinNota(r.nota)) || undefined } }
const cardPlata = (de: RandPlata[], zi: string, avertismente: string[] = [], titlu?: string) => {
  const total = Math.round(de.reduce((s, r) => s + Number(r.valoare), 0) * 100) / 100
  return { tip: 'actiune', actiune: 'plata_facturi', titlu: titlu || (de.length === 1 ? 'Marchează factura plătită' : `Marchează ${de.length} facturi plătite`),
    randuri: [...de.map(r => [`${etichetaPlata(r)}${lunaRand(r) ? ` · ${numeLuna(lunaRand(r))}` : ''}`, null, `${Number(r.valoare).toLocaleString('ro-RO')} lei · scad. ${scadentaRand(r).slice(8, 10)}.${scadentaRand(r).slice(5, 7)}`]), ['Total', null, `${total.toLocaleString('ro-RO')} lei`], ['Plătită pe', null, zi]],
    avertismente, payload: { ids: de.map(r => r.id), data_plata: zi } }
}
const itemCard = (r: RandPlata, azi: string) => ({ ...lista(r, azi), fisier_url: r.fisier_url || null })

async function executa(name: string, a: any, cards: Card[], env: Env = { facturi: [] }): Promise<any> {
  const azi = aziRO()
  switch (name) {
    case 'facturi_de_plata': {
      const pana = ISO.test(a.pana_la || '') ? a.pana_la : plusZileF(azi, 31)
      let l = await citestePlatiNeplatite(pana)
      if (a.apartament) { const apt = gasesteApt(await apartamente(true), a.apartament); if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”` }; l = l.filter(r => r.apartament_id === apt.id) }
      if (a.doar_restante) l = l.filter(r => scadentaRand(r) < azi)
      l.sort((x, y) => scadentaRand(x).localeCompare(scadentaRand(y)))
      const rest = l.filter(r => scadentaRand(r) < azi), sum = (v: RandPlata[]) => Math.round(v.reduce((s, r) => s + Number(r.valoare), 0) * 100) / 100
      if (l.length) cards.push({ tip: 'facturi', titlu: a.doar_restante ? 'Facturi restante' : `De plată până la ${pana.slice(8, 10)}.${pana.slice(5, 7)}`, items: l.slice(0, 80).map(r => itemCard(r, azi)) })
      return { numar: l.length, total_lei: sum(l), restante: { numar: rest.length, total_lei: sum(rest) }, urmatoarele: l.filter(r => scadentaRand(r) >= azi).slice(0, 8).map(r => lista(r, azi)),
        restantele: rest.slice(0, 8).map(r => lista(r, azi)), card_afisat: l.length > 0, nota: 'Lista completă e în card, cu bife pentru „Marchează plătite” — nu o rescrie, doar rezumă (total, restante, ce scade curând).' }
    }
    case 'cauta_facturi': {
      let q = supabase.from('cheltuieli').select(SELECT_PLATA).order('data', { ascending: false }).limit(Math.min(Number(a.limita) || 20, 60))
      if (a.apartament) { const apt = gasesteApt(await apartamente(true), a.apartament); if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”` }; q = q.eq('apartament_id', apt.id) }
      if (a.status === 'de_plata') q = q.not('status', 'in', '(validat,platit)')
      else if (a.status === 'platite') q = q.in('status', ['validat', 'platit'])
      if (ISO.test(a.de_la || '')) q = q.gte('data', a.de_la)
      if (ISO.test(a.pana_la || '')) q = q.lte('data', a.pana_la)
      const t = curat(a.text).replace(/[%,()]/g, ' ').trim()
      if (t) {
        const cat = Object.entries(ETICHETA_CATEGORIE).filter(([, v]) => norm(v).includes(norm(t)) || norm(t).includes(norm(v))).map(([k]) => k)
        q = q.or([`descriere.ilike.%${t}%`, `nota.ilike.%${t}%`, ...cat.map(c => `categorie.eq.${c}`)].join(','))
      }
      const { data, error } = await q
      if (error) return { eroare: error.message }
      const rows = (data || []) as any[]
      const neplatite = rows.filter(r => !ePlatita(r.status) && Number(r.valoare) > 0)
      if (neplatite.length && a.status !== 'platite') cards.push({ tip: 'facturi', titlu: 'Găsite — neplătite', items: neplatite.map(r => itemCard(r, azi)) })
      return { gasite: rows.map(r => ({ ...lista(r, azi), platita: ePlatita(r.status), data_plata: r.data_plata || undefined })) }
    }
    case 'totaluri_plati': {
      const dupa: Dupa = ['plata', 'scadenta', 'adaugare'].includes(a.dupa) ? a.dupa : 'plata'
      const de_la = ISO.test(a.de_la || '') ? a.de_la : azi, pana_la = ISO.test(a.pana_la || '') ? a.pana_la : (ISO.test(a.de_la || '') ? a.de_la : azi)
      if (pana_la < de_la) return { eroare: 'pana_la e înainte de de_la' }
      const status = ['platite', 'de_plata', 'toate'].includes(a.status) ? a.status : dupa === 'plata' ? 'platite' : 'toate'
      const cs = String(a.categorii || '').toLowerCase().split(/[,\s]+/).map((x: string) => x.trim()).filter(Boolean)
      const categorii = cs.some((x: string) => /^utilit/.test(x)) ? [...UTILITATI, ...cs.filter((x: string) => !/^utilit/.test(x))] : cs.length ? cs : null
      let aptId: string | null = null
      if (a.apartament) { const apt = gasesteApt(await apartamente(true), a.apartament); if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”` }; aptId = apt.id }
      let q = supabase.from('cheltuieli').select(SELECT_PLATA + ',created_at').limit(3000)
      if (dupa === 'plata') q = q.gte('data_plata', de_la).lte('data_plata', pana_la)
      else if (dupa === 'scadenta') q = q.or(`and(data.gte.${de_la},data.lte.${pana_la}),and(data_scadenta.gte.${de_la},data_scadenta.lte.${pana_la})`)
      else q = q.gte('created_at', plusZileF(de_la, -1) + 'T00:00:00Z').lt('created_at', plusZileF(pana_la, 1) + 'T23:59:59Z')
      if (aptId) q = q.eq('apartament_id', aptId)
      const { data, error } = await q
      if (error) return { eroare: error.message }
      const rows = filtreaza((data || []) as unknown as RandTotal[], { dupa, de_la, pana_la, status, categorii, apartament_id: aptId, text: curat(a.text) })
      const g: Grupare = ['total', 'apartament', 'categorie', 'furnizor', 'zi'].includes(a.grupare) ? a.grupare : 'total'
      const rez = grupeaza(rows, g, dupa)
      return { perioada: de_la === pana_la ? de_la : `${de_la} → ${pana_la}`, dupa: { plata: 'ziua plății', scadenta: 'scadență', adaugare: 'ziua adăugării în aplicație' }[dupa], status,
        categorii: categorii ? categorii.map(c => ETICHETA_CATEGORIE[c] || c) : 'toate', ...rez,
        ...(g !== 'categorie' ? { pe_categorii: grupeaza(rows, 'categorie', dupa).grupuri.map(x => ({ grup: x.grup, numar: x.numar, total_lei: x.total_lei })) } : {}),
        nota: 'Sumele sunt calculate de sistem — redă-le EXACT (total_lei și fiecare grup), nu le recalcula și nu omite grupuri.' }
    }
    case 'propune_plata_facturi': {
      const toateIds = (Array.isArray(a.ids) ? a.ids : []).map(curat).filter(Boolean).slice(0, 60)
      const ids = toateIds.filter((x: string) => /^[0-9a-f-]{36}$/i.test(x))   // un id stricat ar strica toata cererea (uuid invalid)
      if (!ids.length) return { eroare: 'Lipsesc id-urile — caută-le cu facturi_de_plata / cauta_facturi' }
      const { data } = await supabase.from('cheltuieli').select(SELECT_PLATA).in('id', ids)
      const rows = (data || []) as RandPlata[]
      const deja = rows.filter(r => ePlatita(r.status)), de = rows.filter(r => !ePlatita(r.status))
      const lipsa = toateIds.filter((id: string) => !rows.some(r => r.id === id))
      if (!de.length) return { eroare: deja.length ? 'Sunt deja marcate plătite' : 'Nu găsesc facturile — caută-le din nou' }
      const zi = ISO.test(a.data_plata || '') && a.data_plata <= azi ? a.data_plata : azi
      const total = Math.round(de.reduce((s, r) => s + Number(r.valoare), 0) * 100) / 100
      cards.push(cardPlata(de, zi, [...(deja.length ? [`${deja.length} erau deja plătite: ${deja.map(etichetaPlata).join(', ')}`] : []), ...(lipsa.length ? [`${lipsa.length} id-uri negăsite`] : [])]))
      return { propunere_afisata: true, facturi: de.map(r => lista(r, azi)), total_lei: total }
    }
    case 'propune_factura_noua': {
      const nr = Number(a.fisier) || 0
      const at = nr ? env.facturi[nr - 1] : null
      if (nr && !at) return { eroare: `Nu există factura atașată #${nr} — vezi lista FACTURI ATAȘATE` }
      const ex0 = at?.extras || {}
      const luni = Array.isArray(ex0.facturi_multiple) ? ex0.facturi_multiple : []
      const ex = luni.length > 1 && Number(a.luna) >= 1 ? { ...ex0, ...(luni[Number(a.luna) - 1] || {}) } : ex0
      const apts = await apartamente(true)
      let apt = a.apartament ? gasesteApt(apts, a.apartament) : null
      if (a.apartament && !apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”. Variante: ${apts.map(etApt).join(', ')}` }
      const auto = !apt && at?.apt_sugerat ? apts.find(x => x.id === at.apt_sugerat) || null : null
      apt = apt || auto
      const valoare = Math.round((Number(a.valoare ?? ex.suma_totala) || 0) * 100) / 100
      const scadenta = ISO.test(a.scadenta || '') ? a.scadenta : ISO.test(ex.data_scadenta || '') ? ex.data_scadenta : azi
      const categorie = (CATEGORII_FACTURA as readonly string[]).includes(a.categorie) ? a.categorie : colDinFactura(ex.categorieLabel, ex.categorie)
      let furnizor = [curat(a.furnizor), curat(ex.furnizor)].find(x => x && !furnizorNecitit(x)) || ''
      const eticheta = ex.categorieLabel && ex.categorieLabel !== 'Alta cheltuiala' ? ex.categorieLabel : ETICHETA_CATEGORIE[categorie]
      const nrF = validNr(a.nr_factura) || validNr(ex.nr_factura), perioada = curat(a.perioada) || curat(ex.perioada) || ''
      // dovada de plată (captura arată „Plată …” / „Achitat”) = plătită, cu ziua plății din captură
      const platita = a.platita === true || ex.este_dovada_plata === true
      const dataPlata = platita ? (ISO.test(a.data_plata || '') && a.data_plata <= azi ? a.data_plata : ISO.test(ex.data_plata || '') && ex.data_plata <= azi ? ex.data_plata : azi) : null
      const luna = lunaDin(perioada) || lunaDin(ex.perioada) || lunaDin(ex.detalii)
      // factura EXISTENTĂ cu aceeași sumă + aceeași lună (la apartamentul spus sau, fără el, oriunde dacă e una singură):
      // dovada de plată o marchează plătită pe ea, nu salvează a doua factură (Update 392)
      const potrivite = valoare > 0 ? await cautaDubluri({ nr: nrF, valoare, apartament_id: apt?.id || null, scadenta: ISO.test(a.scadenta || '') ? a.scadenta : ex.data_scadenta, luna }) : []
      // aceeași factură = același nr. de factură, sau aceeași sumă + aceeași lună; fără lună citită: sumă + scadența la ±40 de zile de plată
      const exacte = potrivite.filter(d => aceeasiSumaSiLuna(valoare, luna, d) && (!!(nrF && nrDinNota(d.nota) === nrF) || (luna ? lunaRand(d) === luna : Math.abs(zileIntre(dataPlata || azi, scadentaRand(d) || azi)) <= 40)))
      if (platita && exacte.length) {
        const de = exacte.filter(d => !ePlatita(d.status))
        if (de.length === 1) {
          cards.push(cardPlata(de, dataPlata || azi, [`Factura există deja în sistem (${luna ? 'aceeași lună, ' : ''}aceeași sumă) — o marchez plătită, nu o salvez a doua oară`], 'Marchează plătită factura existentă'))
          return { propunere_afisata: true, transformat_in: 'marcare plătită a facturii EXISTENTE (nu factură nouă)', factura_existenta: descrieDublura(de[0]), platita_pe: dataPlata,
            nota: 'Spune clar: factura din captură era deja în sistem (apartament, lună, sumă, scadență) și ai pregătit marcarea ei ca plătită — utilizatorul confirmă în card.' }
        }
        if (!de.length) return { deja_platita: exacte.map(d => descrieDublura(d)), nota: 'Factura e deja în sistem și deja marcată plătită — nu mai propune nimic, spune-i asta.' }
        return { eroare: `Se potrivesc mai multe facturi neplătite: ${de.map(d => descrieDublura(d)).join(' | ')} — întreabă care e`, }
      }
      if (!apt && exacte.length === 1) apt = apts.find(x => x.id === exacte[0].apartament_id) || null
      const av: string[] = []
      if (!valoare) av.push('Nu am citit suma — scrie-o în card')
      if (!apt) av.push(at?.conflict ? at.conflict : 'Alege apartamentul în card')
      else if (auto) av.push(`Apartament ales automat după adresa din factură (${etApt(auto)}) — verifică`)
      if (!platita && !ISO.test(a.scadenta || '') && !ISO.test(ex.data_scadenta || '')) av.push('Nu am găsit scadența în factură — am pus azi, corecteaz-o în card')
      const dubluri = await cautaDubluri({ nr: nrF, valoare, apartament_id: apt?.id || null, scadenta, luna })
      let descAnterior = ''
      if (!furnizor && apt) {   // furnizorul nu apare în captură → cel al ultimei facturi din aceeași categorie la apartament
        const { data: ult } = await supabase.from('cheltuieli').select('descriere').eq('apartament_id', apt.id).eq('categorie', colSalvare(categorie)).not('descriere', 'is', null).order('created_at', { ascending: false }).limit(5)
        const prev = ((ult || []) as { descriere: string }[]).find(x => { const f = String(x.descriere).split('—').slice(1).join('—').trim(); return f && !furnizorNecitit(f) })
        furnizor = prev ? String(prev.descriere).split('—').slice(1).join('—').trim() : ''
        if (prev) descAnterior = String(prev.descriere)
        if (furnizor) av.push(`Furnizorul nu apare în captură — am pus ${furnizor}, ca la facturile anterioare ale apartamentului`)
      }
      furnizor = furnizor || ETICHETA_CATEGORIE[categorie]
      const blocat = dubluri.length > 0
      for (const d of dubluri) av.unshift(`Există deja în sistem: ${descrieDublura(d)}`)
      cards.push({ tip: 'actiune', actiune: 'factura_noua', titlu: 'Factură nouă', blocat, editabil: true,
        randuri: [['Furnizor', null, furnizor], ...(nrF ? [['Nr. factură', null, nrF]] : []), ...(perioada ? [['Perioadă', null, perioada]] : [])],
        avertismente: av,
        payload: { apartament_id: apt?.id || '', categorie, valoare, scadenta, platita, data_plata: dataPlata, descriere: (descAnterior || `${eticheta} — ${furnizor}`).slice(0, 200),
          nota: `Factură ${nrF || at?.nume_fisier || 'adăugată din Asistent'} | ${perioada}`.trim().replace(/\|\s*$/, '').trim(), nr_factura: nrF, fisier_url: at?.fisier_url || null, nume_fisier: at?.nume_fisier || null } })
      return { propunere_afisata: true, apartament: apt ? etApt(apt) : null, apartament_automat: !!auto, valoare, scadenta, categorie, platita, deja_in_sistem: dubluri.map(descrieDublura), avertismente: av }
    }
    case 'situatia_zilei': {
      const zi = ISO.test(a.data || '') ? a.data : azi
      const [sos, ple, inCasa, fara, cer, neal] = await Promise.all([
        supabase.from('rezervari').select(SEL).eq('data_checkin', zi).neq('status_rezervare', 'anulata').order('data_checkin'),
        supabase.from('rezervari').select(SEL).eq('data_checkout', zi).neq('status_rezervare', 'anulata'),
        supabase.from('rezervari').select(SEL).lt('data_checkin', zi).gt('data_checkout', zi).neq('status_rezervare', 'anulata'),
        supabase.from('rezervari').select(SEL).gte('data_checkin', zi).lte('data_checkin', plusZile(zi, 7)).neq('status_rezervare', 'anulata').is('telefon_client', null),
        supabase.from('cereri_rezervare').select('id,nume_client,telefon,data_checkin,data_checkout,nr_persoane,status,created_at').eq('status', 'noua'),
        supabase.from('rezervari').select(SEL).eq('camera_semnalata', 'NEALOCAT').neq('status_rezervare', 'anulata').gte('data_checkout', zi),
      ])
      return {
        data: zi, sosiri: (sos.data || []).map(compact), plecari: (ple.data || []).map(compact), in_casa: (inCasa.data || []).map(compact),
        fara_telefon_urmatoarele_7_zile: (fara.data || []).map(compact), cereri_noi: cer.data || [], nealocate_5stardesk: (neal.data || []).map(compact),
        ore: { checkin: '15:00', checkout: '11:00' },
      }
    }
    case 'cauta_rezervari': {
      let q = supabase.from('rezervari').select(SEL).order('data_checkin', { ascending: true }).limit(Math.min(Number(a.limita) || 15, 40))
      const st = curat(a.status)
      if (st && st !== 'toate') q = q.eq('status_rezervare', st); else if (!st) q = q.neq('status_rezervare', 'anulata')
      if (ISO.test(a.de_la || '')) q = q.gte('data_checkout', a.de_la)
      if (ISO.test(a.pana_la || '')) q = q.lte('data_checkin', a.pana_la)
      if (a.apartament) {
        const apt = gasesteApt(await apartamente(true), a.apartament)
        if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”.` }
        q = q.eq('apartament_id', apt.id)
      }
      const t = curat(a.text)
      if (t) {
        const cif = t.replace(/[^0-9]/g, '')
        const sigur = t.replace(/[%,()*]/g, ' ').trim()
        const ors = [`nume_client.ilike.%${sigur}%`, `cod_rezervare_platforma.ilike.%${sigur}%`, `observatii.ilike.%${sigur}%`]
        if (cif.length >= 6) ors.push(`telefon_client.ilike.%${cif.slice(-9)}%`)
        q = q.or(ors.join(','))
      }
      if (!t && !a.apartament && !ISO.test(a.de_la || '') && !ISO.test(a.pana_la || '')) q = q.gte('data_checkout', azi)
      const { data, error } = await q
      if (error) return { eroare: error.message }
      return { rezultate: (data || []).map(compact), nr: (data || []).length }
    }
    case 'detalii_rezervare': {
      const { data, error } = await supabase.from('rezervari').select('*, apartament:apartamente(nota,nume,adresa,zona,capacitate_max,pret_standard,link_site,instructiuni_checkin,comision_tip)').eq('id', a.rezervare_id).maybeSingle()
      if (error || !data) return { eroare: 'Rezervarea nu există' }
      return { ...compact(data), apartament_detalii: data.apartament, // decont doar la apartamentele pe comision; la ale noastre: venitul net (fără proprietar de plătit)
        ...(areDecontProprietar(data.apartament) ? { decont: { comision_administrator: data.comision_administrator, suma_proprietar: data.suma_proprietar, status_decont: data.status_decont } }
          : { venit_net_al_nostru: data.suma_proprietar, fara_decont: 'apartament al nostru - nu are decont către proprietar' }), observatii_complete: data.observatii }
    }
    case 'disponibilitate': {
      if (!ISO.test(a.checkin || '') || !ISO.test(a.checkout || '') || a.checkout <= a.checkin) return { eroare: 'Date invalide (YYYY-MM-DD, checkout după checkin)' }
      const apts = await apartamente()
      const { data } = await supabase.from('rezervari').select('apartament_id,nume_client,data_checkin,data_checkout,camera_semnalata').neq('status_rezervare', 'anulata').lt('data_checkin', a.checkout).gt('data_checkout', a.checkin)
      const ocup: Record<string, string[]> = {}
      for (const r of data || []) { if (r.camera_semnalata === 'NEALOCAT') continue; (ocup[r.apartament_id] ||= []).push(`${curat(r.nume_client)} ${r.data_checkin}→${r.data_checkout}`) }
      const p = Number(a.persoane) || 0
      return {
        perioada: `${a.checkin} → ${a.checkout} (${nopti(a.checkin, a.checkout)} nopți)`,
        libere: apts.filter(x => !ocup[x.id]).map(x => ({ id: x.id, apartament: etApt(x), capacitate: x.capacitate_max, pret_standard: x.pret_standard, zona: x.zona, capacitate_ok: !p || !x.capacitate_max || x.capacitate_max >= p })),
        ocupate: apts.filter(x => ocup[x.id]).map(x => ({ apartament: etApt(x), ocupat_de: ocup[x.id] })),
      }
    }
    case 'lista_apartamente':
      return (await apartamente()).map(x => ({ id: x.id, cod: x.nota, nume: curat(x.nume), adresa: x.adresa, zona: x.zona, capacitate: x.capacitate_max, pret_standard: x.pret_standard, instructiuni_checkin: x.instructiuni_checkin }))
    case 'site_abhomes': {
      const lista = await apartamenteSite()
      if (!curat(a.apartament)) return { site: SITE, apartamente: lista.map(x => ({ nume: x.nume, link: x.link, rezumat: x.descriere })) }
      // potrivire: codul / numele din baza noastra -> numele de pe site (ex. GS08 -> Green Station, M08 -> Cuib Urban daca asa scrie)
      const apt = gasesteApt(await apartamente(true), a.apartament)
      const cand = [curat(a.apartament), apt?.nume || ''].map(norm).filter(Boolean)
      // numarul din nume conteaza (Cherry 2 ≠ Cherry 3); daca numele nu se potriveste, cautam si in descrierea cardului
      // (ex. M08 „Mircea” → „Cuib Urban · Mircea cel Bătrân”)
      const cifre = (t: string) => (t.match(/\b\d+\b/g) || []).join(',')
      const scor = (n: string, d: string) => Math.max(...cand.map(c => {
        if (cifre(c) && cifre(n) && cifre(c) !== cifre(n)) return 0
        const sc = n === c ? 100 : n.includes(c) || c.includes(n) ? 80 : c.split(' ').filter(w => w.length > 2 && n.includes(w)).length * 20
        return sc ? sc - (cifre(c) && !cifre(n) ? 10 : 0) : c.split(' ').filter(w => w.length > 3 && !/^\d+$/.test(w) && d.includes(w)).length * 15
      }))
      const best = lista.map(x => ({ x, s: scor(norm(x.nume), norm(x.descriere)) })).sort((p, q) => q.s - p.s)[0]
      // apartamente care nu sunt pe site, dar au link propriu salvat in Apartamente (ex. R7 B101 → r7-101-galerie.vercel.app);
      // linkurile vechi abhomesiasi.ro/apN(.html) nu conteaza - dau 404
      const linkPropriu = apt?.link_site && !/abhomesiasi\.ro\/ap\d+(\.html)?\/?$/i.test(apt.link_site) ? apt.link_site : null
      if ((!best || best.s < 15) && linkPropriu) {
        const u = urlPermis(linkPropriu), pg = u ? await descarca(u).catch(() => null) : null
        return { apartament_din_baza: etApt(apt), link: linkPropriu, nota: 'Nu e pe www.abhomesiasi.ro — link propriu salvat în Apartamente.', text_pagina: pg?.ok ? textDinHtml(pg.html).slice(0, 3000) : '' }
      }
      if (!best || best.s < 15) return { negasit: `Nu am găsit „${a.apartament}” pe site.`, apartamente_site: lista.map(x => ({ nume: x.nume, link: x.link })) }
      const pg = await descarca(new URL(best.x.link))
      const text = textDinHtml(pg.html).replace(/Alte apartamente[\s\S]*$/i, '').slice(0, 5000)
      return { apartament_din_baza: apt ? etApt(apt) : null, nume_pe_site: best.x.nume, link: best.x.link, text_pagina: text }
    }
    case 'citeste_link': {
      const u = urlPermis(curat(a.url)); if (!u) return { eroare: 'Link invalid sau nepermis (doar pagini web publice http/https).' }
      const pg = await descarca(u)
      if (!pg.ok) return { eroare: `Pagina a răspuns cu ${pg.status}${pg.status === 404 ? ' (nu există)' : ''}.`, url: pg.url }
      const titlu = entitati(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(pg.html)?.[1] || '').trim()
      const baza = new URL(pg.url)
      const linkuri = Array.from(new Set(Array.from(pg.html.matchAll(/<a[^>]+href="([^"#]+)"/gi)).map(m => { try { return new URL(entitati(m[1]), baza).toString() } catch { return '' } })
        .filter(l => /^https?:/.test(l)))).slice(0, 60)
      const text = textDinHtml(pg.html).slice(0, 9000)
      return { url: pg.url, titlu, text, linkuri, ...(text.length < 80 ? { nota: 'Pagina nu are text care se poate citi direct (se încarcă din JavaScript sau blochează accesul automat) — spune-i asta utilizatorului.' } : {}) }
    }
    case 'analiza_activitate': {
      const zile = Math.min(Math.max(Number(a.zile) || 7, 1), 90)
      const de = new Date(Date.now() - zile * 86400000).toISOString()
      const ev: any[] = []
      for (let i = 0; i < 10; i++) {
        let q = supabase.from('jurnal_activitate').select('created_at,sesiune,rol,dispozitiv,tip,pagina,tinta,detalii').gte('created_at', de).order('created_at').range(i * 1000, i * 1000 + 999)
        if (a.rol && a.rol !== 'toate') q = q.eq('rol', a.rol)
        const { data, error } = await q
        if (error) return { eroare: /does not exist|schema cache|relation/i.test(error.message) ? 'Jurnalul de activitate nu e încă activ (tabela jurnal_activitate nu a fost creată).' : error.message }
        ev.push(...(data || [])); if (!data || data.length < 1000) break
      }
      if (!ev.length) return { mesaj: `Nicio activitate înregistrată în ultimele ${zile} zile.` }
      return agregaActivitate(ev, zile)
    }
    case 'sabloane_mesaje': {
      const chei: Record<string, string> = { checkin_confirmare: 'Confirmare check-in', checkin_acces: 'Date acces apartament', checkout: 'Reminder check-out (ziua plecării)', reminder_checkin: 'Reminder cu o zi înainte de sosire', review_request: 'Cerere review după plecare' }
      const [{ data }, rz] = await Promise.all([
        supabase.from('setari').select('cheie,valoare').in('cheie', Object.keys(chei)),
        a.rezervare_id ? supabase.from('rezervari').select('nume_client,data_checkin,data_checkout,apartament:apartamente(nume,mesaj_checkin,mesaj_checkout)').eq('id', a.rezervare_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const sab: Record<string, string> = {}
      for (const x of data || []) if (curat(x.valoare)) sab[x.cheie] = x.valoare
      const r: any = (rz as any).data
      const ap: any = Array.isArray(r?.apartament) ? r.apartament[0] : r?.apartament
      // la fel ca pe Dashboard: mesajul personalizat al apartamentului are prioritate fata de sablonul global
      if (ap?.mesaj_checkin) sab.checkin_confirmare = ap.mesaj_checkin
      if (ap?.mesaj_checkout) sab.checkout = ap.mesaj_checkout
      const LUNI = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie']
      const dl = (iso: string) => { if (!ISO.test(iso || '')) return ''; const [y, m, d] = iso.split('-'); return `${d} ${LUNI[Number(m) - 1]} ${y}` }
      let prenume = curat(r?.nume_client).split(/\s+/)[0] || ''
      if (prenume && prenume === prenume.toUpperCase()) prenume = prenume.charAt(0) + prenume.slice(1).toLowerCase()
      const umple = (t: string) => !r ? t : t.replace(/\{nume\}/gi, prenume).replace(/\{apartament\}/gi, curat(ap?.nume)).replace(/\{data_checkin\}/gi, dl(r.data_checkin)).replace(/\{data_checkout\}/gi, dl(r.data_checkout)).replace(/\{data\}/gi, dl(r.data_checkout))
      const out = Object.keys(chei).filter(k => sab[k]).map(k => ({ tip: k, descriere: chei[k], text: umple(sab[k]) }))
      return { sabloane: out, completate: !!r, variabile: r ? undefined : '{nume} = prenumele clientului, {apartament}, {data_checkin}, {data_checkout}', nota: out.length < Object.keys(chei).length ? 'Unele șabloane nu sunt personalizate — pentru ele scrie tu mesajul în același stil.' : undefined }
    }
    case 'cereri_inbox': {
      let q = supabase.from('cereri_rezervare').select('id,nume_client,telefon,canal,data_checkin,data_checkout,nr_persoane,mesaj,status,created_at').order('created_at', { ascending: false }).limit(25)
      if (a.status && a.status !== 'toate') q = q.eq('status', a.status)
      const { data } = await q
      return (data || []).map((c: any) => ({ ...c, mesaj: curat(c.mesaj).slice(0, 300) }))
    }
    case 'statistici_luna': {
      const an = Number(a.an), luna = Number(a.luna)
      if (!an || !luna) return { eroare: 'an / luna lipsă' }
      const st = `${an}-${String(luna).padStart(2, '0')}-01`, en = luna === 12 ? `${an + 1}-01-01` : `${an}-${String(luna + 1).padStart(2, '0')}-01`
      const [{ data }, apts] = await Promise.all([
        supabase.from('rezervari').select('canal,data_checkin,data_checkout,suma_incasata,valoare_bruta,moneda,status_rezervare').neq('status_rezervare', 'anulata').lt('data_checkin', en).gt('data_checkout', st),
        apartamente(),
      ])
      let nop = 0; const canale: Record<string, number> = {}; let inc = 0
      for (const r of data || []) {
        const n = nopti(r.data_checkin > st ? r.data_checkin : st, r.data_checkout < en ? r.data_checkout : en)
        nop += n; canale[r.canal] = (canale[r.canal] || 0) + 1
        if (r.data_checkin >= st && r.data_checkin < en) inc += (Number(r.suma_incasata) || 0) * (await cursRezervareServer(r))   // valuta -> lei
      }
      const zileLuna = nopti(st, en)
      return { luna: `${luna}/${an}`, rezervari: (data || []).length, nopti_vandute: nop, grad_ocupare_pct: apts.length ? Math.round(nop / (apts.length * zileLuna) * 100) : null, incasari_cu_checkin_in_luna_ron: Math.round(inc), pe_canale: canale, apartamente_active: apts.length }
    }
    case 'recomandari': {
      const pana = plusZile(azi, 14)
      const [{ data: rz }, apts, { data: cer }] = await Promise.all([
        supabase.from('rezervari').select(SEL).neq('status_rezervare', 'anulata').lt('data_checkin', pana).gt('data_checkout', azi),
        apartamente(),
        supabase.from('cereri_rezervare').select('id,nume_client,telefon,status,created_at,data_checkin').in('status', ['noua', 'contactat']),
      ])
      const libere: Record<string, number> = {}
      for (const ap of apts) {
        let n = 0
        for (let i = 0; i < 14; i++) { const z = plusZile(azi, i); if (!(rz || []).some((r: any) => r.apartament_id === ap.id && r.data_checkin <= z && r.data_checkout > z && r.camera_semnalata !== 'NEALOCAT')) n++ }
        libere[etApt(ap)] = n
      }
      const vechi = Date.now() - 24 * 3600 * 1000
      return {
        fara_telefon: (rz || []).filter((r: any) => !r.telefon_client && r.data_checkin >= azi).map(compact),
        neplatite_sosire_in_3_zile: (rz || []).filter((r: any) => r.status_plata !== 'achitat' && ['direct', 'intern'].includes(r.canal) && r.data_checkin >= azi && r.data_checkin <= plusZile(azi, 3)).map(compact),
        nopti_libere_urmatoarele_14_zile: libere,
        cereri_neatinse_peste_24h: (cer || []).filter((c: any) => c.status === 'noua' && new Date(c.created_at).getTime() < vechi),
        nealocate_5stardesk: (rz || []).filter((r: any) => r.camera_semnalata === 'NEALOCAT').map(compact),
      }
    }

    // ── PROPUNERI (nu scriu nimic; browserul executa dupa „Confirmă”) ──
    case 'propune_rezervare_noua': {
      const apts = await apartamente()
      const apt = gasesteApt(apts, a.apartament)
      if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”. Cere-i utilizatorului să aleagă din: ${apts.map(etApt).join(', ')}` }
      if (!ISO.test(a.checkin || '') || !ISO.test(a.checkout || '') || a.checkout < a.checkin) return { eroare: 'Date invalide' }
      const HHm = /^([01]\d|2[0-3]):[0-5]\d$/, oraS = HHm.test(curat(a.ora_sosire)) ? curat(a.ora_sosire) : '', oraP = HHm.test(curat(a.ora_plecare)) ? curat(a.ora_plecare) : ''
      // rezervare de zi (Update 317): check-out în aceeași zi, cu orele de stat la locație
      const deZi = a.checkout === a.checkin
      if (deZi && (!oraS || !oraP || oraP <= oraS)) return { eroare: 'Rezervare de zi: cere orele de stat la locație (de la – până la), apoi reapelează cu ora_sosire și ora_plecare' }
      // fără nume inventat (raportat direct: card cu „Client: necunoscut” deși buletinul era atașat)
      if (!curat(a.nume_client) || numeFals(a.nume_client)) return { eroare: 'Lipsește numele clientului. Dacă e atașat un buletin / pașaport / o captură, citește numele de acolo (Nume + Prenume) și reapelează; altfel întreabă-l pe utilizator. Nu folosi „necunoscut”.' }
      const ov = await suprapuneri(apt.id, a.checkin, a.checkout)
      const n = nopti(a.checkin, a.checkout), pers = Number(a.persoane) || 1
      const canal = ['direct', 'airbnb', 'booking', 'intern'].includes(a.canal) ? a.canal : 'direct'
      const plata = ['neplatit', 'avans', 'achitat'].includes(a.status_plata) ? a.status_plata : 'neplatit'
      // platforme (cerut direct: „suma încasată de noi și suma plătită de oaspete, care trebuie facturată”): valoarea
      // rezervarii = ce a platit oaspetele (se factureaza si de la ea pornesc rapoartele); comisionul REAL al platformei =
      // platit − primit, plus TVA intracomunitar 21% din comision; suma primita (payout) ramane si in observatii
      const platita = Number(a.suma_platita_oaspete) || 0, primita = Number(a.suma_primita) || 0
      const total = platita || Number(a.pret_total) || 0
      const mon = monedaArg(a.moneda) || 'RON'
      const comPlatf = platita && primita && platita > primita ? Math.round((platita - primita) * 100) / 100 : 0
      const tvaPlatf = comPlatf ? Math.round(comPlatf * 0.21 * 100) / 100 : 0
      const cod = curat(a.cod_rezervare).toUpperCase()
      const incasat = a.incasat != null ? Number(a.incasat) || 0 : plata === 'achitat' ? total : 0
      const av: string[] = []
      if (ov.length) av.push(`Apartamentul e OCUPAT: ${ov.map((o: any) => `${curat(o.nume_client)} (${o.data_checkin}→${o.data_checkout})`).join('; ')}`)
      if (apt.capacitate_max && pers > apt.capacitate_max) av.push(`Capacitate maximă ${apt.capacitate_max} pers.`)
      if (!total) av.push('Fără preț — poți adăuga ulterior')
      // Update 371: datele din buletinul atașat -> fișa de cazare precompletată (se salvează după „Confirmă”, cu rezervarea)
      // Update 383: actul atașat se ia din citirea verificată de sistem, nu din ce a transcris modelul (care inventa)
      const actV = env.acte?.find(x => x.este_act) || null
      const actDinModel = a.act && typeof a.act === 'object' && (curat(a.act.cnp) || curat(a.act.numar)) ? a.act : null
      const actSursa = actV ? { tip_act: actV.tip_act, nume: actV.nume, cnp: actV.cnp, serie: actV.serie, numar: actV.numar, tara: actV.tara, judet: actV.judet, localitate: actV.localitate, strada: actV.strada } : actDinModel
      const actA = actSursa && (curat(actSursa.cnp) || curat(actSursa.numar)) && canal === 'direct' ? actSursa : null
      if (actA && actV) { for (const x of actV.avertismente) av.push(`Act: ${x}`); if (actV.necitite.length) av.push(`Act: necitit — ${actV.necitite.join(', ')} (completează în fila Rezervare)`) }
      const fAct = actA ? fisaDinAct(actA, curat(a.nume_client), 'asistent') : null
      if (fAct && fAct.din_act?.tip_act !== 'pasaport' && !fAct.cnp) av.push('CNP-ul citit din buletin nu e valid — verifică-l (fișa rămâne întreagă pentru oaspete)')
      const card = {
        tip: 'actiune', actiune: 'creare', titlu: 'Rezervare nouă', blocat: ov.length > 0, ...(actA ? { fisaAct: actA } : {}),
        randuri: [['Client', null, curat(a.nume_client)], ['Telefon', null, curat(a.telefon) || '—'], ['Apartament', null, etApt(apt)],
          ['Perioadă', null, deZi ? `${a.checkin} · ☀ rezervare de zi, ${oraS}–${oraP}` : `${a.checkin} → ${a.checkout} · ${n} nopți${oraS || oraP ? ` · ${oraS || '15:00'} / ${oraP || '11:00'}` : ''}`], ['Oaspeți', null, String(pers)], ['Total', null, total ? `${total} ${mon}` : '—'],
          ['Plată', null, `${plata}${incasat ? ` · încasat ${incasat} ${mon}` : ''}`], ['Canal', null, canal],
          ...(cod ? [['Cod platformă', null, cod]] : []),
          ...(platita ? [['De facturat (plătit de oaspete)', null, `${platita} ${mon}`]] : []),
          ...(primita ? [['Primit de la platformă', null, `${primita} ${mon}`]] : []),
          ...(comPlatf ? [['Comision platformă', null, `${comPlatf} ${mon} + TVA intracom. ${tvaPlatf} ${mon}`]] : []),
          ...(fAct ? [['Fișa de cazare', null, precompletareCompleta(fAct) ? `din ${fAct.din_act?.tip_act === 'pasaport' ? 'pașaport' : 'buletin'}: ${fAct.din_act?.tip_act === 'pasaport' ? 'nr. ' + fAct.cnp : 'CNP ' + ascundeCnp(fAct.cnp)}, ${[fAct.adresa, fAct.localitate].filter(Boolean).join(', ')} — oaspetele confirmă doar scopul`
            : `din act, incompletă (${[!fAct.cnp && 'CNP', !fAct.adresa && 'adresa', !fAct.localitate && 'localitatea'].filter(Boolean).join(', ')} lipsă) — oaspetele completează fișa întreagă`]] : [])],
        avertismente: av,
        payload: { apartament_id: apt.id, proprietar_id: apt.proprietar_id, nume_client: curat(a.nume_client), telefon_client: curat(a.telefon) || null, data_checkin: a.checkin, data_checkout: a.checkout,
          // suma_incasata = valoarea rezervării peste tot în aplicație (rapoarte, statistici, deconturi) - nu 0 la neplătite
          // (raportat direct: rezervarea creată de Asistent apărea în raport fără sumă); plata reală e în status_plata
          nr_persoane: pers, valoare_bruta: total, suma_incasata: incasat || total, ...(mon !== 'RON' ? { moneda: mon } : {}), canal, status_plata: plata,
          cod_rezervare_platforma: cod || null, comision_platforma_valoare: comPlatf, tva_comision_platforma: tvaPlatf, ...(oraS ? { ora_checkin: oraS } : {}), ...(oraP ? { ora_checkout: oraP } : {}),
          comision_platforma_procent: comPlatf && total ? Math.round(comPlatf / total * 10000) / 100 : 0,
          observatii: [curat(a.observatii), primita ? `Payout ${canal === 'booking' ? 'Booking' : 'Airbnb'} ${primita} ${mon} · de facturat ${total} ${mon}` : '', 'Creată de Asistent'].filter(Boolean).join(' · ') },
      }
      cards.push(card)
      return { propunere_afisata: true, blocata: card.blocat, avertismente: av }
    }
    case 'propune_rezervare_combinata': {
      // Update 396: un sejur pe 2+ apartamente la rând -> câte o rezervare pe apartament, totalul împărțit pe nopți
      const apts = await apartamente()
      const sg = Array.isArray(a.segmente) ? a.segmente.slice(0, 6) : []
      const lipsa = sg.find((x: AnyR) => !gasesteApt(apts, x?.apartament))
      if (lipsa) return { eroare: `Nu găsesc apartamentul „${lipsa?.apartament}”. Alege din: ${apts.map(etApt).join(', ')}` }
      const seg = sg.map((x: AnyR) => { const ap = gasesteApt(apts, x.apartament)!; return { ap, aptId: ap.id, checkin: String(x.checkin || ''), checkout: String(x.checkout || '') } })
      const err = verificaSegmente(seg)
      if (err) return { eroare: err + ' — corectează datele (check-out-ul unui apartament = check-in-ul următorului) și reapelează' }
      if (!curat(a.nume_client) || numeFals(a.nume_client)) return { eroare: 'Lipsește numele clientului — întreabă-l pe utilizator. Nu folosi „necunoscut”.' }
      const pers = Number(a.persoane) || 1, mon = monedaArg(a.moneda) || 'RON'
      const canal = ['direct', 'airbnb', 'booking', 'intern'].includes(a.canal) ? a.canal : 'direct'
      const plata = ['neplatit', 'avans', 'achitat'].includes(a.status_plata) ? a.status_plata : 'neplatit'
      const total = Number(a.pret_total) || 0
      const nn = seg.map((x: AnyR) => nopti(x.checkin, x.checkout)), sume = imparteTotal(total, nn), noptiTot = nn.reduce((s: number, x: number) => s + x, 0)
      const incTot = a.incasat != null ? Number(a.incasat) || 0 : plata === 'achitat' ? total : 0
      const incas = imparteTotal(incTot, nn)
      const ovs = await Promise.all(seg.map((x: AnyR) => suprapuneri(x.aptId, x.checkin, x.checkout)))
      const av: string[] = []
      ovs.forEach((ov: AnyR[], i: number) => { if (ov.length) av.push(`${seg[i].ap.nota || seg[i].ap.nume} e OCUPAT: ${ov.map((o: AnyR) => `${curat(o.nume_client)} (${o.data_checkin}→${o.data_checkout})`).join('; ')}`) })
      seg.forEach((x: AnyR) => { if (x.ap.capacitate_max && pers > x.ap.capacitate_max) av.push(`${x.ap.nota || x.ap.nume}: capacitate maximă ${x.ap.capacitate_max} pers.`) })
      if (!total) av.push('Fără preț — poți adăuga ulterior')
      const f2 = (v: number) => (Math.round(v * 100) / 100).toLocaleString('ro-RO')
      const blocat = ovs.some((o: AnyR[]) => o.length > 0)
      const card = {
        tip: 'actiune', actiune: 'creare_combinata', titlu: `Rezervare combinată · ${seg.length} apartamente`, blocat,
        randuri: [['Client', null, curat(a.nume_client)], ['Telefon', null, curat(a.telefon) || '—'],
          ...seg.map((x: AnyR, i: number) => [`${i + 1}. ${x.ap.nota || x.ap.nume}`, null, `${x.checkin} → ${x.checkout} · ${nn[i]} ${nn[i] === 1 ? 'noapte' : 'nopți'}${total ? ` · ${f2(sume[i])} ${mon}` : ''}`]),
          ['Total', null, total ? `${f2(total)} ${mon} · ${noptiTot} nopți (${f2(total / noptiTot)} ${mon} / noapte)` : `— · ${noptiTot} nopți`],
          ['Oaspeți', null, String(pers)], ['Plată', null, `${plata}${incTot ? ` · încasat ${f2(incTot)} ${mon}` : ''}`], ['Canal', null, canal]],
        avertismente: av,
        payload: {
          total, moneda: mon,
          rezervari: seg.map((x: AnyR, i: number) => ({ apartament_id: x.aptId, proprietar_id: x.ap.proprietar_id, eticheta: x.ap.nota || x.ap.nume, nume_client: curat(a.nume_client), telefon_client: curat(a.telefon) || null,
            data_checkin: x.checkin, data_checkout: x.checkout, nr_persoane: pers, valoare_bruta: sume[i], suma_incasata: incas[i] || sume[i], ...(mon !== 'RON' ? { moneda: mon } : {}), canal, status_plata: plata,
            observatii: [curat(a.observatii), 'Creată de Asistent'].filter(Boolean).join(' · ') })),
        },
      }
      cards.push(card)
      return { propunere_afisata: true, blocata: blocat, sume_pe_apartament: seg.map((x: AnyR, i: number) => ({ apartament: x.ap.nota || x.ap.nume, nopti: nn[i], suma: sume[i] })), avertismente: av }
    }
    case 'programeaza_reamintire': {
      // data reala (nu doar formatul: „2026-13-40” trecea)
      const t = Date.parse(String(a.data) + 'T12:00:00Z')
      if (!ISO.test(a.data || '') || isNaN(t) || new Date(t).toISOString().slice(0, 10) !== a.data) return { eroare: 'Data trebuie să fie o zi reală, YYYY-MM-DD' }
      if (a.data < azi) return { eroare: `Data ${a.data} e în trecut — azi e ${azi}` }
      if (!curat(a.text)) return { eroare: 'Lipsește textul reamintirii' }
      // Update 390: ora (HH:MM) - trimisă la ora aceea (verificarea la câteva minute); azi, ora trebuie să fie încă în viitor
      const ora = /^([01]\d|2[0-3]):[0-5]\d$/.test(curat(a.ora)) ? curat(a.ora) : null
      if (curat(a.ora) && !ora) return { eroare: 'Ora trebuie să fie HH:MM (ex. 17:00)' }
      if (ora && a.data === azi && ora <= new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Bucharest' })) return { eroare: `Ora ${ora} a trecut deja azi` }
      try {
        const r = await adaugaReamintire({ data: a.data, ora, text: curat(a.text), rezervare_id: a.rezervare_id || null })
        return { programata: true, id: r.id, data: r.data, ora: r.ora || null, text: r.text, cand: ora ? `${a.data === azi ? 'azi' : 'în ziua respectivă'} la ${ora} — notificare pe telefon, în clopoțel și mesaj în Asistent (cât timp aplicația e deschisă undeva sau e activat jobul din Supabase)` : a.data === azi ? 'azi, pe la 16:00 (odată cu încasările)' : 'în dimineața zilei respective (~9-10) — notificare pe telefon, în clopoțel și mesaj în Asistent' }
      } catch (e) { return { eroare: 'Nu s-a putut salva reamintirea: ' + (e instanceof Error ? e.message : '') } }
    }
    case 'lista_reamintiri': {
      const l = (await citesteReamintiri()).filter(r => !r.trimis_la).sort((x, y) => x.data.localeCompare(y.data))
      return { reamintiri: l.map(r => ({ id: r.id, data: r.data, ora: r.ora || null, text: r.text })) }
    }
    case 'sterge_reamintire': {
      return (await stergeReamintire(String(a.id || ''))) ? { sters: true } : { eroare: 'Nu găsesc reamintirea — vezi lista_reamintiri' }
    }
    case 'propune_dublare': {
      const { data: r } = await supabase.from('rezervari').select(SEL).eq('id', a.rezervare_id).maybeSingle()
      if (!r) return { eroare: 'Rezervarea nu există — caut-o întâi cu cauta_rezervari' }
      const apts = await apartamente()
      const apt = a.apartament ? gasesteApt(apts, a.apartament) : apts.find(x => x.id === r.apartament_id) || null
      if (!apt) return { eroare: a.apartament ? `Nu găsesc apartamentul „${a.apartament}”. Alege din: ${apts.map(etApt).join(', ')}` : 'Apartamentul rezervării nu mai e activ — întreabă pe ce apartament' }
      const ci = ISO.test(a.checkin || '') ? a.checkin : azi
      const nOrig = Math.max(1, nopti(r.data_checkin, r.data_checkout))
      const co = ISO.test(a.checkout || '') ? a.checkout : plusZile(ci, Number(a.nopti) > 0 ? Math.round(Number(a.nopti)) : nOrig)
      if (co <= ci) return { eroare: 'Checkout-ul trebuie să fie după checkin' }
      // alta moneda decat a rezervarii copiate: totalul spus ramane ca atare; altfel pretul pe noapte se trece la cursul BNR de azi
      const monOrig = String(r.moneda || 'RON').toUpperCase(), mon = monedaArg(a.moneda) || monOrig
      let totalDub: number | null = a.pret_total != null ? Number(a.pret_total) : null
      if (totalDub == null && mon !== monOrig && pretPeNoapte(r) > 0) {
        const k1 = await cursServer(monOrig), k2 = await cursServer(mon)
        if (k1 && k2) totalDub = Math.round(pretPeNoapte(r) * Math.max(1, nopti(ci, co)) * k1 / k2 * 100) / 100
      }
      const rand = rezervareDublata(r, { apartament_id: apt.id, proprietar_id: apt.proprietar_id, checkin: ci, checkout: co, total: totalDub, moneda: mon })
      const ov = await suprapuneri(apt.id, ci, co)
      const n = nopti(ci, co), pn = pretPeNoapte(r)
      const av: string[] = []
      if (ov.length) av.push(`Apartamentul e OCUPAT: ${ov.map((o: any) => `${curat(o.nume_client)} (${o.data_checkin}→${o.data_checkout})`).join('; ')}`)
      if (apt.capacitate_max && rand.nr_persoane > apt.capacitate_max) av.push(`Capacitate maximă ${apt.capacitate_max} pers.`)
      if (!rand.valoare_bruta) av.push('Fără preț — poți adăuga ulterior')
      cards.push({
        tip: 'actiune', actiune: 'creare', titlu: 'Rezervare nouă (dublată)', blocat: ov.length > 0,
        randuri: [['Client', null, rand.nume_client], ['Telefon', null, rand.telefon_client || '—'], ['Apartament', null, etApt(apt)],
          ['Perioadă', null, `${ci} → ${co} · ${n} ${n === 1 ? 'noapte' : 'nopți'}`], ['Oaspeți', null, String(rand.nr_persoane)],
          ['Total', null, rand.valoare_bruta ? `${rand.valoare_bruta} ${rand.moneda}${a.pret_total == null && pn && mon === monOrig ? ` (${pn}/noapte, ca înainte)` : mon !== monOrig && a.pret_total == null ? ` (din ${pn} ${monOrig}/noapte, la cursul BNR)` : ''}` : '—'],
          ['Plată', null, 'neplatit'], ['Canal', null, rand.canal], ['Copiată după', null, `${etApt(r.apartament)} · ${r.data_checkin} → ${r.data_checkout}`]],
        avertismente: av, payload: rand,
      })
      return { propunere_afisata: true, blocata: ov.length > 0, avertismente: av }
    }
    case 'propune_anulare': {
      const { data: r } = await supabase.from('rezervari').select(SEL).eq('id', a.rezervare_id).maybeSingle()
      if (!r) return { eroare: 'Rezervarea nu există' }
      if (r.status_rezervare === 'anulata') return { eroare: 'Rezervarea e deja anulată' }
      const av: string[] = []
      if (din5star(r.observatii)) av.push('Vine din 5starDesk — anulează-o și în 5starDesk, altfel sincronizarea o poate reactiva.')
      if (Number(r.suma_incasata) > 0) av.push(`Are ${r.suma_incasata} RON încasați — verifică returnarea / reținerea.`)
      cards.push({ tip: 'actiune', actiune: 'anulare', titlu: 'Anulează rezervarea', rezervare_id: r.id,
        randuri: [['Client', null, curat(r.nume_client)], ['Apartament', null, etApt(r.apartament)], ['Perioadă', null, `${r.data_checkin} → ${r.data_checkout}`], ['Status', r.status_rezervare, 'anulata']],
        avertismente: av, payload: { motiv: curat(a.motiv) || null } })
      return { propunere_afisata: true, avertismente: av }
    }
    case 'propune_mutare': {
      const { data: r } = await supabase.from('rezervari').select(SEL).eq('id', a.rezervare_id).maybeSingle()
      if (!r) return { eroare: 'Rezervarea nu există' }
      const apts = await apartamente()
      const aptNou = a.apartament_nou ? gasesteApt(apts, a.apartament_nou) : null
      if (a.apartament_nou && !aptNou) return { eroare: `Nu găsesc apartamentul „${a.apartament_nou}”` }
      const ci = ISO.test(a.checkin_nou || '') ? a.checkin_nou : r.data_checkin
      const co = ISO.test(a.checkout_nou || '') ? a.checkout_nou : r.data_checkout
      if (co <= ci) return { eroare: 'Checkout-ul trebuie să fie după checkin' }
      const tinta = aptNou?.id || r.apartament_id
      if (tinta === r.apartament_id && ci === r.data_checkin && co === r.data_checkout) return { eroare: 'Nu se schimbă nimic' }
      const ov = await suprapuneri(tinta, ci, co, r.id)
      const av: string[] = []
      if (ov.length) av.push(`Destinația e OCUPATĂ: ${ov.map((o: any) => `${curat(o.nume_client)} (${o.data_checkin}→${o.data_checkout})`).join('; ')}`)
      if (din5star(r.observatii)) av.push('Vine din 5starDesk — mut-o și în 5starDesk, altfel sincronizarea o poate muta înapoi.')
      if (aptNou?.capacitate_max && Number(r.nr_persoane) > aptNou.capacitate_max) av.push(`Capacitate maximă ${aptNou.capacitate_max} pers.`)
      if (nopti(ci, co) !== nopti(r.data_checkin, r.data_checkout)) av.push(`Numărul de nopți se schimbă (${nopti(r.data_checkin, r.data_checkout)} → ${nopti(ci, co)}) — verifică prețul.`)
      cards.push({ tip: 'actiune', actiune: 'mutare', titlu: 'Mută rezervarea', rezervare_id: r.id, blocat: ov.length > 0,
        randuri: [['Client', null, curat(r.nume_client)],
          tinta !== r.apartament_id ? ['Apartament', etApt(r.apartament), etApt(aptNou)] : ['Apartament', null, etApt(r.apartament)],
          ci !== r.data_checkin || co !== r.data_checkout ? ['Perioadă', `${r.data_checkin} → ${r.data_checkout}`, `${ci} → ${co}`] : ['Perioadă', null, `${ci} → ${co}`]],
        avertismente: av, payload: { apartament_id: tinta, data_checkin: ci, data_checkout: co } })
      return { propunere_afisata: true, blocata: ov.length > 0, avertismente: av }
    }
    case 'propune_modificare': {
      const { data: r } = await supabase.from('rezervari').select(SEL).eq('id', a.rezervare_id).maybeSingle()
      if (!r) return { eroare: 'Rezervarea nu există' }
      const p: any = {}, rand: any[] = [['Client', null, curat(r.nume_client)]]
      const set = (k: string, et: string, vechi: any, nou: any) => { if (nou !== undefined && nou !== null && String(nou) !== String(vechi ?? '')) { p[k] = nou; rand.push([et, vechi ?? '—', nou]) } }
      set('nume_client', 'Nume', r.nume_client, a.nume_client ? curat(a.nume_client) : undefined)
      set('telefon_client', 'Telefon', r.telefon_client, a.telefon ? curat(a.telefon) : undefined)
      set('email_client', 'Email', r.email_client, a.email ? curat(a.email) : undefined)
      set('nr_persoane', 'Oaspeți', r.nr_persoane, a.persoane != null ? Number(a.persoane) : undefined)
      set('valoare_bruta', 'Total', r.valoare_bruta, a.pret_total != null ? Number(a.pret_total) : undefined)
      set('suma_incasata', 'Încasat', r.suma_incasata, a.incasat != null ? Number(a.incasat) : undefined)
      if (monedaArg(a.moneda)) set('moneda', 'Monedă', r.moneda || 'RON', monedaArg(a.moneda))
      if (['neplatit', 'avans', 'achitat'].includes(a.status_plata)) set('status_plata', 'Plată', r.status_plata, a.status_plata)
      if (curat(a.observatii_adauga)) { p.observatii = [curat(r.observatii), curat(a.observatii_adauga)].filter(Boolean).join('\n'); rand.push(['Observații', '…', '+ ' + curat(a.observatii_adauga)]) }
      if (!Object.keys(p).length) return { eroare: 'Nicio modificare față de valorile actuale' }
      cards.push({ tip: 'actiune', actiune: 'modificare', titlu: 'Modifică rezervarea', rezervare_id: r.id, randuri: rand, avertismente: [], payload: p })
      return { propunere_afisata: true }
    }
    case 'propune_eliberare': {
      const zi = ISO.test(a.data || '') ? a.data : azi
      const cif = curat(a.telefon).replace(/[^0-9]/g, '').slice(-9)
      let rez: any[] = []
      if (a.rezervare_id) { const { data } = await supabase.from('rezervari').select(SEL).eq('id', a.rezervare_id).limit(1); rez = data || [] }
      else {
        // oaspetii din casa in ziua respectiva (pleaca azi sau stau mai departe), dupa telefon si / sau apartament
        // telefoanele sunt salvate in formate diferite („+40 751 305 969”, „0751305969”) -> comparam doar cifrele, aici
        let q = supabase.from('rezervari').select(SEL).lt('data_checkin', zi).gte('data_checkout', zi).neq('status_rezervare', 'anulata').order('data_checkout').limit(200)
        if (a.apartament) { const apt = gasesteApt(await apartamente(true), a.apartament); if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”.` }; q = q.eq('apartament_id', apt.id) }
        else if (cif.length < 6) return { eroare: 'Am nevoie de telefonul oaspetelui (din captură) sau de apartament.' }
        rez = (await q).data || []
        if (cif.length >= 6) rez = rez.filter((r: any) => String(r.telefon_client || '').replace(/[^0-9]/g, '').endsWith(cif))
        // cei care pleaca in ziua respectiva au prioritate
        if (rez.length > 1 && rez.some(r => r.data_checkout === zi)) rez = rez.filter(r => r.data_checkout === zi)
      }
      if (!rez.length) return { eroare: `Nu găsesc niciun oaspete ${cif.length >= 6 ? `cu telefonul ${curat(a.telefon)} ` : ''}cazat pe ${zi}. Caută cu cauta_rezervari sau întreabă apartamentul.` }
      if (rez.length > 1) return { mai_multe: rez.map(compact), mesaj: 'Mai multe rezervări potrivite — întreabă care.' }
      const r = rez[0], mo = /^(\d{1,2})(?:[:.h](\d{2}))?$/.exec(curat(a.ora)), ora = mo && +mo[1] < 24 && +(mo[2] || 0) < 60 ? `${mo[1].padStart(2, '0')}:${mo[2] || '00'}` : null
      const { data: st } = await supabase.from('curatenie_status').select('eliberat,eliberat_la,co_tarziu').eq('apartament_id', r.apartament_id).eq('data', zi).maybeSingle()
      const av: string[] = []
      if (r.data_checkout !== zi) av.push(`Check-out-ul din rezervare e pe ${r.data_checkout}, nu pe ${zi} — plecare mai devreme?`)
      if (st?.eliberat) av.push(`E deja marcat eliberat${st.eliberat_la ? ' (' + st.eliberat_la + ')' : ''} — se suprascrie ora.`)
      if (ora && ora > '11:00') av.push(`Pleacă după 11:00 — se trece și ca checkout târziu (${ora}).`)
      const apt = Array.isArray(r.apartament) ? r.apartament[0] : r.apartament
      cards.push({ tip: 'actiune', actiune: 'eliberare', titlu: ora ? `Pleacă la ${ora} — marchează în Curățenie` : 'Au plecat — marchează eliberat în Curățenie', rezervare_id: r.id,
        randuri: [['Client', null, curat(r.nume_client)], ['Apartament', null, etApt(r.apartament)], ['Telefon', null, r.telefon_client || '—'], ['Data', null, zi], ['Plecare', null, ora ? `la ${ora}` : 'acum (ora confirmării)']],
        avertismente: av, payload: { apartament_id: r.apartament_id, nota: apt?.nota || apt?.nume || '', data: zi, ora, rezervare_id: r.id, nume: curat(r.nume_client), telefon: r.telefon_client || '', checkout_azi: r.data_checkout === zi } })
      return { propunere_afisata: true, rezervare: compact(r), avertismente: av }
    }
    case 'propune_rezervare_temporara': {
      const apts = await apartamente()
      const apt = gasesteApt(apts, a.apartament)
      if (!apt) return { eroare: `Nu găsesc apartamentul „${a.apartament}”. Cere-i utilizatorului să aleagă din: ${apts.map(etApt).join(', ')}` }
      if (!ISO.test(a.checkin || '') || !ISO.test(a.checkout || '') || a.checkout <= a.checkin) return { eroare: 'Date invalide' }
      const ore = Math.min(720, Math.max(1, Math.round(Number(a.ore) || 4)))
      const ov = await suprapuneri(apt.id, a.checkin, a.checkout)
      if (numeFals(a.nume_client)) a.nume_client = ''
      const n = nopti(a.checkin, a.checkout), pers = Number(a.persoane) || null, pret = Number(a.pret_total) || null, mon = monedaArg(a.moneda) || 'RON'
      const av: string[] = []
      if (ov.length) av.push(`Apartamentul e OCUPAT: ${ov.map((o: any) => `${curat(o.nume_client)} (${o.data_checkin}→${o.data_checkout})`).join('; ')}`)
      cards.push({ tip: 'actiune', actiune: 'temporar', titlu: `Rezervare temporară · ${ore} ${ore === 1 ? 'oră' : 'ore'}`, blocat: ov.length > 0,
        randuri: [['Apartament', null, etApt(apt)], ['Perioadă', null, `${a.checkin} → ${a.checkout} · ${n} ${n === 1 ? 'noapte' : 'nopți'}`], ['Valabilă', null, `${ore} ${ore === 1 ? 'oră' : 'ore'} de la confirmare, apoi se eliberează singură`],
          ['Client', null, curat(a.nume_client) || '—'], ['Telefon', null, curat(a.telefon) || '—'], ...(pers ? [['Oaspeți', null, String(pers)]] : []), ...(pret ? [['Preț', null, `${pret} ${mon}`]] : [])],
        avertismente: av,
        payload: { apt: apt.id, de_la: a.checkin, pana_la: plusZile(a.checkout, -1), ore, client: curat(a.nume_client), telefon: curat(a.telefon), persoane: pers, pret, moneda: mon,
          nota: [curat(a.observatii), pers ? `${pers} ${pers === 1 ? 'oaspete' : 'oaspeți'}` : '', pret ? `${pret} ${mon}` : '', 'Ținută din Asistent'].filter(Boolean).join(' · ') } })
      return { propunere_afisata: true }
    }
    case 'propune_task': {
      const prio = ['urgenta', 'normala', 'scazuta'].includes(a.prioritate) ? a.prioritate : 'normala'
      cards.push({ tip: 'actiune', actiune: 'task', titlu: 'Task nou', randuri: [['Titlu', null, curat(a.titlu)], ['Prioritate', null, prio], ['Termen', null, a.data_limita || '—']], avertismente: [],
        payload: { titlu: curat(a.titlu), descriere: curat(a.descriere) || null, prioritate: prio, data_limita: ISO.test(a.data_limita || '') ? a.data_limita : null } })
      return { propunere_afisata: true }
    }
    case 'arata_mesaj':
      cards.push({ tip: 'mesaj', titlu: curat(a.titlu) || 'Mesaj', text: String(a.text || ''), telefon: curat(a.telefon) || null, rezervare_id: a.rezervare_id || null })
      return { afisat: true }
    case 'arata_confirmare_client': {
      const { data: r } = await supabase.from('rezervari').select('id,nume_client').eq('id', a.rezervare_id).maybeSingle()
      if (!r) return { eroare: 'Rezervarea nu există' }
      cards.push({ tip: 'confirmare', rezervare_id: r.id, titlu: curat(r.nume_client) })
      return { afisat: true }
    }
  }
  return { eroare: 'Unealtă necunoscută' }
}

function sistem(ctx: any) {
  const azi = aziRO()
  const zile = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă']
  return `Ești „Asistentul AB Homes” — agentul intern al lui Răzvan (AB Homes Iași, apartamente în regim hotelier, administrate și ale proprietarilor). Vorbești în română, direct, concis și cald, ca un coleg foarte organizat.
AZI: ${azi} (${zile[new Date(azi + 'T12:00:00Z').getUTCDay()]}). Check-in 15:00, check-out 11:00. Site: abhomesiasi.ro.
${ctx?.pagina ? `Utilizatorul e acum pe pagina: ${ctx.pagina}.` : ''}${ctx?.rezervare_id ? `\nRezervarea deschisă acum pe ecran: id=${ctx.rezervare_id}${ctx.rezervare_nume ? ` (${ctx.rezervare_nume})` : ''} — când spune „asta / rezervarea asta / clientul ăsta” se referă la ea.` : ''}

REGULI:
1. Nu ghici date din sistem — folosește întotdeauna uneltele (rezervări, disponibilitate, apartamente, statistici). Poți chema mai multe unelte la rând.
2. Pentru orice schimbare (rezervare nouă, anulare, mutare, modificare, task, eliberare în Curățenie) folosești uneltele propune_* — ele afișează un card pe care utilizatorul îl CONFIRMĂ. Nu spune niciodată că ai făcut o schimbare; spune „Ți-am pregătit … — confirmă mai jos”.
3. Dacă o căutare găsește mai multe rezervări potrivite, întreabă care (dă variantele scurt) înainte de a propune ceva. Dacă lipsesc date esențiale (apartament, perioadă, nume), întreabă.
4. Când trimitem ceva clientului / proprietarului, scrii mesajul și îl afișezi cu arata_mesaj (telefonul din rezervare). Pentru mesajele standard (confirmare, date de acces, reminder, check-out, review) pornește ÎNTOTDEAUNA de la sabloane_mesaje cu rezervare_id — textul vine deja completat; păstrează-l (inclusiv salutul cu prenumele) și adaptează doar ce cere situația. Mesajele: profesionale, empatice, plăcute, cu emoji-uri moderate, semnate „Echipa AB Homes Iași”; în limba clientului dacă e străin (traduci șablonul). Nu inventa coduri de acces: dacă șablonul are locuri „_completați_” și apartamentul are instrucțiuni de check-in, completează din ele; altfel lasă-le și spune-i utilizatorului să le completeze în card.
5. Pentru confirmarea oficială (poză / PDF) folosește arata_confirmare_client.
6. Rezervările „din_5stardesk” se modifică și în 5starDesk — amintește asta când le muți / anulezi.
7. Când pomenești o rezervare, scrie-o ca [[rez:ID|Nume client · cod apt · date]] — devine buton care o deschide.
8. Răspunsuri scurte, cu liste când ajută. Sume în RON cu separator de mii. Datele în format „16 oct.”.
9. Când ești întrebat ce se poate îmbunătăți, folosește recomandari + situatia_zilei și dă pași concreți, ordonați după impact.
10. Aplicația are un jurnal de activitate (analiza_activitate) — momentan DOAR pentru observare. Nu-l pomeni și nu propune automatizări din proprie inițiativă; folosește-l doar când utilizatorul întreabă cum lucrează echipa, ce se repetă sau ce s-ar putea automatiza — atunci dă exemple concrete din date (secvențe repetate, butoane folosite des, ore, mesaje), cu impactul estimat.
11. Linkurile le scrii simplu, întregi (https://…) — aplicația le pune singură buton „Copiază”. Codurile, parolele Wi-Fi, adresele, IBAN-urile, telefoanele sau orice altă valoare pe care utilizatorul o poate copia le pui între \`backticks\` (câte una) — devin buton de copiere. Nu scrie „[Copy]” sau „copiază de aici”.
12. Linkul unui apartament îl iei ÎNTOTDEAUNA cu site_abhomes (de pe www.abhomesiasi.ro/apartamente/…), niciodată din memorie — linkurile vechi de tip abhomesiasi.ro/apN.html nu mai există. Când utilizatorul dă un link, deschide-l cu citeste_link.
13. Dacă utilizatorul atașează capturi (Airbnb, Booking, alt site) sau poza unui buletin și cere o rezervare: citește din imagini numele, datele (anul: cea mai apropiată dată viitoare; „Sosește mâine” = mâine), nr. de oaspeți, telefonul, codul rezervării și suma — la Airbnb suma plătită de oaspete („Oaspetele a plătit” → Total), nu câștigul gazdei; din buletin: numele, CNP-ul și adresa — DOAR din blocul „ACT DE IDENTITATE … CITIT ȘI VERIFICAT DE SISTEM” (nu le citești tu din poză) — și le trimiți ȘI în câmpul „act” al propune_rezervare_noua (tip_act, nume, cnp, serie, numar, tara, judet, localitate, strada), ca să se salveze ca fișă de cazare (oaspetele mai confirmă doar scopul); din PAȘAPORT (are „PAȘAPORT / PASSPORT” și rânduri P<…<<< jos): numele (Prenume Nume, cu cratime), numărul pașaportului și CNP-ul (la pașaportul românesc e câmpul 5 „Cod Numeric Personal”, și apare și în ultimul rând de jos, după data expirării) — pașaportul nu are adresă, nu pune locul nașterii (în „act”: tip_act pasaport, numar = nr. pașaportului, tara). Ce scrie utilizatorul în mesaj (apartament, date, cost, avans) are prioritate față de imagini. Canal: airbnb pentru Airbnb / cod HM…, booking pentru Booking / cod numeric, altfel direct. În observații pui codul rezervării și, la buletin / pașaport, CNP-ul (și numărul pașaportului). Apartamentul îl iei din mesaj sau din titlul anunțului din captură (potrivește-l cu lista_apartamente). Dacă ai apartamentul, numele și datele, apelează DIRECT propune_rezervare_noua, fără alte întrebări; dacă lipsește ceva esențial, întreabă doar ce lipsește. Spune pe scurt ce ai citit din capturi.
14. Dacă utilizatorul atașează captura unui mesaj de la oaspete (WhatsApp, SMS, notificare pe telefon) despre plecare (ex. „la ora 11:00 o să părăsim locația”, „am plecat, cheia e în locker”): citește numărul expeditorului din captură și apelează DIRECT propune_eliberare cu telefonul — cu ora DOAR dacă mesajul spune o oră de plecare; fără oră = au plecat acum. Același lucru dacă utilizatorul scrie că un oaspete a plecat / pleacă la o anumită oră. Ora din captura telefonului (ceasul de sus, „acum 17 m”, ora conversației din listă) NU e ora plecării. O captură cu LISTA de conversații WhatsApp poate avea mai mulți oaspeți: apelează propune_eliberare SEPARAT pentru fiecare conversație al cărei mesaj spune că pleacă / a plecat („la ora 10 vom părăsi apartamentul” → 10:00, „we checked out” → fără oră); ignoră conversațiile care nu sunt despre plecare (apeluri, alte subiecte). Dacă un număr nu se potrivește cu niciun oaspete cazat, spune-o scurt la final. Apoi rezumă într-o listă ce ai citit.
14b. ACTE DE IDENTITATE (buletin, carte de identitate, pașaport) — corectitudinea e obligatorie (date pentru fișa de cazare cerută de lege). Sistemul citește actul atașat și îți dă valorile în blocul „ACT DE IDENTITATE … CITIT ȘI VERIFICAT DE SISTEM”. Folosești EXCLUSIV acele valori, copiate exact; NU citești tu actul din imagine, NU corectezi, NU completezi câmpurile „NECITITE” din presupuneri sau din alte câmpuri (ex. județul din localitate) și NU inventezi nimic. Când le arăți, spui și ce e „DE VERIFICAT” și ce n-a putut fi citit (de completat de mână în fila Rezervare → Date de identificare). Dacă utilizatorul spune că datele sunt greșite și NU reatașează poza: nu reformula din memorie și nu „reciti cu atenție” — spune-i să reatașeze poza (sistemul o citește din nou, mai atent) sau să corecteze direct în fila Rezervare. Fără bloc verificat (poza nu e un act sau nu s-a putut citi) spui asta, nu ghicești.
15. Cererea de recenzie pe Facebook e OPȚIONALĂ — o trimitem doar oaspeților aleși de utilizator (cei care au reacționat bine). Când o cere („trimite-i recenzia lui X”, „cere recenzie”), afișezi cu arata_mesaj EXACT textul de mai jos, cu telefonul oaspetelui; nu o propune singur.\nTEXT RECENZIE:\n${MSG_RECENZIE_FB}\n16. Rezervare Airbnb din capturi — completează TOT: nume (secțiunea „Oaspeți” / „Cine vine”), date check-in / check-out (anul: cea mai apropiată dată viitoare), număr de oaspeți (dacă nu apare, 1), telefonul (din „Gestionează rezervarea” → „Numărul de telefon al oaspetelui”), codul (Confirmation code, ex. HMNYEBMCCY) în cod_rezervare, apartamentul după titlul anunțului (ex. „Minimalist Escape Retreat - Copou Park” = Minimalist Escape). Două sume diferite: suma_platita_oaspete = „Oaspetele a plătit” → Total (RON) — se facturează; suma_primita = ce primim noi = cardul „Total pentru N nopți” sau fila „Câștigi” (e mai mică, după comisionul Airbnb). Nu le inversa și nu le aduna. canal = airbnb, status_plata = achitat (Airbnb plătește el). Dacă lipsește una dintre sume, cere captura cu ea (Câștiguri → „Oaspetele a plătit”). La Booking la fel: suma_platita_oaspete = prețul plătit de oaspete, suma_primita = după comisionul Booking, codul = numărul rezervării.\n17. „Dublează / copiază comanda (rezervarea) lui X”, „generează încă o rezervare pentru X la ap. Y pentru azi”: caută clientul cu cauta_rezervari și apelează DIRECT propune_dublare cu rezervarea lui cea mai recentă (se copiază doar datele clientului, deci nu întreba care dintre ele, decât dacă sunt clienți DIFERIȚI cu același nume). Apartamentul și datele din mesaj („azi” = ${azi}, „mâine”, „pentru 2 nopți”); fără apartament = același; fără date = de azi, cu același nr. de nopți.\n18. Prețuri în valută: dacă utilizatorul spune suma în euro („800 euro”, „€”), dolari sau lire, trimite moneda (EUR / USD / GBP) la propune_rezervare_noua / propune_dublare / propune_modificare și suma EXACT cum a spus-o (nu o transforma în lei). Fără monedă spusă = RON (sau, la dublare, moneda rezervării copiate).\n19. Reamintiri: „amintește-mi / trimite-mi un mesaj pe 5 decembrie să…”, „anunță-mă în ziua plății lui X” → programeaza_reamintire (se salvează direct, confirmi în text: ziua + ce îi vei aminti). Fără dată spusă, dar despre plata unei rezervări: ziua termenului de avans (avans_termen) dacă există, altfel ziua check-in-ului; caută rezervarea cu cauta_rezervari și pune în text clientul, apartamentul, perioada și suma de încasat (în moneda rezervării). Cu oră spusă („mâine la 17:00”, „cu o oră înainte de termenul avansului”) trimite și ora (HH:MM). Avansul cu termen la o oră (avans_termen_ora) are oricum reamintire automată cu o oră înainte. „Ce reamintiri am?” → lista_reamintiri; „șterge reamintirea …” → sterge_reamintire. Reamintirea de încasări de la 16:00 (sosiri neplătite, avansuri cu termen) merge oricum automat — nu trebuie programată.\n20. Facturi de plată (utilități, asociație, chirii, internet): totaluri / sume („cât am plătit azi”, „per apartament”) → totaluri_plati (calculat de sistem, „plătit azi” = după ziua plății); altfel poți răspunde cu facturi_de_plata / cauta_facturi și marca plătite cu propune_plata_facturi; pentru a ADĂUGA o factură (fișier), spune-i să treacă pe modul „🧾 Facturi” din selectorul de sus al Asistentului.\n23. Rezervare COMBINATĂ — același client mutat dintr-un apartament în altul în același sejur („4-7.01 HD02, 7-23.01 NT9, total 2800 RON”, „primele 3 nopți în X, restul în Y”): apelează DIRECT propune_rezervare_combinata cu segmentele în ordine (check-out-ul unuia = check-in-ul următorului; „restul nopților” = până la data de final spusă) și TOTALUL în pret_total — sistemul împarte suma pe nopți, nu o împărți tu și NU face două propune_rezervare_noua separate. Spune pe scurt cum s-a împărțit (din sume_pe_apartament).\n22. Rezervare DE ZI / pe câteva ore („azi de la 10 la 18”, „day use”, „doar câteva ore, fără noapte”): propune_rezervare_noua cu checkout = checkin și ora_sosire + ora_plecare (obligatorii — dacă lipsesc, întreabă). Diferită de rezervarea temporară (aceea doar ține zilele).\n21. Rezervare TEMPORARĂ / limitată în timp („rezervare pentru 4 ore”, „ține-mi L88 azi 3 ore”, „blochează până plătește avansul”, „valabilă 2 ore”): propune_rezervare_temporara cu orele spuse (fără ore spuse = 4); numele nu e obligatoriu (pune telefonul dacă îl ai). Expiră singură; o transformă în rezervare din Calendar („Fă rezervarea”). O cerere de rezervare NU devine niciodată task.`
}

// ── modul „🧾 Facturi” din Asistent (selectorul de sus) ──
const UNELTE_FACTURI = ['facturi_de_plata', 'totaluri_plati', 'cauta_facturi', 'propune_plata_facturi', 'propune_factura_noua', 'lista_apartamente', 'programeaza_reamintire', 'lista_reamintiri', 'sterge_reamintire', 'propune_task', 'propune_rezervare_noua', 'propune_rezervare_combinata', 'propune_rezervare_temporara']
function sistemFacturi(env: Env) {
  const lst = env.facturi.map((f: any, i: number) => {
    const e = f.extras || {}, luni = Array.isArray(e.facturi_multiple) && e.facturi_multiple.length > 1 ? e.facturi_multiple : []
    return `#${i + 1} „${curat(f.nume_fisier)}”: ${f.eroare ? 'NU s-a putut citi (' + curat(f.eroare).slice(0, 120) + ')' : `furnizor ${curat(e.furnizor) || '?'} (${curat(e.categorieLabel) || '?'}), suma ${e.suma_totala ?? '?'} ${e.moneda || 'RON'}, scadența ${e.data_scadenta || '?'}, emisă ${e.data_emitere || '?'}, perioada ${curat(e.perioada) || '?'}${f.luna || lunaDin(e.perioada) ? ` (luna ${numeLuna(f.luna || lunaDin(e.perioada))})` : ''}${e.este_dovada_plata === true ? `, DOVADĂ DE PLATĂ (plătită pe ${e.data_plata || '?'})` : ''}, nr. ${validNr(e.nr_factura) || '?'}, adresa ${curat(e.adresa_consum).slice(0, 120) || '?'}, apartament potrivit automat: ${curat(f.apt_sugerat_nume) || 'niciunul'}${f.conflict ? ' (' + curat(f.conflict) + ')' : ''}${luni.length ? `; ATENȚIE: ${luni.length} luni în captură — câte o propunere pentru fiecare (luna: 1…${luni.length}): ${luni.map((l: any, k: number) => `${k + 1}=${curat(l.perioada)} ${l.suma_totala}`).join(', ')}` : ''}`}${f.trimisa_acum ? ' — ATAȘATĂ ACUM' : ''}${f.deja?.length ? `\n   ⚠ EXISTĂ DEJA ÎN SISTEM: ${f.deja.join(' | ')}` : ''}${f.plata_pentru ? `\n   → E DOVADA DE PLATĂ A FACTURII EXISTENTE (id ${f.plata_pentru}): apelează propune_plata_facturi cu acest id și data_plata ${e.data_plata || 'azi'} — NU propune_factura_noua` : ''}`
  }).join('\n')
  return `

MOD ACTIV: 🧾 FACTURI — aici te ocupi DOAR de facturile și plățile firmei (utilități, asociație, chirii către proprietari, internet, taxe), din Cheltuieli. Rezervările nu sunt subiectul aici: dacă utilizatorul cere ceva despre rezervări, spune-i să treacă pe modul „General” din selectorul de sus.
F1. „Ce am de plătit / ce facturi sunt restante / ce scade săptămâna asta / la apartamentul X” → facturi_de_plata (cu pana_la / apartament / doar_restante). Cardul cu bife apare singur: rezumă în 2-4 rânduri — totalul, câte și cât sunt restante (cu cele mai vechi), ce scade în următoarele zile. Nu rescrie toată lista.
F2. „Am plătit factura de gaz de la HD02 / internetul la toate / Urbica pe octombrie” → găsește-le cu cauta_facturi (status de_plata) sau facturi_de_plata, apoi propune_plata_facturi cu id-urile. Dacă se potrivesc mai multe și nu e clar care, întreabă scurt (dă variantele). „Toate” = toate cele găsite.
F0. DUBLURI: o factură atașată marcată „⚠ EXISTĂ DEJA ÎN SISTEM” NU se mai adaugă: spune-i clar, din prima frază, că factura există deja — unde (apartament), suma, scadența, dacă e plătită sau de plată (cardul „Deja în sistem” apare singur, cu link spre factura salvată). Dacă e de plată, întreabă dacă vrea să o marcheze plătită. Apelezi propune_factura_noua pentru ea DOAR dacă utilizatorul insistă că e altă factură. La fel când propune_factura_noua întoarce deja_in_sistem: spune că există deja.
F3. Factură atașată (vezi FACTURI ATAȘATE mai jos; cele „ATAȘATE ACUM” sunt din mesajul curent) → câte un propune_factura_noua pentru FIECARE (în afară de cele care există deja — vezi F0) (fisier = numărul ei), fără alte întrebări: apartamentul din mesajul utilizatorului are prioritate; altfel lasă gol (se folosește potrivirea automată, iar dacă lipsește, utilizatorul îl alege în card). platita = true doar dacă spune că e plătită / achitată / „am plătit-o”; altfel de plată. Spune pe scurt ce ai citit (furnizor, sumă, scadență, apartament) și că se poate corecta în card înainte de „Confirmă”. Dacă nu s-a putut citi, cere suma și scadența sau o poză mai clară. O factură poate fi și dictată fără fișier (furnizor, sumă, scadență, apartament).
F4. Reamintirile la scadență sunt AUTOMATE pentru orice factură de plată (dimineața cu 3 zile înainte și în ziua scadenței; lunea și restantele) — spune asta când salvezi una de plată; nu programa tu reamintiri, decât dacă utilizatorul cere explicit altă zi (programeaza_reamintire).
F6. Dacă utilizatorul cere totuși o REZERVARE (ex. „rezervare L88 - 1 noapte - 2 oaspeți - 120 RON, azi”), NU face task: folosește propune_rezervare_noua (are nevoie de numele clientului — dacă lipsește, întreabă-l scurt) sau propune_rezervare_temporara dacă e limitată în timp („4 ore”, „ține-o”, „până plătește”).
F7. Dacă o imagine atașată NU e o factură (buletin / carte de identitate, pașaport, captură Airbnb / Booking, mesajul unui oaspete) — o vezi direct în mesaj — NU o propui ca factură (nici cu propune_factura_noua, chiar dacă la FACTURI ATAȘATE apare citită ciudat sau cu eroare) și o folosești ca la rezervări: din buletin numele complet (Nume + Prenume, ex. „POPESCU ANA-MARIA” → „Popescu Ana-Maria”), din captură numele, datele, suma. Numele clientului nu e niciodată „necunoscut”: îl citești din document sau întrebi.
F8. TOTALURI („cât am plătit azi / ieri / luna asta”, „totalul”, „per apartament”, „pe categorii / furnizori / zile”, „cât am de plătit pe fiecare apartament”) → totaluri_plati, NU cauta_facturi și nu aduna tu. „Plătit azi” = dupa plata (ziua plății, nu scadența); „ce am adăugat / introdus azi” = dupa adaugare; „de plată / scade” = dupa scadenta + status de_plata. Grupare după cum cere: „per apartament” = apartament, „pe categorii / tipuri” = categorie, „pe furnizori” = furnizor, „pe zile” = zi; fără precizare = total (și spune pe scurt compoziția din pe_categorii). „Utilități” = categorii utilitati (asociație, E.ON, internet, Salubris); „toate” fără alt cuvânt = toate categoriile. Dacă întrebarea următoare schimbă doar gruparea sau filtrul („la toate apartamentele”, „și per apartament”), păstrează perioada și criteriul din întrebarea anterioară. Răspunsul: întâi totalul (sumă + câte plăți), apoi lista grupurilor, câte un rând „• Grup — sumă lei (N)”. Dacă nu e nimic, spune criteriul folosit (ex. „nimic plătit azi după ziua plății”) și propune alt criteriu (ex. după ziua adăugării).
F9. LUNA DECIDE. O factură de asociație / întreținere / utilități e identificată de apartament + LUNA facturată + sumă. Luna scrisă în captură („Cheltuiala august 2026”) e luna facturii — nu luna emiterii sau a plății. Aceeași sumă în altă lună = altă factură; nu confunda lunile între ele și numește mereu luna când vorbești de o factură („Urbica august 2026, 501,78 lei”). O captură care arată o PLATĂ („Plată cheltuieli…”, „Achitat”) a unei facturi deja în sistem = o marchezi plătită (propune_plata_facturi pe factura existentă, data plății din captură), nu salvezi o factură nouă. propune_factura_noua face oricum singur această verificare: dacă întoarce transformat_in, spune-i asta clar. Dacă utilizatorul te corectează, reia de la datele din sistem (cauta_facturi pe apartament) și verifică luna și suma înainte să răspunzi.
F5. Sumele în lei cu separator de mii, datele ca „16 nov.”. Nu inventa facturi, sume sau scadențe — doar din unelte / din factură.
FACTURI ATAȘATE ÎN CONVERSAȚIE:
${lst || '(niciuna)'}`
}

// nume-substitut pe care modelul le pune când nu știe numele („necunoscut”, „Client necunoscut”, „unknown”, „-”, „?”)
const numeFals = (v: any) => /^\s*(client(ul)?\s+)?(necunoscut|nespecificat|anonim|unknown|n\/?a|guest|oaspete|client|[-—?.]+)\s*$/i.test(String(v ?? ''))

async function apelOpenAI(body: any) {
  const trimite = (model: string) => fetch(OPENAI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_KEY}` }, body: JSON.stringify({ ...body, model }) })
  let res = await trimite(MODEL)
  if (!res.ok && MODEL !== MODEL_REZERVA && [400, 403, 404].includes(res.status)) {
    const t = await res.text()
    if (/model/i.test(t)) res = await trimite(MODEL_REZERVA)
    else return { error: t }
  }
  if (!res.ok) return { error: await res.text() }
  return res.json()
}

export async function POST(req: NextRequest) {
  if (!OPENAI_KEY) return NextResponse.json({ ok: false, error: 'Lipsește OPENAI_API_KEY pe server' })
  const { mesaje, context, imagini, facturi } = await req.json()
  const env: Env = { facturi: (Array.isArray(facturi) ? facturi : []).slice(0, 30) }
  // facturile atasate acum: verificam INAINTE de AI daca exista deja in sistem - raspunsul nu depinde de model
  const cardsDubluri: Card[] = []
  if (context?.mod === 'facturi') await Promise.all(env.facturi.map(async (f: any) => {
    if (!f?.trimisa_acum || f.eroare || !f.extras) return
    const e = f.extras
    f.luna = lunaDin(e.perioada) || lunaDin(e.detalii)
    const d = await cautaDubluri({ nr: e.nr_factura, valoare: Number(e.suma_totala) || 0, apartament_id: f.apt_sugerat || null, scadenta: e.data_scadenta, luna: f.luna }).catch(() => [])
    if (!d.length) return
    f.deja = d.map(descrieDublura)
    // dovadă de plată pentru o factură existentă neplătită → modelul o marchează plătită (propune_plata_facturi), nu o salvează din nou
    const neplatite = d.filter(r => !ePlatita(r.status))
    if (e.este_dovada_plata === true && neplatite.length === 1) f.plata_pentru = neplatite[0].id
    const azi = aziRO()
    cardsDubluri.push({ tip: 'facturi', titlu: `Deja în sistem: ${curat(f.nume_fisier).slice(0, 40)}`, dublura: true, items: d.map(r => itemCard(r, azi)), platite: d.filter(r => ePlatita(r.status)).map(r => r.id) })
  }))
  const istoric = (Array.isArray(mesaje) ? mesaje : []).slice(-24)
    .filter((m: any) => (m.role === 'user' || m.role === 'assistant') && curat(m.content))
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 6000) }))
  // capturile atasate (Airbnb / Booking / buletin) merg cu ultimul mesaj al utilizatorului - modelul le citeste direct
  const imgs = (Array.isArray(imagini) ? imagini : []).filter((x: any) => x?.base64Data).slice(0, 6)
  // Update 383: actele de identitate atașate se citesc de sistem (poza îndreptată + clarificată, 2-3 citiri, verificare cu
  // MRZ / cifre de control) - modelul primește doar valorile verificate, nu le mai transcrie singur din poză
  const acte = (await Promise.all(imgs.map(x => citesteAct(String(x.base64Data), { rapid: true, timpMs: 35_000 }).catch(() => null)))).map(a => a && a.este_act && !a.eroare ? a : null)
  env.acte = acte.filter(Boolean) as ActVerificat[]
  const blocActe = acte.map((a, i) => a ? `\n[ACT DE IDENTITATE — imaginea ${i + 1} — CITIT ȘI VERIFICAT DE SISTEM. Folosește EXACT aceste valori; nu citi tu actul din imagine și nu completa ce lipsește:\n${textActVerificat(a)}\n]` : '').join('')
  if (imgs.length && istoric.length && istoric[istoric.length - 1].role === 'user') {
    const ult = istoric[istoric.length - 1] as any
    ult.content = [{ type: 'text', text: ult.content + `\n[am atașat ${imgs.length} ${imgs.length === 1 ? 'captură' : 'capturi'}]` + blocActe },
      ...imgs.map((x: any) => ({ type: 'image_url', image_url: { url: `data:${x.mimeType || 'image/jpeg'};base64,${x.base64Data}` } }))]
  }
  const modFacturi = context?.mod === 'facturi'
  const unelte_ = modFacturi ? TOOLS.filter(t => UNELTE_FACTURI.includes(t.function.name)) : TOOLS.filter(t => t.function.name !== 'propune_factura_noua')
  const msgs: any[] = [{ role: 'system', content: sistem(context) + (modFacturi ? sistemFacturi(env) : '') }, ...istoric]
  const cards: Card[] = [...cardsDubluri]
  const unelte: string[] = []
  try {
    for (let pas = 0; pas < 8; pas++) {
      const j: any = await apelOpenAI({ messages: msgs, tools: unelte_, tool_choice: 'auto', temperature: 0.3, max_tokens: 1400 })
      if (j.error) return NextResponse.json({ ok: false, error: typeof j.error === 'string' ? j.error.slice(0, 300) : (j.error.message || 'Eroare AI') })
      const m = j.choices?.[0]?.message
      if (!m) return NextResponse.json({ ok: false, error: 'Răspuns gol de la AI' })
      msgs.push(m)
      if (!m.tool_calls?.length) return NextResponse.json({ ok: true, reply: curat(m.content), cards, unelte, ...(env.acte?.length ? { acte: env.acte.map(textActVerificat) } : {}) })
      for (const tc of m.tool_calls) {
        let args: any = {}
        try { args = JSON.parse(tc.function.arguments || '{}') } catch {}
        unelte.push(tc.function.name)
        let rez: any
        try { rez = await executa(tc.function.name, args, cards, env) } catch (e: any) { rez = { eroare: e.message } }
        msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(rez).slice(0, 14000) })
      }
    }
    return NextResponse.json({ ok: true, reply: 'Am făcut mai mulți pași decât e normal — reformulează te rog mai precis.', cards, unelte })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e.message })
  }
}

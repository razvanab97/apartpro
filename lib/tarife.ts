// Setare prețuri (cerut direct: „o secțiune de setare de prețuri, cât mai intuitivă, simplă și funcțională; prețuri pentru
// fiecare apartament care să se ducă pe Booking, Airbnb și pe site; ideea de a pune preț mai mare, astfel încât cu reducerea
// de pe Booking și Airbnb să ajungem la același preț pe care-l dorim să-l încasăm; strategii de smart prices, ca să
// acoperim cheltuielile și să facem profit” + „o comandă: scade prețul cu 5% astăzi la toate locațiile”).
// Fără migrare: totul stă în setari, cheia `tarife_v1`. Funcțiile de aici sunt pure (fără bază), folosite de pagina
// /tarife și de previzualizarea 5starDesk PMS Connect (lib/pms5sd `rates`).
//
// Modelul: pentru fiecare apartament alegi prețul pe care vrei să-l ÎNCASEZI pe noapte (net). Strategiile îl ajustează
// pe zile (weekend, ocupare, ultimul minut, goluri, perioade speciale, comenzi rapide), fără să coboare sub minim.
// Pe fiecare canal se afișează prețul „de listă”: net / ((1 - comision) × (1 - reducere)), rotunjit în sus.

export const CHEIE_TARIFE = 'tarife_v1'

export type Canal = 'booking' | 'airbnb' | 'site'
export const CANALE: { k: Canal; nume: string }[] = [{ k: 'booking', nume: 'Booking' }, { k: 'airbnb', nume: 'Airbnb' }, { k: 'site', nume: 'Site / direct' }]
export type SetareCanal = { comision: number; reducere: number }
export type TarifApt = { pret: number; minim?: number | null; minNopti?: number | null; costLunar?: number | null }
// o ajustare pe o perioadă: perioadă specială (sărbători, evenimente) sau comandă rapidă
// tip: procent (+/-%), suma (+/- lei la net), fix (prețul net devine exact valoarea)
export type Ajustare = { id: string; nume: string; de_la: string; pana_la: string; apt: string; tip: 'procent' | 'suma' | 'fix' | 'baza'; valoare: number; minNopti?: number | null; sursa?: 'perioada' | 'comanda' | 'manual'; creat_la?: string }
// Update 312 (cerut direct: „preț crescător de duminică până sâmbătă, cu vineri și sâmbătă mai ridicate; prețurile pe întreg
// anul, cu 10% mai mare și minim 2 nopți pentru lunile 3-7 anul viitor, iar cu cât trece o lună regula trece la 4-8, ca să avem
// mereu deschis, dar cu prețuri și rezervări cu sens, să nu ne blocheze o singură zi; zile pe an în Iași cu cerere mai mare”):
// - zileSapt: procent pe fiecare noapte a săptămânii (0 = duminică … 6 = sâmbătă); înlocuiește vechea regulă „weekend”
// - departe: lunile [luna curentă + deLa, + deLa + luni - 1] (calendaristic, se mută singur în fiecare lună) +% și min. nopți
// - zileCerere: zile care se repetă în fiecare an (dată fixă sau legată de Paștele ortodox), +% și min. nopți
export type ZiCerere = { id: string; nume: string; tip: 'data' | 'paste'; de?: string; pana?: string; offDe?: number; offPana?: number; procent: number; minNopti?: number | null; activ: boolean }
export type Smart = {
  weekend: { activ: boolean; procent: number }   // păstrat doar pentru setările vechi (se transformă în zileSapt)
  zileSapt: { activ: boolean; procente: number[] }
  departe: { activ: boolean; deLa: number; luni: number; procent: number; minNopti: number }
  ocupare: { activ: boolean; prag: number; procent: number }
  ultimulMinut: { activ: boolean; zile: number; procent: number }
  gol: { activ: boolean; nopti: number; procent: number }
  ocupareTinta: number   // % - pentru pragul de acoperire a cheltuielilor
  profit: number         // % peste prag, pentru prețul recomandat
}
export type SetariTarife = { canale: Record<Canal, SetareCanal>; apts: Record<string, TarifApt>; ajustari: Ajustare[]; smart: Smart; zileCerere: ZiCerere[]; trimis5sd: Canal }

export const IMPLICIT: SetariTarife = {
  canale: { booking: { comision: 15, reducere: 10 }, airbnb: { comision: 15, reducere: 0 }, site: { comision: 0, reducere: 0 } },
  apts: {},
  ajustari: [],
  zileCerere: [],
  smart: {
    weekend: { activ: true, procent: 15 },
    zileSapt: { activ: true, procente: [0, 2, 4, 6, 8, 20, 25] },
    departe: { activ: true, deLa: 4, luni: 5, procent: 10, minNopti: 2 },
    ocupare: { activ: true, prag: 70, procent: 10 },
    ultimulMinut: { activ: true, zile: 3, procent: 10 },
    gol: { activ: true, nopti: 2, procent: 15 },
    ocupareTinta: 65,
    profit: 25,
  },
  trimis5sd: 'booking',
}

const num = (v: any, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d }
export function parseTarife(v: string | null | undefined): SetariTarife {
  let x: any = {}
  try { x = JSON.parse(v || '{}') || {} } catch { x = {} }
  const c = x.canale || {}, s = x.smart || {}, I = IMPLICIT.smart
  const canal = (k: Canal) => ({ comision: num(c[k]?.comision, IMPLICIT.canale[k].comision), reducere: num(c[k]?.reducere, IMPLICIT.canale[k].reducere) })
  const reg = <T extends Record<string, any>>(o: any, d: T): T => { const r: any = { ...d }; for (const k of Object.keys(d)) if (o && o[k] !== undefined) r[k] = typeof d[k] === 'boolean' ? !!o[k] : num(o[k], d[k]); return r }
  return {
    canale: { booking: canal('booking'), airbnb: canal('airbnb'), site: canal('site') },
    apts: x.apts && typeof x.apts === 'object' ? x.apts : {},
    ajustari: Array.isArray(x.ajustari) ? x.ajustari.filter((a: any) => a && a.id && a.de_la && a.pana_la && a.apt && ['procent', 'suma', 'fix', 'baza'].includes(a.tip)) : [],
    smart: { weekend: reg(s.weekend, I.weekend),
      // setari vechi fara zileSapt: regula de weekend devine curba (vineri + sambata cu procentul ei)
      zileSapt: Array.isArray(s.zileSapt?.procente) && s.zileSapt.procente.length === 7
        ? { activ: s.zileSapt.activ !== false, procente: s.zileSapt.procente.map((v: any) => num(v, 0)) }
        : s.weekend ? { activ: s.weekend.activ !== false, procente: [0, 0, 0, 0, 0, num(s.weekend.procent, 15), num(s.weekend.procent, 15)] } : { ...I.zileSapt, procente: [...I.zileSapt.procente] },
      departe: reg(s.departe, I.departe),
      ocupare: reg(s.ocupare, I.ocupare), ultimulMinut: reg(s.ultimulMinut, I.ultimulMinut), gol: reg(s.gol, I.gol), ocupareTinta: num(s.ocupareTinta, I.ocupareTinta), profit: num(s.profit, I.profit) },
    zileCerere: Array.isArray(x.zileCerere) ? x.zileCerere.filter((z: any) => z && z.id && (z.tip === 'paste' || (/^\d\d-\d\d$/.test(z.de) && /^\d\d-\d\d$/.test(z.pana)))) : [],
    trimis5sd: ['booking', 'airbnb', 'site'].includes(x.trimis5sd) ? x.trimis5sd : 'booking',
  }
}

// ── Paștele ortodox (algoritmul Meeus pentru calendarul iulian, + 13 zile pentru 1900-2099)
export function pasteOrtodox(an: number) {
  const a = an % 4, b = an % 7, c = an % 19, d = (19 * c + 15) % 30, e = (2 * a + 4 * b - d + 34) % 7
  const luna = Math.floor((d + e + 114) / 31), zi = (d + e + 114) % 31 + 1
  return plusZile(`${an}-${String(luna).padStart(2, '0')}-${String(zi).padStart(2, '0')}`, 13)
}
// intervalul de nopți [de, pana] al unei zile cu cerere în anul `an` (o perioadă peste Revelion trece în anul următor)
export function intervalCerere(z: ZiCerere, an: number): [string, string] {
  if (z.tip === 'paste') { const p = pasteOrtodox(an); return [plusZile(p, z.offDe ?? -2), plusZile(p, z.offPana ?? 0)] }
  const de = `${an}-${z.de}`, pana = (z.pana as string) < (z.de as string) ? `${an + 1}-${z.pana}` : `${an}-${z.pana}`
  return [de, pana]
}
export const ziCerereLa = (zile: ZiCerere[], zi: string) => {
  const an = +zi.slice(0, 4)
  return zile.filter(z => z.activ && [an - 1, an].some(y => { const [a, b] = intervalCerere(z, y); return a <= zi && zi <= b }))
}
// următoarea apariție (pentru afișare)
export function urmatoareaCerere(z: ZiCerere, azi: string): [string, string] { const an = +azi.slice(0, 4); for (const y of [an - 1, an, an + 1]) { const r = intervalCerere(z, y); if (r[1] >= azi) return r } return intervalCerere(z, an + 1) }
// zile cunoscute cu cerere mare în Iași - propuneri, editabile (datele evenimentelor care se schimbă în fiecare an le adaugi tu)
export const ZILE_IASI: Omit<ZiCerere, 'id'>[] = [
  { nume: 'Revelion', tip: 'data', de: '12-30', pana: '01-01', procent: 50, minNopti: 2, activ: true },
  { nume: 'Crăciun', tip: 'data', de: '12-24', pana: '12-26', procent: 20, minNopti: 2, activ: true },
  { nume: 'Paștele ortodox (vineri – duminică)', tip: 'paste', offDe: -2, offPana: 0, procent: 25, minNopti: 2, activ: true },
  { nume: 'Hramul Sf. Parascheva / Sărbătorile Iașului', tip: 'data', de: '10-11', pana: '10-14', procent: 40, minNopti: 2, activ: true },
  { nume: '1 Decembrie', tip: 'data', de: '11-29', pana: '11-30', procent: 15, minNopti: null, activ: true },
  { nume: '1 Mai', tip: 'data', de: '04-30', pana: '05-01', procent: 15, minNopti: null, activ: true },
]

// lunile acoperite acum de regula „departe”: [prima zi, ultima zi] (calendaristic, relativ la luna curentă)
export function fereastraDeparte(azi: string, deLa: number, luni: number): [string, string] {
  const d = new Date(azi.slice(0, 7) + '-01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + deLa)
  const de = d.toISOString().slice(0, 10); d.setUTCMonth(d.getUTCMonth() + Math.max(1, luni))
  return [de, plusZile(d.toISOString().slice(0, 10), -1)]
}

// ── date
export const plusZile = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const zileIntre = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000)
export const ziSapt = (iso: string) => new Date(iso + 'T12:00:00Z').getUTCDay()   // 0 = duminică
export const eWeekend = (iso: string) => { const d = ziSapt(iso); return d === 5 || d === 6 }   // nopțile de vineri și sâmbătă
export const ZILE_SAPT = ['Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă']
export const zz = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`

// ── canale: ce pui pe platformă ca să încasezi `net`
export const factorCanal = (s: SetareCanal) => Math.max(0.05, (1 - s.comision / 100) * (1 - s.reducere / 100))
export const pretLista = (net: number, s: SetareCanal) => net > 0 ? Math.ceil(net / factorCanal(s)) : 0
export const incasatDinLista = (lista: number, s: SetareCanal) => Math.round(lista * factorCanal(s))
// încasatul întreg pentru care prețul de listă iese EXACT cel scris (grila, Update 321): 350 pe Booking rămâne 350, nu 351
// (cu bani, ca nu orice preț de listă se obține dintr-un încasat întreg - la Booking pasul e ~1,3 lei)
export function netPentruLista(lista: number, s: SetareCanal) {
  let n = Math.round(lista * factorCanal(s) * 100) / 100
  for (let i = 0; i < 5 && pretLista(n, s) > lista; i++) n = Math.round((n - 0.01) * 100) / 100
  for (let i = 0; i < 5 && pretLista(n, s) < lista; i++) n = Math.round((n + 0.01) * 100) / 100
  return n
}

// ── cheltuieli: pragul de acoperire pe noapte vândută și prețul recomandat
export function prag(costLunar: number, ocupareTinta: number) { return costLunar > 0 && ocupareTinta > 0 ? Math.ceil(costLunar / (30 * ocupareTinta / 100)) : 0 }
export function recomandat(costLunar: number, sm: Smart) { const p = prag(costLunar, sm.ocupareTinta); return p ? Math.ceil(p * (1 + sm.profit / 100) / 5) * 5 : 0 }
// minimul efectiv: cel scris de tine; altfel pragul de acoperire (dacă știm cheltuielile); altfel 70% din preț
// Update 324: apartament fără „Vreau să încasez” -> prețul standard (Apartamente → Preț RON/n) e luat drept prețul de LISTĂ
// pe canalul trimis la 5starDesk (azi, duminică, rămâne exact cel standard), iar strategiile smart (zilele săptămânii,
// „calendar deschis tot anul” cu +% și minim de nopți, zile cu cerere, gol, ultimul minut) se aplică și lui.
export function tarifEfectiv(set: SetariTarife, aptId: string, pretStandard?: number | null): { t: TarifApt; standard: boolean } | null {
  const t = set.apts[aptId]
  if (t && Number(t.pret) > 0) return { t, standard: false }
  const ps = Number(pretStandard) || 0
  if (ps > 0) return { t: { ...(t || {}), pret: netPentruLista(ps, set.canale[set.trimis5sd]) }, standard: true }
  return null
}
export function minimEfectiv(t: TarifApt, sm: Smart) { if (Number(t.minim) > 0) return Number(t.minim); const p = prag(Number(t.costLunar) || 0, sm.ocupareTinta); return p || Math.round((Number(t.pret) || 0) * 0.7) }

// ── calculul pe o noapte
export type Rez = { apartament_id: string | null; data_checkin: string; data_checkout: string; status_rezervare?: string | null; camera_semnalata?: string | null }
export type Blocare = { apt: string; de_la: string; pana_la: string; motiv?: string }
export type ZiPret = { zi: string; net: number; minNopti: number; stare: 'liber' | 'ocupat' | 'blocat'; motive: string[]; motivBlocare?: string }
const rezActiva = (r: Rez) => r.status_rezervare !== 'anulata' && r.camera_semnalata !== 'NEALOCAT'

export function ajustariPentru(ajustari: Ajustare[], aptId: string, zi: string) {
  return ajustari.filter(a => (a.apt === 'toate' || a.apt === aptId) && a.de_la <= zi && zi <= a.pana_la)
}

// ocuparea apartamentului în luna nopții (nopți ocupate / nopțile lunii)
function ocupareLuna(rez: Rez[], zi: string) {
  const luna = zi.slice(0, 7), prima = luna + '-01', d = new Date(prima + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1)
  const urm = d.toISOString().slice(0, 10), total = zileIntre(prima, urm)
  let ocup = 0
  for (const r of rez) { const a = r.data_checkin > prima ? r.data_checkin : prima, b = r.data_checkout < urm ? r.data_checkout : urm; if (b > a) ocup += zileIntre(a, b) }
  return Math.min(100, Math.round(ocup / total * 100))
}

export function calculeazaZile(o: { aptId: string; t: TarifApt; set: SetariTarife; rez: Rez[]; blocari: Blocare[]; azi: string; de: string; zile: number }): ZiPret[] {
  const { aptId, t, set, azi } = o, sm = set.smart
  const rez = o.rez.filter(r => r.apartament_id === aptId && rezActiva(r))
  const bl = o.blocari.filter(b => b.apt === aptId)
  const ocupat = (z: string) => rez.some(r => r.data_checkin <= z && z < r.data_checkout)
  const blocat = (z: string) => bl.find(b => b.de_la <= z && z <= b.pana_la)
  const liber = (z: string) => !ocupat(z) && !blocat(z)
  const min = minimEfectiv(t, sm), baza = Number(t.pret) || 0
  const cacheOcup: Record<string, number> = {}
  const fDep = fereastraDeparte(azi, sm.departe.deLa, sm.departe.luni)
  const out: ZiPret[] = []
  for (let i = 0; i < o.zile; i++) {
    const zi = plusZile(o.de, i), motive: string[] = []
    // Update 330: „preț de bază” pe o perioadă (ex. VM07 decembrie - februarie 250 pe Booking) - înlocuiește baza
    // apartamentului, iar strategiile smart și restul ajustărilor se aplică peste el; valoarea e prețul pe canalul trimis
    const bz = ajustariPentru(set.ajustari, aptId, zi).filter(a => a.tip === 'baza' && a.sursa !== 'manual').pop()
    const bazaZi = bz && bz.valoare > 0 ? netPentruLista(bz.valoare, set.canale[set.trimis5sd]) : baza
    let net = bazaZi, minNopti = Math.max(1, Number(t.minNopti) || 1)
    if (sm.zileSapt.activ) { const pz = sm.zileSapt.procente[ziSapt(zi)] || 0; if (pz) { net *= 1 + pz / 100; motive.push(`${ZILE_SAPT[ziSapt(zi)]} ${pz > 0 ? '+' : ''}${pz}%`) } }
    if (sm.departe.activ && zi >= fDep[0] && zi <= fDep[1]) {
      if (sm.departe.procent) { net *= 1 + sm.departe.procent / 100; motive.push(`Rezervare din timp (${zz(fDep[0])} – ${zz(fDep[1])}) +${sm.departe.procent}%`) }
      if (sm.departe.minNopti > 0) minNopti = Math.max(minNopti, sm.departe.minNopti)
    }
    const zc = ziCerereLa(set.zileCerere || [], zi)
    if (zc.length) { const top = zc.reduce((a, b) => b.procent > a.procent ? b : a); if (top.procent) { net *= 1 + top.procent / 100; motive.push(`🔥 ${top.nume} +${top.procent}%`) }
      for (const z of zc) if (Number(z.minNopti) > 0) minNopti = Math.max(minNopti, Number(z.minNopti)) }
    if (sm.ocupare.activ && sm.ocupare.procent) {
      const k = zi.slice(0, 7); const oc = cacheOcup[k] ??= ocupareLuna(rez, zi)
      if (oc >= sm.ocupare.prag) { net *= 1 + sm.ocupare.procent / 100; motive.push(`Luna e ocupată ${oc}% → +${sm.ocupare.procent}%`) }
    }
    // perioade speciale și comenzi rapide: întâi prețul fix (cel mai nou), apoi procentele și sumele, în ordinea adăugării
    // prețul pus de mână în grilă (Update 321) e FINAL: nu se mai aplică nimic peste el (vezi la final)
    const ajToate = ajustariPentru(set.ajustari, aptId, zi), man = ajToate.filter(a => a.sursa === 'manual' && a.apt === aptId).pop()
    const aj = ajToate.filter(a => a.sursa !== 'manual' && a.tip !== 'baza')
    const fix = aj.filter(a => a.tip === 'fix').pop()
    if (fix) { net = fix.valoare; motive.push(`${fix.nume}: ${fix.valoare} lei`) }
    for (const a of aj.filter(a => a.tip !== 'fix')) {
      if (a.tip === 'procent') net *= 1 + a.valoare / 100; else net += a.valoare
      motive.push(`${a.nume}: ${a.valoare > 0 ? '+' : ''}${a.valoare}${a.tip === 'procent' ? '%' : ' lei'}`)
    }
    for (const a of aj) if (Number(a.minNopti) > 0) minNopti = Math.max(minNopti, Number(a.minNopti))
    if (bz && Number(bz.minNopti) > 0) minNopti = Math.max(minNopti, Number(bz.minNopti))
    const lib = liber(zi)
    if (lib) {
      // gol între rezervări: nopți libere prinse între o plecare și o sosire
      if (sm.gol.activ && sm.gol.nopti > 0) {
        let st = 0, dr = 0
        while (st < sm.gol.nopti + 1 && liber(plusZile(zi, -(st + 1))) && plusZile(zi, -(st + 1)) >= azi) st++
        while (dr < sm.gol.nopti + 1 && liber(plusZile(zi, dr + 1))) dr++
        const lung = st + dr + 1, inchisSt = !liber(plusZile(zi, -(st + 1))) || plusZile(zi, -(st + 1)) < azi
        if (lung <= sm.gol.nopti && inchisSt && !liber(plusZile(zi, dr + 1)) && ocupat(plusZile(zi, dr + 1))) {
          if (sm.gol.procent) { net *= 1 - sm.gol.procent / 100; motive.push(`Gol de ${lung} ${lung === 1 ? 'noapte' : 'nopți'} între rezervări −${sm.gol.procent}%`) }
          minNopti = Math.min(minNopti, lung)
        }
      }
      const zileRamase = zileIntre(azi, zi)
      if (sm.ultimulMinut.activ && sm.ultimulMinut.procent && zileRamase >= 0 && zileRamase < sm.ultimulMinut.zile) { net *= 1 - sm.ultimulMinut.procent / 100; motive.push(`Ultimul minut −${sm.ultimulMinut.procent}%`) }
    }
    net = Math.round(net * 100) / 100   // cu bani (Update 330): rotunjirea la leu întreg dădea 351 pe Booking în loc de 350
    if (bazaZi > 0 && min > 0 && net < min && !fix) { net = min; motive.push(`Nu coboară sub minim (${min} lei)`) }
    if (man) { net = Math.round(man.valoare * 100) / 100; motive.length = 0; motive.push(`✏️ Preț pus de mână: ${net} lei`) }
    const b = blocat(zi)
    out.push({ zi, net: bazaZi > 0 || fix || man ? net : 0, minNopti, stare: ocupat(zi) ? 'ocupat' : b ? 'blocat' : 'liber', motive, motivBlocare: b?.motiv })
  }
  return out
}

// ── comenzi rapide („scade prețul cu 5% astăzi la toate locațiile”)
export type ComandaParsata = { ok: true; aj: Omit<Ajustare, 'id' | 'creat_la'>; descriere: string; apts: string[] } | { ok: false; eroare: string }
type AptMin = { id: string; nota?: string | null; nume?: string | null }

const fara = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const LUNI = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie']

function dataDin(tok: string, azi: string): string | null {
  const m = tok.match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/)
  if (!m) return null
  const zi = +m[1], luna = +m[2]; let an = m[3] ? +m[3] : +azi.slice(0, 4); if (an < 100) an += 2000
  if (luna < 1 || luna > 12 || zi < 1 || zi > 31) return null
  let iso = `${an}-${String(luna).padStart(2, '0')}-${String(zi).padStart(2, '0')}`
  if (!m[3] && iso < azi) iso = `${an + 1}${iso.slice(4)}`
  return iso
}

export function parseazaComanda(text: string, apts: AptMin[], azi: string): ComandaParsata {
  const t = fara(text).replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return { ok: false, eroare: 'Scrie o comandă, ex. „scade prețul cu 5% azi la toate locațiile”.' }
  // direcția și valoarea
  const scade = /\b(scade|scadem|reduce|reducem|micsoreaza|ieftin|coboara|discount|reducere)\b/.test(t)
  const creste = /\b(creste|crestem|mareste|marim|urca|scumpe|majoreaza)\b/.test(t)
  const fixM = t.match(/\b(?:seteaza|pune|fixeaza|pret(?:ul)?\s+de)\b[^0-9]*(\d+(?:[.]\d+)?)\s*(?:lei|ron)\b/)
  const pr = t.match(/([+-]?\d+(?:[.]\d+)?)\s*(%|la suta|procent)/)
  const lei = t.match(/([+-]?\d+(?:[.]\d+)?)\s*(lei|ron)\b/)
  let tip: Ajustare['tip'], valoare: number
  if (fixM && !scade && !creste) { tip = 'fix'; valoare = +fixM[1] }
  else if (pr) { tip = 'procent'; valoare = Math.abs(+pr[1]) }
  else if (lei) { tip = 'suma'; valoare = Math.abs(+lei[1]) }
  else return { ok: false, eroare: 'Nu am găsit cu cât: scrie un procent (ex. 5%) sau o sumă (ex. 30 lei).' }
  if (tip !== 'fix') {
    const neg = (pr && pr[1].startsWith('-')) || (lei && !pr && lei[1].startsWith('-'))
    if (scade || neg) valoare = -valoare
    else if (!creste) return { ok: false, eroare: 'Spune dacă scad sau cresc prețul (ex. „scade cu 5%”, „crește cu 10%”).' }
  }
  if (tip === 'procent' && Math.abs(valoare) > 70) return { ok: false, eroare: 'Procentul pare prea mare (peste 70%). Verifică comanda.' }
  if (!valoare && tip !== 'fix') return { ok: false, eroare: 'Valoarea e 0 — nu schimbă nimic.' }

  // perioada
  let de = azi, pana = azi, per = 'azi'
  const dt = [...t.matchAll(/\b(\d{1,2}[./]\d{1,2}(?:[./]\d{4})?)\b/g)].map(m => dataDin(m[1], azi)).filter(Boolean) as string[]
  const lunaM = t.match(/\b(\d{1,2})\s*(?:-|si|pana (?:pe|la))?\s*(\d{1,2})?\s+(ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie)\b/)
  const dow = ziSapt(azi)
  if (dt.length) { de = dt[0]; pana = dt[1] || dt[0]; per = de === pana ? zz(de) : `${zz(de)} – ${zz(pana)}` }
  else if (lunaM) {
    const l = LUNI.indexOf(lunaM[3]) + 1, an0 = +azi.slice(0, 4)
    const mk = (z: number) => { let iso = `${an0}-${String(l).padStart(2, '0')}-${String(z).padStart(2, '0')}`; if (iso < azi) iso = `${an0 + 1}${iso.slice(4)}`; return iso }
    de = mk(+lunaM[1]); pana = lunaM[2] ? mk(+lunaM[2]) : de; per = de === pana ? zz(de) : `${zz(de)} – ${zz(pana)}`
  }
  else if (/\bpoimaine\b/.test(t)) { de = pana = plusZile(azi, 2); per = 'poimâine' }
  else if (/\bmaine\b/.test(t)) { de = pana = plusZile(azi, 1); per = 'mâine' }
  else if (/\bweekend(ul)? (viitor|urmator)\b/.test(t)) { const v = plusZile(azi, ((5 - dow + 7) % 7) + 7); de = v; pana = plusZile(v, 1); per = 'weekendul viitor' }
  else if (/\bweekend/.test(t)) { const v = dow === 6 ? plusZile(azi, -1) : dow === 0 ? null : plusZile(azi, (5 - dow + 7) % 7); if (!v) { de = pana = azi } else { de = v < azi ? azi : v; pana = plusZile(v, 1) } per = 'weekendul acesta' }
  else if (/\bsaptamana (viitoare|urmatoare)\b/.test(t)) { const l = plusZile(azi, ((1 - dow + 7) % 7) || 7); de = l; pana = plusZile(l, 6); per = 'săptămâna viitoare' }
  else if (/\bsaptamana (asta|aceasta|curenta)\b|\bsaptamana\b/.test(t)) { de = azi; pana = plusZile(azi, (7 - dow) % 7); per = 'săptămâna aceasta' }
  else if (/\bluna (viitoare|urmatoare)\b/.test(t)) { const d = new Date(azi.slice(0, 7) + '-01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); de = d.toISOString().slice(0, 10); d.setUTCMonth(d.getUTCMonth() + 1); pana = plusZile(d.toISOString().slice(0, 10), -1); per = 'luna viitoare' }
  else if (/\bluna (asta|aceasta|curenta)\b/.test(t)) { const d = new Date(azi.slice(0, 7) + '-01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); de = azi; pana = plusZile(d.toISOString().slice(0, 10), -1); per = 'luna aceasta' }
  else { const n = t.match(/\b(?:urmatoarele|in urmatoarele|pentru)\s+(\d{1,3})\s+zile\b/); if (n) { de = azi; pana = plusZile(azi, Math.max(1, +n[1]) - 1); per = `următoarele ${n[1]} zile` } }
  if (pana < de) [de, pana] = [pana, de]
  if (pana < azi) return { ok: false, eroare: 'Perioada e în trecut.' }
  if (de < azi) de = azi
  if (zileIntre(de, pana) > 366) return { ok: false, eroare: 'Perioada e mai lungă de un an.' }

  // locațiile: coduri (HD02, C64…) sau nume; implicit toate
  const gasite = apts.filter(a => { const c = fara(String(a.nota || '')); return c.length >= 2 && new RegExp(`\\b${c.replace(/[^a-z0-9]/g, '')}\\b`).test(t) })
  const doarLibere = /\blibere?\b/.test(t)
  const aptsSel = gasite.length ? gasite : apts
  const valTxt = tip === 'fix' ? `preț fix ${valoare} lei` : `${valoare > 0 ? '+' : '−'}${Math.abs(valoare)}${tip === 'procent' ? '%' : ' lei'}`
  const unde = gasite.length ? gasite.map(a => a.nota || a.nume).join(', ') : 'toate locațiile'
  // o singura ajustare pe „toate”, sau cate una pe fiecare apartament ales (le returnam ca lista de id-uri)
  return {
    ok: true,
    aj: { nume: text.trim().slice(0, 80), de_la: de, pana_la: pana, apt: gasite.length ? '' : 'toate', tip, valoare, sursa: 'comanda' },
    descriere: `${valTxt} · ${per}${de !== pana || /^\d/.test(per) ? '' : ` (${zz(de)})`} · ${unde}${doarLibere ? ' (se aplică oricum doar nopților libere — cele ocupate au deja preț)' : ''}`,
    apts: aptsSel.map(a => a.id),
  }
}

export const COMENZI_RAPIDE = [
  'Scade prețul cu 5% azi la toate locațiile',
  'Scade prețul cu 10% în weekendul acesta la toate locațiile',
  'Crește prețul cu 10% luna viitoare la toate locațiile',
  'Scade prețul cu 15% în următoarele 3 zile',
  'Crește prețul cu 20% săptămâna viitoare',
]

// ── grila de prețuri (Update 321, cerut direct: „să putem actualiza prețurile pe apartamente, pe zile, să edităm direct”):
// o celulă = o ajustare `sursa: 'manual'`, tip fix, pe un apartament și o noapte; valoare = încasatul net. Fără valoare = ștearsă.
export function setPretManual(set: SetariTarife, aptId: string, zi: string, net: number | null): SetariTarife {
  const rest = set.ajustari.filter(a => !(a.sursa === 'manual' && a.apt === aptId && a.de_la === zi && a.pana_la === zi))
  if (net == null || !(net > 0)) return { ...set, ajustari: rest }
  return { ...set, ajustari: [...rest, { id: 'm' + aptId.slice(0, 6) + zi.replace(/-/g, ''), nume: 'Preț pus de mână', de_la: zi, pana_la: zi, apt: aptId, tip: 'fix', valoare: Math.round(net * 100) / 100, sursa: 'manual', creat_la: new Date().toISOString() }] }
}
export const pretManual = (set: SetariTarife, aptId: string, zi: string) => set.ajustari.find(a => a.sursa === 'manual' && a.apt === aptId && a.de_la === zi && a.pana_la === zi)?.valoare ?? null

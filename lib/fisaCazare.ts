import { cnpValid } from '@/lib/actIdentitate'
import { GHID_BAZA } from '@/lib/gazdeGhid'

// Fișa de cazare înaintea datelor de acces (cerut direct: „să completeze întâi datele personale și, când sunt completate
// conform prevederilor legale, să treacă la pagina următoare unde are detaliile de acces”). Câmpuri: nume, prenume,
// domiciliul, CNP (la străini: nr. pașaport / act, ei nu au CNP), scopul călătoriei.
// Simplificată la cererea directă: fără cetățenie, data și locul nașterii; CNP în locul actului de identitate.
// Partea comună (browser + server): tipul și validarea.

export type Fisa = {
  nume: string; prenume: string
  tara_domiciliu: string; localitate: string; adresa: string
  cnp: string          // CNP la domiciliu în România; la străini: numărul pașaportului / actului (nu au CNP)
  scop: 'turism' | 'afaceri' | 'altul'; acord: boolean
  // cerut direct: „dacă se face poza, se salvează și restul datelor” - tot ce s-a citit de pe act, chiar dacă formularul nu cere
  din_act?: DinAct
  // cerut direct: „să selecteze factura PJ și să pună CUI” + „în sistem factura să se facă pe PJ, nu pe PF, chiar dacă
  // rezervarea e pe PF” -> la salvare firma se scrie și în setari client_factura_<rezervare> (pj: true)
  pj?: boolean
  firma?: FirmaFisa
  // Update 371 (cerut direct: „pentru cei pentru care fac rezervarea direct din aplicație, cu buletin, să le ia agentul direct
  // datele de identificare, CNP și adresa, și să le salveze; fișa de cazare nu mai are decât confirmarea de ce vin și dacă mai
  // trebuie ceva”): fișa precompletată la crearea rezervării (Asistent / Calendar) + ce mai are nevoie oaspetele
  nevoi?: string
  precompletata?: { la: string; sursa: string }
}
export type FirmaFisa = { cui: string; denumire: string; regCom: string; platitorTva: boolean; judet: string; localitate: string; adresa: string }
export const firmaGoala = (): FirmaFisa => ({ cui: '', denumire: '', regCom: '', platitorTva: false, judet: '', localitate: '', adresa: '' })
export const cuiCurat = (v: string) => String(v || '').toUpperCase().replace(/^\s*RO/, '').replace(/\D/g, '')
export type DinAct = { tip_act: string; serie: string; numar: string; tara: string; cnp: string; data_nasterii: string; judet: string; localitate: string; strada: string; nume: string; citit_la: string }

// data nașterii din CNP (1/2 = 1900, 5/6 = 2000, 3/4 = 1800)
export function nastereDinCnp(cnp: string): string {
  const c = String(cnp || '').replace(/\s/g, '')
  if (!cnpValid(c)) return ''
  const sec = ({ '1': 1900, '2': 1900, '3': 1800, '4': 1800, '5': 2000, '6': 2000 } as Record<string, number>)[c[0]]
  return sec ? `${sec + +c.slice(1, 3)}-${c.slice(3, 5)}-${c.slice(5, 7)}` : ''
}

export const fisaGoala = (): Fisa => ({ nume: '', prenume: '', tara_domiciliu: '', localitate: '', adresa: '', cnp: '', scop: 'turism', acord: false })

const fd = (x: string) => x.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
// domiciliu în România (sau țara necompletată încă) -> se cere CNP-ul
export const eRomania = (tara: string) => !fd(tara) || /^(romania|ro|rou)$/.test(fd(tara))

export type Erori = Partial<Record<keyof Fisa | 'cui' | 'denumire_firma' | 'localitate_firma', true>>

export function valideazaFisa(f: Fisa): Erori {
  const e: Erori = {}
  ;(['nume', 'prenume', 'tara_domiciliu', 'localitate', 'adresa', 'cnp'] as const).forEach(k => { if (!String(f[k] ?? '').trim()) e[k] = true })
  if (f.cnp.trim() && (eRomania(f.tara_domiciliu) ? !cnpValid(f.cnp) : !/^[A-Za-z0-9]{5,14}$/.test(f.cnp.replace(/\s/g, '')))) e.cnp = true
  if (!f.acord) e.acord = true
  if (f.pj) {
    if (!/^\d{2,10}$/.test(cuiCurat(f.firma?.cui || ''))) e.cui = true
    if (!String(f.firma?.denumire || '').trim()) e.denumire_firma = true
    if (!String(f.firma?.localitate || '').trim()) e.localitate_firma = true
  }
  return e
}

// curățarea datelor primite (doar câmpurile cunoscute, lungimi limitate)
export function curataFisa(x: any): Fisa {
  const s = (v: any, n = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const tara = s(x?.tara_domiciliu, 60)
  return { nume: s(x?.nume, 80), prenume: s(x?.prenume, 80), tara_domiciliu: tara, localitate: s(x?.localitate), adresa: s(x?.adresa, 200),
    cnp: eRomania(tara) ? s(x?.cnp, 20).replace(/\D/g, '') : s(x?.cnp, 20).replace(/\s/g, '').toUpperCase(),
    scop: ['turism', 'afaceri', 'altul'].includes(x?.scop) ? x.scop : 'turism', acord: x?.acord === true,
    ...(x?.din_act && typeof x.din_act === 'object' ? { din_act: curataDinAct(x.din_act) } : {}),
    ...(s(x?.nevoi, 600) ? { nevoi: String(x.nevoi).replace(/[ \t]+/g, ' ').trim().slice(0, 600) } : {}),
    ...(x?.precompletata && typeof x.precompletata === 'object' ? { precompletata: { la: s(x.precompletata.la, 30), sursa: s(x.precompletata.sursa, 20) } } : {}),
    ...(x?.pj === true ? { pj: true, firma: { cui: cuiCurat(x?.firma?.cui), denumire: s(x?.firma?.denumire, 160), regCom: s(x?.firma?.regCom, 40), platitorTva: x?.firma?.platitorTva === true,
      judet: s(x?.firma?.judet, 60), localitate: s(x?.firma?.localitate, 80), adresa: s(x?.firma?.adresa, 200) } } : {}) }
}

// firma din fișă -> datele de facturare ale rezervării (același format ca setari client_factura_<id>, folosit la emitere)
export const clientFacturaDinFisa = (f: FirmaFisa) => ({ tara: 'Romania', judet: f.judet, localitate: f.localitate, adresa: f.adresa,
  pj: true, cui: f.cui, firma: f.denumire, regCom: f.regCom, platitorTva: f.platitorTva, din_fisa: true })

export function curataDinAct(a: any): DinAct {
  const s = (v: any, n = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const cnp = s(a?.cnp, 13).replace(/\D/g, '')
  return { tip_act: a?.tip_act === 'pasaport' ? 'pasaport' : 'buletin', serie: s(a?.serie, 4).toUpperCase(), numar: s(a?.numar, 14).replace(/\s/g, '').toUpperCase(),
    tara: s(a?.tara, 3).toUpperCase(), cnp: cnpValid(cnp) ? cnp : '', data_nasterii: nastereDinCnp(cnp), judet: s(a?.judet, 60), localitate: s(a?.localitate, 80),
    strada: s(a?.strada, 200), nume: s(a?.nume, 120), citit_la: s(a?.citit_la, 30) }
}

// Linkul personal al rezervării (cerut direct: „rămâne și linkul standard pe care îl avem deja, dar pe fiecare rezervare să
// vină în logica scrisă mai sus”): /GS08 rămâne neschimbat; mesajele către oaspete duc la /c/<id rezervare>.
export const linkFisa = (rezId: string) => `${GHID_BAZA}/c/${rezId}`

// Rezervare directă cu datele din act deja la noi (cerut direct: „dacă avem o rezervare directă și avem deja datele de
// contact, pe baza buletinului, să apară direct datele de acces”): CNP valid sau număr de pașaport în observații, cum le
// scriu rezervarea nouă din Calendar (scanare buletin) și linkul de ofertă („CNP: …”, „Pașaport: …”).
export function areDateAct(r: { canal?: string | null; observatii?: string | null } | null | undefined): boolean {
  if (!r || /booking|airbnb/i.test(r.canal || '')) return false
  const o = r.observatii || ''
  const cnp = /CNP:\s*(\d{13})/i.exec(o)
  if (cnp && cnpValid(cnp[1])) return true
  return /Pa[șs]aport:\s*[A-Z0-9]{5,}/i.test(o)
}

// ── Fișa precompletată din actul citit la crearea rezervării (Update 371) ──
// a = ce s-a citit de pe buletin / pașaport (Asistent: din poza atașată; Calendar: /api/scan-ci)
export type ActCitit = { nume?: string; cnp?: string; tip_act?: string; serie?: string; numar?: string; tara?: string; judet?: string; localitate?: string; strada?: string }
const TARA_ACT: Record<string, string> = { ROU: 'România', MDA: 'Republica Moldova', ITA: 'Italia', DEU: 'Germania', FRA: 'Franța', GBR: 'Regatul Unit', ESP: 'Spania',
  ISR: 'Israel', TUR: 'Turcia', UKR: 'Ucraina', USA: 'SUA', BGR: 'Bulgaria', HUN: 'Ungaria', GRC: 'Grecia', AUT: 'Austria', NLD: 'Țările de Jos', POL: 'Polonia', BEL: 'Belgia' }
export function fisaDinAct(a: ActCitit, numeRezervare: string, sursa: string, la = new Date().toISOString()): Fisa {
  const s = (v: any, n = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const pasaport = a.tip_act === 'pasaport'
  const tara = s(a.tara, 3).toUpperCase() || (pasaport ? '' : 'ROU')
  const parti = (s(a.nume) || s(numeRezervare)).split(' ').filter(Boolean)
  const cnp = s(a.cnp, 20).replace(/\D/g, ''), nr = s(a.numar, 14).replace(/\s/g, '').toUpperCase()
  const romania = tara === 'ROU' || !tara
  const loc = s(a.localitate, 80), jud = s(a.judet, 60)
  return {
    nume: parti.length > 1 ? parti[parti.length - 1] : parti[0] || '', prenume: parti.length > 1 ? parti.slice(0, -1).join(' ') : '',
    // buletin -> domiciliul e în țara actului; pașaportul nu are adresă (rămâne de completat de oaspete)
    tara_domiciliu: pasaport && !loc ? '' : TARA_ACT[tara] || (romania ? 'România' : tara),
    localitate: [loc, jud && fd(jud) !== fd(loc) ? `jud. ${jud}` : ''].filter(Boolean).join(', '), adresa: s(a.strada, 200),
    cnp: romania ? (cnpValid(cnp) ? cnp : '') : nr,
    scop: 'turism', acord: false,
    din_act: curataDinAct({ tip_act: pasaport ? 'pasaport' : 'buletin', serie: a.serie, numar: nr, tara, cnp, judet: jud, localitate: loc, strada: a.strada, nume: a.nume, citit_la: la }),
    precompletata: { la, sursa },
  }
}
// precompletarea ține loc de fișă doar dacă are TOT ce cere legea (nume, CNP / nr. act, domiciliul); acordul îl dă oaspetele
export const precompletareCompleta = (f: Fisa | null | undefined) => !!f?.precompletata && Object.keys(valideazaFisa({ ...f, acord: true })).length === 0
// pe pagina oaspetelui nu trimitem CNP-ul / adresa întreagă (linkul poate fi trimis mai departe): doar cât să-și recunoască datele
export const ascundeCnp = (c: string) => { const x = String(c || ''); return x.length > 4 ? '•'.repeat(Math.min(9, x.length - 4)) + x.slice(-4) : x }

// ── Datele de identificare în fila „Rezervare” (Update 379, cerut direct: „unde se salvează informația din buletin când
// înregistrăm manual o rezervare? să fie în tabul rezervării toată informația, să vedem că avem CNP-ul și adresa”).
// Sursele, în ordine: fișa completată de oaspete → buletinul citit la crearea rezervării (fișa precompletată, Calendar /
// Asistent) → doar CNP-ul / pașaportul scris în Observații la crearea rezervării (fără adresă). Pur (testat).
export type Identitate = { sursa: string; ton: 'bun' | 'atentie' | 'neutru'; randuri: [string, string][]; lipsa: string[] }
const zz = (d: string) => /^\d{4}-\d{2}-\d{2}/.test(d || '') ? d.slice(0, 10).split('-').reverse().join('.') : d || ''
export function identitateRezervare(o: { fisa?: { completata_la?: string | null; date?: Fisa | null } | null; observatii?: string | null; cand?: (la: string) => string }): Identitate {
  const cand = o.cand || ((la: string) => la), d = o.fisa?.date || null
  if (d && (o.fisa?.completata_la || d.precompletata)) {
    const a = d.din_act, pas = a?.tip_act === 'pasaport' || (!!d.tara_domiciliu && !eRomania(d.tara_domiciliu))
    const nastere = a?.data_nasterii || nastereDinCnp(d.cnp)
    const randuri: [string, string][] = [
      ['Nume', `${d.prenume || ''} ${d.nume || ''}`.trim()],
      [pas ? 'Nr. pașaport / act' : 'CNP', d.cnp || ''],
      ...(a && (a.serie || a.numar) ? [[a.tip_act === 'pasaport' ? 'Pașaport' : 'Buletin', [a.serie, a.numar].filter(Boolean).join(' ')] as [string, string]] : []),
      ...(nastere ? [['Data nașterii', zz(nastere)] as [string, string]] : []),
      ['Domiciliu', [d.adresa, d.localitate, d.tara_domiciliu].filter(x => String(x || '').trim()).join(', ')],
    ]
    const lipsa = randuri.filter(([k, v]) => !v.trim() && k !== 'Data nașterii').map(([k]) => k)
    // doar țara (fără localitate / adresă) nu e un domiciliu
    if (!String(d.adresa || '').trim() && !String(d.localitate || '').trim() && !lipsa.includes('Domiciliu')) { lipsa.push('Domiciliu'); randuri[randuri.length - 1][1] += ' (fără localitate și adresă)' }
    const dinAct = !d.precompletata ? '' : d.precompletata.sursa === 'manual' ? 'Completate de mână în apartpro'
      : `Din ${a?.tip_act === 'pasaport' ? 'pașaport' : 'buletin'}, salvat la crearea rezervării (${d.precompletata.sursa === 'calendar' ? 'Calendar' : 'Asistent'})`
    const sursa = o.fisa?.completata_la ? (dinAct ? `${dinAct} · fișa confirmată de oaspete ${cand(o.fisa.completata_la)}` : `Din fișa de cazare completată de oaspete · ${cand(o.fisa.completata_la)}`)
      : `${dinAct}${d.precompletata?.la ? ` · ${cand(d.precompletata.la)}` : ''} · ${lipsa.length ? 'oaspetele completează restul în fișa de cazare' : 'oaspetele încă n-a confirmat fișa scurtă'}`
    return { sursa, ton: lipsa.length ? 'atentie' : 'bun', randuri, lipsa }
  }
  const obs = o.observatii || '', cnp = /CNP:\s*(\d{13})/i.exec(obs)?.[1], pasp = /Pa[șs]aport:\s*([A-Z0-9]{5,})/i.exec(obs)?.[1]
  if (cnp || pasp) {
    const nastere = cnp ? nastereDinCnp(cnp) : ''
    return { sursa: 'Doar din Observații (scris la crearea rezervării) — adresa nu e salvată', ton: 'atentie',
      randuri: [[cnp ? 'CNP' : 'Nr. pașaport', (cnp || pasp)!], ...(nastere ? [['Data nașterii', zz(nastere)] as [string, string]] : []), ['Domiciliu', '']], lipsa: ['Domiciliu'] }
  }
  return { sursa: 'Încă nu avem datele de identificare — le trimite oaspetele prin fișa de cazare (linkul de check-in)', ton: 'neutru', randuri: [], lipsa: [] }
}

// ── Datele de identificare completate de mână în apartpro (Update 382, cerut direct: „și când nu sunt completate să
// apară secțiunile de adresă și CNP, astfel încât dacă le știm noi din privat să le adăugăm”). Se scriu în aceeași
// fișă ca buletinul scanat (fise_cazare.date): ce exista (scopul, factura pe firmă, poza actului) rămâne; o fișă nouă
// devine „precompletată” (sursa „manual”) - completă, oaspetele vede doar fișa scurtă. Pur (testat).
export type IdentitateManuala = { prenume: string; nume: string; tip_act: 'buletin' | 'pasaport'; cnp: string; serie: string; numar: string; tara_domiciliu: string; localitate: string; adresa: string }
export function fisaDinIdentitate(baza: Fisa | null | undefined, x: Partial<IdentitateManuala>, la = new Date().toISOString()): { f?: Fisa; eroare?: string } {
  const s = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const pas = x.tip_act === 'pasaport'
  const cnp = pas ? s(x.cnp, 14).replace(/\s/g, '').toUpperCase() : s(x.cnp, 20).replace(/\D/g, '')
  if (!pas && cnp && !cnpValid(cnp)) return { eroare: 'CNP-ul nu e valid (13 cifre, cifra de control)' }
  if (pas && cnp && !/^[A-Z0-9]{5,14}$/.test(cnp)) return { eroare: 'Numărul pașaportului: 5–14 litere / cifre' }
  const b = baza || fisaGoala()
  const serie = s(x.serie, 4).toUpperCase(), numar = s(x.numar, 14).replace(/\s/g, '').toUpperCase()
  const vechi = b.din_act
  const f: Fisa = {
    ...b,
    prenume: s(x.prenume, 60), nume: s(x.nume, 60),
    tara_domiciliu: s(x.tara_domiciliu, 60), localitate: s(x.localitate, 80), adresa: s(x.adresa, 200), cnp,
    din_act: { tip_act: pas ? 'pasaport' : 'buletin', serie: pas ? '' : serie, numar: pas ? cnp : numar, tara: vechi?.tara || '', cnp: pas ? '' : cnp,
      data_nasterii: (!pas && nastereDinCnp(cnp)) || vechi?.data_nasterii || '', judet: vechi?.judet || '', localitate: vechi?.localitate || '', strada: vechi?.strada || '',
      nume: `${s(x.prenume, 60)} ${s(x.nume, 60)}`.trim(), citit_la: vechi?.citit_la || '' },
    precompletata: b.precompletata || { la, sursa: 'manual' },
  }
  return { f }
}

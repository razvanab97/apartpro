// Citirea actelor de identitate - combinarea citirilor (Update 383, raportat direct: „citește greșit informațiile și pe lângă
// faptul că le citește greșit, le mai și inventează - învață-l să preia corect informația din orice poziție, orice buletin,
// pașaport sau orice act cu 13 cifre / CNP și adresă; dacă e neclar, faci poza clară; foarte important: complet și corect”).
// AI-ul citește actul de mai multe ori (poza originală, poza clarificată, poza întoarsă drept); aici, FĂRĂ AI, se aleg
// valorile: ce se poate verifica (zona MRZ cu cifre de control, cifra de control a CNP-ului, prescurtarea județului) câștigă;
// ce nu se poate verifica trebuie să iasă la fel în citiri, altfel se semnalează - nimic nu se completează din presupuneri.
import { citesteMrz, cnpValid, majuscule, judetDinText, faraDiacritice, type Mrz } from '@/lib/actIdentitate'

export type CitireBruta = {
  este_act?: boolean; tip_act?: string; nume?: string; prenume?: string; nume_familie?: string; cnp?: string; serie?: string; numar?: string; tara?: string
  domiciliu?: string; judet?: string; localitate?: string; strada?: string; data_nasterii?: string; mrz?: string[] | string; rotire?: number
}
export type ActVerificat = {
  este_act: boolean; tip_act: 'buletin' | 'pasaport'; nume: string; cnp: string; serie: string; numar: string; tara: string
  judet: string; localitate: string; strada: string; data_nasterii: string
  verificat: { mrz: boolean; cnp: 'mrz' | 'dublu' | 'o_data' | ''; numar: 'mrz' | 'dublu' | 'o_data' | ''; nume: 'mrz' | 'dublu' | 'o_data' | '' }
  avertismente: string[]; necitite: string[]
}

const t = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()
const cifre = (v: unknown) => String(v ?? '').replace(/\D/g, '')
// valoarea care apare cel mai des (după forma normalizată); la egalitate, ultima citire (poza întoarsă drept / clarificată)
// citiri diferite și fără majoritate (nicio valoare în 2 citiri) = nesigur: câmpul rămâne gol, nu se alege una la întâmplare
const sigur = (m: { v: string; voturi: number; diferite: string[] }) => m.diferite.length && m.voturi < 2 ? '' : m.v
function majoritar(vals: string[], norm: (s: string) => string = faraDiacritice): { v: string; voturi: number; diferite: string[] } {
  const ne = vals.map(t).filter(Boolean)
  if (!ne.length) return { v: '', voturi: 0, diferite: [] }
  const grup = new Map<string, { v: string; n: number; ult: number }>()
  ne.forEach((v, i) => { const k = norm(v), g = grup.get(k); grup.set(k, g ? { v, n: g.n + 1, ult: i } : { v, n: 1, ult: i }) })
  const best = [...grup.values()].sort((a, b) => b.n - a.n || b.ult - a.ult)[0]
  return { v: best.v, voturi: best.n, diferite: grup.size > 1 ? [...grup.values()].map(g => g.v) : [] }
}

// numele „Prenume Nume”, cu diacriticele de pe față și structura (cine e prenume / nume de familie) din MRZ
function numeDinMrz(m: Mrz, fata: string): { nume: string; potrivit: boolean } {
  const fam = m.numeFamilie.split(' ').filter(Boolean), pre = m.prenume.split(' ').filter(Boolean)
  const fataTok = t(fata).replace(/-/g, ' - ').split(' ').filter(Boolean)
  const cauta = (x: string) => fataTok.find(y => faraDiacritice(y).replace(/[^a-z]/g, '') === faraDiacritice(x).replace(/[^a-z]/g, ''))
  const toate = [...pre, ...fam], gasite = toate.map(cauta)
  const potrivit = toate.length > 0 && gasite.every(Boolean)
  const scrie = (lst: string[]) => lst.map(x => cauta(x) || x).join(' ')
  // cratimele: „ANA<MARIA” în MRZ e „Ana-Maria” pe față, dacă fața are cratimă între ele
  const cuCratime = (s: string) => /-/.test(fata) ? s.replace(/\b(\p{L}+) (\p{L}+)\b/gu, (z, a, b) => new RegExp(`${a}\\s*-\\s*${b}`, 'iu').test(fata) ? `${a}-${b}` : z) : s
  return { nume: majuscule(cuCratime(`${scrie(pre)} ${scrie(fam)}`.trim())), potrivit }
}

// adresa: localitatea fără „Sat.” / „Mun.” / „Oraș” în față; la sat fără stradă, adresa e „nr. …”
// din textul domiciliului: „Jud.IS Sat.Exemplu (Com.Test) nr.12A” -> localitatea „Exemplu (Com. Test)”, adresa „nr. 12A”
export function localitateDinText(dom: string): string {
  const m = /\b(?:Mun(?:icipiul)?|Ora[sș]|Or[sș]|Sat(?:ul)?|Loc(?:alitatea)?)\.?\s*([A-ZĂÂÎȘȚ][\p{L}-]*(?:\s+(?!(?:Str|Strada|Bd|Bdul|Calea|Aleea|Al|Șos|Sos|Nr|Bl|Sc|Et|Ap|Jud|Com|Sec|Sat|Mun)\b)[A-ZĂÂÎȘȚ][\p{L}-]*)*)\s*(\((?:Com|Comuna)\.?\s*[^)]+\))?/u.exec(String(dom || ''))
  if (!m) return ''
  return t(`${m[1]}${m[2] ? ' ' + m[2].replace(/\((Com|Comuna)\.?\s*/, '(Com. ') : ''}`)
}
export function stradaDinText(dom: string): string {
  const m = /\b((?:Str(?:ada)?|Bd|Bdul|Bulevardul|Calea|Aleea|Al|Șos|Sos|Șoseaua|Piața|Intr|Intrarea|Splaiul)\.?\s.*|nr\.?\s*\d.*)$/iu.exec(String(dom || ''))
  return m ? t(m[1]).replace(/^nr\.?\s*/i, 'nr. ') : ''
}
const faraPrefix = (s: string) => t(s).replace(/^(Mun(icipiul)?|Ora[sș]|Or[sș]|Sat(ul)?|Com(una)?|Loc(alitatea)?)\.?\s*/i, '')

export function combinaCitiri(citiri: CitireBruta[]): ActVerificat {
  const c = citiri.filter(x => x && x.este_act !== false)
  const av: string[] = [], necitite: string[] = []
  const gol: ActVerificat = { este_act: false, tip_act: 'buletin', nume: '', cnp: '', serie: '', numar: '', tara: '', judet: '', localitate: '', strada: '', data_nasterii: '',
    verificat: { mrz: false, cnp: '', numar: '', nume: '' }, avertismente: [], necitite: [] }
  if (!c.length) return gol

  // 1) MRZ: prima citire care trece cifrele de control
  const mrzuri = c.map(x => citesteMrz(x.mrz)).filter(Boolean) as Mrz[]
  const mrz = mrzuri.find(m => m.numar && (m.nrPersonal || m.tip === 'pasaport')) || mrzuri.find(m => m.numar) || null
  const pas = majoritar(c.map(x => x.tip_act === 'pasaport' ? 'pasaport' : 'buletin')).v === 'pasaport' || mrz?.tip === 'pasaport'

  // 2) CNP (la pașaport străin: numărul pașaportului ține loc, se pune la „numar”)
  let cnp = '', vCnp: ActVerificat['verificat']['cnp'] = ''
  const cnpFata = c.map(x => cifre(x.cnp)).filter(x => x.length === 13)
  const cnpOk = cnpFata.filter(cnpValid)
  if (mrz?.nrPersonal && cnpValid(mrz.nrPersonal)) {
    cnp = mrz.nrPersonal; vCnp = 'mrz'
    const alt = cnpOk.find(x => x !== cnp)
    if (alt) av.push('CNP-ul de pe față s-a citit diferit de zona de jos a actului (MRZ); am luat-o pe cea din MRZ, care are cifre de control')
  } else if (cnpOk.length) {
    const m = majoritar(cnpOk, x => x)
    cnp = m.v; vCnp = m.voturi >= 2 ? 'dublu' : 'o_data'
    if (m.diferite.length) av.push(`CNP-ul s-a citit diferit (${m.diferite.join(' / ')}) — verifică pe act`)
    else if (vCnp === 'o_data' && !pas) av.push('CNP-ul s-a putut citi o singură dată — verifică-l pe act')
  } else if (cnpFata.length && !pas) av.push('CNP-ul citit nu trece cifra de control — l-am lăsat gol; completează-l de pe act')
  // CNP-ul trebuie să se potrivească cu data nașterii din MRZ
  if (cnp && mrz?.nastere && cnp.slice(1, 7) !== mrz.nastere) { av.push('CNP-ul nu se potrivește cu data nașterii din zona de jos — verifică-l'); vCnp = 'o_data' }

  // 3) seria și numărul
  let serie = '', numar = '', vNr: ActVerificat['verificat']['numar'] = ''
  if (mrz?.numar) {
    vNr = 'mrz'
    if (pas) numar = mrz.numar
    else { const m = /^([A-Z]{2})(\d{6,7})$/.exec(mrz.numar); if (m) { serie = m[1]; numar = m[2] } else numar = mrz.numar }
  }
  if (!numar) {
    const s = majoritar(c.map(x => t(x.serie).toUpperCase().replace(/[^A-Z]/g, '')).filter(x => !pas && x.length === 2), x => x)
    const n = majoritar(c.map(x => t(x.numar).toUpperCase().replace(/\s/g, '')).filter(Boolean), x => x)
    serie = pas ? '' : sigur(s); numar = sigur(n); vNr = numar && n.voturi >= 2 ? 'dublu' : numar ? 'o_data' : ''
    if (n.diferite.length || s.diferite.length) av.push(`Seria / numărul actului s-au citit diferit (${[...s.diferite, ...n.diferite].join(' / ')})${!numar || (!pas && !serie) ? ' — le-am lăsat goale' : ''}; verifică pe act`)
  }

  // 4) numele: de pe față (cu diacritice), confirmat cu MRZ
  const fete = c.map(x => t(x.nume) || t(`${t(x.prenume)} ${t(x.nume_familie)}`)).filter(Boolean)
  const nf = majoritar(fete)
  let nume = '', vNume: ActVerificat['verificat']['nume'] = ''
  if (mrz && (mrz.prenume || mrz.numeFamilie)) {
    const r = numeDinMrz(mrz, nf.v)
    nume = r.nume; vNume = 'mrz'
    if (!r.potrivit && nf.v) av.push(`Numele de pe față („${nf.v}”) diferă de zona de jos a actului — am folosit-o pe cea de jos (fără diacritice); verifică`)
  } else if (nf.v) {
    nume = majuscule(sigur(nf)); vNume = nume ? (nf.voturi >= 2 ? 'dublu' : 'o_data') : ''
    if (nf.diferite.length) av.push(`Numele s-a citit diferit (${nf.diferite.join(' / ')})${nume ? '' : ' — l-am lăsat gol'}; verifică pe act`)
  }

  // 5) țara
  const tara = (mrz?.tara || majoritar(c.map(x => t(x.tara).toUpperCase().slice(0, 3)).filter(x => /^[A-Z]{3}$/.test(x)), x => x).v || (pas ? '' : 'ROU'))

  // 6) domiciliul (doar buletin; nu are cifre de control -> trebuie să iasă la fel, altfel se semnalează)
  let judet = '', localitate = '', strada = ''
  if (!pas) {
    const dom = majoritar(c.map(x => t(x.domiciliu)))
    const jCod = judetDinText(dom.v) || majoritar(c.map(x => judetDinText(t(x.domiciliu))).filter(Boolean)).v
    const jAi = majoritar(c.map(x => t(x.judet).replace(/^jud(e[tț]ul)?\.?\s*/i, '')))
    judet = jCod || (judetDinText(`jud. ${jAi.v}`) || '')
    if (jCod && jAi.v && faraDiacritice(judetDinText(`jud. ${jAi.v}`) || jAi.v) !== faraDiacritice(jCod)) av.push(`Județul: pe act scrie prescurtarea pentru ${jCod}; am folosit-o pe aceasta`)
    if (!judet && jAi.v) av.push(`Județul „${jAi.v}” nu se poate confirma de pe act — verifică`)
    // localitatea / adresa trebuie să apară în textul domiciliului copiat de pe act; altfel (raportat direct: „Mălini” inventat,
    // pe act scria alt sat) se iau din text sau se semnalează
    const inDom = (x: string) => !dom.v || !x || faraDiacritice(dom.v).replace(/[^a-z0-9]/g, '').includes(faraDiacritice(x).replace(/[^a-z0-9]/g, ''))
    const locCand = c.map(x => faraPrefix(t(x.localitate))).filter(x => x && inDom(x.replace(/\(.*\)/, '')))
    const strCand = c.map(x => t(x.strada)).filter(x => x && inDom(x))
    const loc = majoritar(locCand.length ? locCand : [localitateDinText(dom.v)].filter(Boolean))
    const str = majoritar(strCand.length ? strCand : [stradaDinText(dom.v)].filter(Boolean))
    if (c.some(x => t(x.localitate)) && !locCand.length && dom.v) av.push(`Localitatea citită nu apare în domiciliul de pe act („${dom.v}”) — ${loc.v ? `am luat-o din text: ${loc.v}` : 'verifică'}`)
    if (c.some(x => t(x.strada)) && !strCand.length && dom.v) av.push(`Adresa citită nu apare în domiciliul de pe act („${dom.v}”) — ${str.v ? `am luat-o din text: ${str.v}` : 'verifică'}`)
    localitate = sigur(loc); strada = sigur(str)
    if (loc.diferite.length) av.push(`Localitatea s-a citit diferit (${loc.diferite.join(' / ')})${localitate ? '' : ' — am lăsat-o goală'}; verifică`)
    if (str.diferite.length) av.push(`Adresa s-a citit diferit (${str.diferite.join(' / ')})${strada ? '' : ' — am lăsat-o goală'}; verifică`)
    if (!localitate) necitite.push('localitatea')
    if (!strada) necitite.push('adresa (strada / nr.)')
    if (localitate && strada && str.voturi < 2 && c.length > 1) av.push('Adresa s-a putut citi o singură dată — verifică-o pe act')
  }
  if (!nume) necitite.push('numele')
  if (!cnp && !pas) necitite.push('CNP-ul')
  if (!numar) necitite.push(pas ? 'numărul pașaportului' : 'seria și numărul')

  const nast = cnp ? `${({ '1': 19, '2': 19, '3': 18, '4': 18, '5': 20, '6': 20 } as Record<string, number>)[cnp[0]] || 19}${cnp.slice(1, 3)}-${cnp.slice(3, 5)}-${cnp.slice(5, 7)}` : ''
  return { este_act: true, tip_act: pas ? 'pasaport' : 'buletin', nume, cnp, serie, numar, tara, judet, localitate, strada, data_nasterii: nast,
    verificat: { mrz: !!mrz?.numar, cnp: vCnp, numar: vNr, nume: vNume }, avertismente: [...new Set(av)], necitite }
}

// textul pentru Asistent (și pentru „Copiază tot”): doar valorile verificate / citite, cu ce lipsește și ce e de verificat
export function textActVerificat(a: ActVerificat): string {
  if (!a.este_act) return ''
  const r = [`Tip act: ${a.tip_act === 'pasaport' ? 'pașaport' : 'buletin / carte de identitate'}`, `Nume: ${a.nume || '— necitit'}`,
    ...(a.tip_act === 'pasaport' ? [`Nr. pașaport: ${a.numar || '— necitit'}`, ...(a.cnp ? [`CNP: ${a.cnp}`] : [])] : [`CNP: ${a.cnp || '— necitit'}`, `Seria și nr.: ${[a.serie, a.numar].filter(Boolean).join(' ') || '— necitit'}`]),
    ...(a.data_nasterii ? [`Data nașterii: ${a.data_nasterii.split('-').reverse().join('.')}`] : []), `Țara: ${a.tara || '—'}`,
    ...(a.tip_act === 'pasaport' ? [] : [`Județ: ${a.judet || '— necitit'}`, `Localitate: ${a.localitate || '— necitit'}`, `Adresa: ${a.strada || '— necitit'}`])]
  const v = a.verificat
  const sig = [v.cnp === 'mrz' && 'CNP verificat cu zona MRZ (cifre de control)', v.numar === 'mrz' && 'seria / numărul verificate cu MRZ', v.nume === 'mrz' && 'numele confirmat de MRZ'].filter(Boolean)
  return r.join('\n') + (sig.length ? `\n✓ ${sig.join(' · ')}` : '') + (a.necitite.length ? `\nNECITITE (nu le ghici): ${a.necitite.join(', ')}` : '') + (a.avertismente.length ? `\nDE VERIFICAT: ${a.avertismente.join(' | ')}` : '')
}

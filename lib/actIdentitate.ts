// Citirea actelor de identitate: buletin SAU pasaport (cerut direct: „asta e un pașaport, să știe sistemul să le
// citească și pe acestea”). Pe langa ce citeste AI-ul din poza, verificam zona de jos a actului (MRZ, randurile
// cu <<<): are cifre de control, deci numarul actului, numele si CNP-ul de acolo sunt sigure cand controlul iese.

const VAL = (c: string) => c === '<' ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55   // A=10 … Z=35
export function cifraControl(s: string) { let t = 0; const w = [7, 3, 1]; for (let i = 0; i < s.length; i++) t += VAL(s[i]) * w[i % 3]; return t % 10 }
const ok = (camp: string, cifra: string) => /\d/.test(cifra) && cifraControl(camp) === +cifra

// CNP romanesc: 13 cifre + cifra de control (constanta 279146358279), data nasterii plauzibila
export function cnpValid(cnp: unknown): boolean {
  const c = String(cnp ?? '').replace(/\s/g, '')
  if (!/^[1-9]\d{12}$/.test(c)) return false
  const k = '279146358279'; let s = 0
  for (let i = 0; i < 12; i++) s += +c[i] * +k[i]
  const r = s % 11 === 10 ? 1 : s % 11
  const luna = +c.slice(3, 5), zi = +c.slice(5, 7)
  return r === +c[12] && luna >= 1 && luna <= 12 && zi >= 1 && zi <= 31
}

const curata = (l: string) => String(l || '').toUpperCase().replace(/[«‹]/g, '<').replace(/\s+/g, '').replace(/[^A-Z0-9<]/g, '')
const nume = (s: string) => s.replace(/<+$/, '').split('<').filter(Boolean).join(' ')
export const majuscule = (s: string) => String(s || '').toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).trim()

// nastere = AAMMZZ (verificat cu cifra lui de control), null dacă nu se verifică
// rândul 2 TD2 valid (toate cifrele de control): exact, sau cu un singur caracter în plus scos
const td2Ok = (b: string) => b.length === 36 && /^[A-Z0-9<]{9}\d[A-Z<]{3}\d{7}[MF<]\d{7}[A-Z0-9<]{7}\d$/.test(b) && ok(b.slice(0, 9), b[9]) && ok(b.slice(13, 19), b[19]) && ok(b.slice(21, 27), b[27])
  && ok(b.slice(0, 10) + b.slice(13, 20) + b.slice(21, 35), b[35])
function td2Rand2(L: string[]): string | null {
  for (const l of L) if (td2Ok(l)) return l
  // reparație: exact o variantă validă; la buletinul românesc, ambiguitatea se rupe doar de CNP-ul (cifra lui de control)
  const cuCnp = (b: string) => { const o = b.slice(28, 35), n = b.slice(13, 19); return /^\d{7}$/.test(o) && cnpValid(o[0] + n + o.slice(1)) }
  for (const l of L) if (l.length === 37) {
    const c = [...new Set(Array.from({ length: 37 }, (_, i) => l.slice(0, i) + l.slice(i + 1)))].filter(td2Ok)
    const r = c.length === 1 ? c : c.filter(b => b.slice(10, 13) === 'ROU' && cuCnp(b))
    if (r.length === 1) return r[0]
  }
  return null
}
function citesteTd2(r1: string, b: string): Mrz {
  const a = r1.padEnd(36, '<'), nr = b.slice(0, 9), nast = b.slice(13, 19), opt = b.slice(28, 35)
  const cnp = /^\d{7}$/.test(opt) && cnpValid(opt[0] + nast + opt.slice(1)) ? opt[0] + nast + opt.slice(1) : null
  const nm = /^I[DA<][A-Z<]{3}[A-Z]/.test(a) && /[A-Z]<<[A-Z]/.test(a.slice(5)) ? (() => { const [f, p = ''] = a.slice(5).split(/<{1,2}/).length ? a.slice(5).split('<<') : ['']; return { numeFamilie: f.replace(/<+$/, '').split('<').filter(Boolean).join(' '), prenume: p.replace(/<+$/, '').split('<').filter(Boolean).join(' ') } })() : { numeFamilie: '', prenume: '' }
  return { tip: 'buletin', tara: b.slice(10, 13).replace(/</g, ''), ...nm, numar: nr.replace(/<+$/, ''), nrPersonal: cnp, nastere: nast }
}

export type Mrz = { tip: 'pasaport' | 'buletin'; numar: string | null; tara: string; prenume: string; numeFamilie: string; nrPersonal: string | null; nastere?: string | null }

// TD3 = pasaport (2 x 44), TD1 = carte de identitate noua (3 x 30), TD2 = buletin vechi (2 x 36)
export function citesteMrz(linii: unknown): Mrz | null {
  const L = (Array.isArray(linii) ? linii : String(linii || '').split(/\n/)).map(x => curata(String(x))).filter(x => x.length >= 28)
  if (!L.length) return null
  const numeDin = (s: string) => { const [f, p = ''] = s.split('<<'); return { numeFamilie: nume(f), prenume: nume(p) } }
  // pasaport (exemplul oficial ICAO): P<UTOERIKSSON<<ANNA<MARIA<<… / L898902C36UTO7408122F1204159ZE184226B<<<<<10
  const i1 = L.findIndex(l => /^P[A-Z<]/.test(l) && l.length >= 40)
  if (i1 >= 0 && L[i1 + 1]?.length >= 42) {
    const a = L[i1].padEnd(44, '<'), b = L[i1 + 1].padEnd(44, '<')
    const nr = b.slice(0, 9), pers = b.slice(28, 42), nast = b.slice(13, 19)
    // Update 384: verificare strictă - cifra numărului + a datei nașterii + cifra finală compusă (un MRZ „citit” de AI din
    // imaginație trecea uneori o singură cifră de control, șansă 1 din 10)
    const compus = /\d/.test(b[43]) && ok(b.slice(0, 10) + b.slice(13, 20) + b.slice(21, 43), b[43])
    const sigur = L[i1 + 1].length >= 43 && compus && ok(nast, b[19])
    return { tip: 'pasaport', tara: a.slice(2, 5).replace(/</g, ''), ...numeDin(a.slice(5)),
      numar: sigur && ok(nr, b[9]) ? nr.replace(/<+$/, '') : null,
      nrPersonal: sigur && pers.replace(/</g, '') && (ok(pers, b[42]) || b[42] === '<') ? pers.replace(/<+$/, '') : null, nastere: sigur ? nast : null }
  }
  // carte de identitate noua (TD1): IDROU<numar><c>… / data nasterii… / NUME<<PRENUME; CNP-ul (dacă e) în câmpurile opționale
  const t1 = L.findIndex(l => /^[IAC][A-Z<]/.test(l) && l.length >= 28 && l.length <= 32)
  if (t1 >= 0 && L[t1 + 2]) {
    const a = L[t1].padEnd(30, '<'), b = L[t1 + 1].padEnd(30, '<'), nr0 = a.slice(5, 14)
    const compus = /\d/.test(b[29]) && ok(a.slice(5, 30) + b.slice(0, 7) + b.slice(8, 15) + b.slice(18, 29), b[29])
    const nast = b.slice(0, 6), nastOk = compus && /^\d{6}$/.test(nast) && ok(nast, b[6]), nr = compus ? nr0 : '#########'
    const cnp = [...(a.slice(15) + '<' + b.slice(18, 29)).matchAll(/\d{13}/g)].map(m => m[0]).find(c => cnpValid(c) && (!nastOk || c.slice(1, 7) === nast)) || null
    return { tip: 'buletin', tara: a.slice(2, 5).replace(/</g, ''), ...numeDin(L[t1 + 2]), numar: ok(nr, a[14]) ? nr.replace(/<+$/, '') : null, nrPersonal: cnp, nastere: nastOk ? nast : null }
  }
  // Update 386: rândul 2 al buletinului (cel cu cifre de control) ajunge și singur - în proba reală AI-ul l-a citit perfect,
  // dar rândul 1 (numele) trunchiat; un rând 2 cu UN caracter în plus se repară doar dacă trec toate cele 4 cifre de control
  const td2 = td2Rand2(L)
  if (td2) {
    const r1 = L.find(l => /^I[DA<]/.test(l) && l !== td2)
    return { ...citesteTd2(r1 || '', td2) }
  }
  // buletin romanesc (TD2, 2 x 36): IDROUNUME<<PRENUME / XZ123456<4ROU8911159M2811154 1234567 4
  // Update 383: la buletinul românesc CNP-ul NU e întreg în MRZ - câmpul opțional (poz. 28-34) = prima cifră a CNP-ului +
  // ultimele 6; la mijloc vine data nașterii (poz. 13-18, cu cifra ei de control). CNP = opt[0] + nașterea + opt[1..6].
  const t2 = L.findIndex(l => /^I[DA<]/.test(l) && l.length >= 34)
  if (t2 >= 0 && L[t2 + 1]?.length >= 34) {
    const a = L[t2].padEnd(36, '<'), b = L[t2 + 1].padEnd(36, '<'), nr = b.slice(0, 9)
    const compus = L[t2 + 1].length >= 35 && /\d/.test(b[35]) && ok(b.slice(0, 10) + b.slice(13, 20) + b.slice(21, 35), b[35])
    const nast = b.slice(13, 19), nastOk = compus && /^\d{6}$/.test(nast) && ok(nast, b[19]), opt = b.slice(28, 35)
    let cnp: string | null = null
    if (nastOk && /^\d{7}$/.test(opt) && cnpValid(opt[0] + nast + opt.slice(1))) cnp = opt[0] + nast + opt.slice(1)
    // (fără căutarea „13 cifre la rând” de după poz. 20: acolo sunt expirarea + câmpul opțional, ar ieși un CNP fals)
    return { tip: 'buletin', tara: a.slice(2, 5).replace(/</g, ''), ...numeDin(a.slice(5)), numar: compus && ok(nr, b[9]) ? nr.replace(/<+$/, '') : null, nrPersonal: cnp, nastere: nastOk ? nast : null }
  }
  return null
}

// ── Update 383: județul de pe act din prescurtare (raportat direct: buletin „Jud.IS” citit ca „Suceava”) ──
export const JUDETE_COD: Record<string, string> = { AB: 'Alba', AR: 'Arad', AG: 'Argeș', BC: 'Bacău', BH: 'Bihor', BN: 'Bistrița-Năsăud', BT: 'Botoșani', BV: 'Brașov',
  BR: 'Brăila', BZ: 'Buzău', CS: 'Caraș-Severin', CL: 'Călărași', CJ: 'Cluj', CT: 'Constanța', CV: 'Covasna', DB: 'Dâmbovița', DJ: 'Dolj', GL: 'Galați', GR: 'Giurgiu',
  GJ: 'Gorj', HR: 'Harghita', HD: 'Hunedoara', IL: 'Ialomița', IS: 'Iași', IF: 'Ilfov', MM: 'Maramureș', MH: 'Mehedinți', MS: 'Mureș', NT: 'Neamț', OT: 'Olt',
  PH: 'Prahova', SM: 'Satu Mare', SJ: 'Sălaj', SB: 'Sibiu', SV: 'Suceava', TR: 'Teleorman', TM: 'Timiș', TL: 'Tulcea', VS: 'Vaslui', VL: 'Vâlcea', VN: 'Vrancea', B: 'București' }
export const faraDiacritice = (s: string) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
// „Jud.IS Sat.Mădârjești …” -> Iași; „Mun.București Sec.3” -> București; „jud. Iași” -> Iași; altfel ''
export function judetDinText(t: string): string {
  const s = String(t || '')
  const cod = /\bJud(?:e[tț]ul)?\.?\s*([A-Z]{1,2})\b(?![a-zăâîșț])/.exec(s)?.[1]
  if (cod && JUDETE_COD[cod]) return JUDETE_COD[cod]
  if (/\b(Mun\.?|Municipiul)\s*Bucure[sș]ti|\bSec(?:t(?:or|\.))?\.?\s*\d/i.test(s)) return 'București'
  const nume = /\bjud(?:e[tț]ul)?\.?\s*([A-ZĂÂÎȘȚa-zăâîșț][a-zăâîșț-]+(?:\s[A-ZĂÂÎȘȚ][a-zăâîșț]+)?)/i.exec(s)?.[1]
  if (nume) { const g = Object.values(JUDETE_COD).find(j => faraDiacritice(j) === faraDiacritice(nume)); if (g) return g }
  return ''
}

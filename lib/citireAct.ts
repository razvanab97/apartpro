import sharp from 'sharp'
import { combinaCitiri, type CitireBruta, type ActVerificat } from '@/lib/actCombinat'
import { citesteMrz } from '@/lib/actIdentitate'

// Citirea unui act de identitate din poză (Update 383, raportat direct: citea greșit și inventa date). Un singur loc pentru
// Calendar, Asistent și fișa oaspetelui. Pașii (v2, după proba pe un buletin real fotografiat mic și rotit):
// 1. AI-ul spune doar UNDE e actul în poză și dacă e un act; 2. actul se decupează și se mărește (nu toată poza);
// 3. orientarea: actul e mai lat decât înalt -> rămân 2 variante (x / x+180°); zona MRZ de jos a fiecăreia se citește
// separat, foarte mărită, și câștigă varianta ale cărei cifre de control ies; 4. actul întors drept se citește de 2 ori
// (color + clarificat). Alegerea valorilor (MRZ, cifre de control, județ, ce nu se potrivește) e în lib/actCombinat.

const OPENAI_KEY = process.env.OPENAI_API_KEY ?? ''
const URL_AI = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions'
const MODEL = process.env.OPENAI_ACT_MODEL || 'gpt-4.1'
const MODEL_REZERVA = 'gpt-4o'

const PROMPT = `Ești operator la recepția unei pensiuni și transcrii un act de identitate (buletin / carte de identitate românească sau străină, pașaport, permis de ședere) dintr-o fotografie. Fotografia poate fi rotită (90° / 180° / 270°), înclinată, cu reflexii sau neclară — citește oricum, întorcând mental textul.
Reguli STRICTE:
- Transcrii EXACT ce scrie pe act, caracter cu caracter. NU ghicești, NU completezi din alte câmpuri, NU inventezi. Un câmp pe care nu-l vezi clar = string gol "".
- CNP-ul: exact cele 13 cifre tipărite în câmpul CNP (pe buletinul românesc e sus, lângă „CNP”). Numără cifrele. Nu-l deduci din data nașterii.
- Seria = cele 2 litere de lângă „SERIA”; numărul = cifrele de lângă „NR”.
- Numele: câmpul „Nume / Nom / Last name” (numele de familie) și „Prenume / Prénom / First name”, cu diacriticele și cratimele de pe act.
- Domiciliul (doar la buletin): copiază textul de la „Domiciliu / Adresse / Address” EXACT, cu prescurtările de pe act (ex. „Jud.IS Sat.Exemplu (Com.Test) nr.12”). Apoi: judet = ce scrie după „Jud.” (prescurtarea, ex. „IS”, sau numele); localitate = orașul / satul (fără „Mun.”, „Sat.”, „Orș.”), cu comuna în paranteză dacă apare; strada = tot ce urmează (str., nr., bl., sc., et., ap.) — la sate fără stradă, doar „nr. …”. NU confunda cu locul nașterii („Loc naștere”).
- mrz: rândurile de jos cu „<<<” (2 sau 3 rânduri), exact cum sunt, inclusiv fiecare „<”. Listă goală dacă nu există.
- rotire: cu câte grade trebuie rotită fotografia în sensul acelor de ceasornic ca textul actului să fie drept (0, 90, 180 sau 270).
- este_act: false dacă imaginea NU e un act de identitate (de ex. o captură Airbnb, o factură) — atunci restul câmpurilor gol.
Răspunde STRICT cu JSON: {"este_act":true,"tip_act":"buletin|pasaport","nume_familie":"","prenume":"","cnp":"","serie":"","numar":"","tara":"ROU","data_nasterii":"ZZ.LL.AAAA","domiciliu":"","judet":"","localitate":"","strada":"","mrz":[],"rotire":0}`

const PROMPT_LOC = `Imaginea poate conține un act de identitate (buletin / carte de identitate, pașaport, permis de ședere) fotografiat pe o masă, poate rotit sau înclinat.
Răspunde STRICT cu JSON: {"este_act":true,"tip_act":"buletin|pasaport","rotire":0,"cadru":{"x0":0.1,"y0":0.1,"x1":0.9,"y1":0.9}}
- este_act: false dacă NU e un act de identitate (captură de ecran, factură, altă poză).
- cadru: dreptunghiul care cuprinde TOT actul, în fracțiuni (0-1) din lățimea și înălțimea imaginii așa cum o vezi (x de la stânga, y de sus). Mai bine puțin prea mare decât tăiat.
- rotire: cu câte grade trebuie rotită imaginea în sensul acelor de ceasornic ca textul actului să fie drept (0, 90, 180, 270).`
const PROMPT_MRZ = `Imaginea e partea de jos a unui act de identitate. Transcrie EXACT rândurile zonei MRZ (fontul OCR-B, rândurile lungi cu „<”): fiecare rând complet, caracter cu caracter, fără spații, cu fiecare „<”. Cifra 0 și litera O, cifra 1 și litera I: scrie exact ce vezi. Fără rânduri MRZ: listă goală.
Răspunde STRICT cu JSON: {"mrz":["…","…"]}`

async function apelJson(prompt: string, b64: string, max = 900): Promise<Record<string, unknown> & { eroare?: string }> {
  const trimite = (model: string) => fetch(URL_AI, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_KEY}` },
    body: JSON.stringify({ model, temperature: 0, max_tokens: max, response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}`, detail: 'high' } }] }] }),
  })
  let res = await trimite(MODEL)
  if (!res.ok && [400, 403, 404].includes(res.status) && MODEL !== MODEL_REZERVA) { const t = await res.clone().text(); if (/model/i.test(t)) res = await trimite(MODEL_REZERVA) }
  const d = await res.json().catch(() => ({}))
  if (d.error) return { eroare: d.error.message || 'Eroare AI' }
  try { return JSON.parse(d.choices?.[0]?.message?.content || '{}') } catch { return { eroare: 'Răspuns AI invalid' } }
}

// ── imaginea ── (sharp face o singură rotire pe operație, deci fiecare pas pe buffer separat)
const jpg = (p: sharp.Sharp) => p.jpeg({ quality: 95 }).toBuffer()
const drept = (buf: Buffer) => jpg(sharp(buf, { failOn: 'none' }).rotate())          // după EXIF
const roteste = (buf: Buffer, g: number) => g ? jpg(sharp(buf).rotate(g)) : Promise.resolve(buf)
async function dim(buf: Buffer) { const m = await sharp(buf).metadata(); return { w: m.width || 1, h: m.height || 1 } }
// mărită: latura lată la „lat” px (pozele mici se măresc); clar = alb-negru, contrast întins, mai ascuțită
async function pregatita(buf: Buffer, lat: number, clar = false): Promise<string> {
  const { w, h } = await dim(buf)
  let p = sharp(buf).resize(w >= h ? { width: lat, kernel: 'lanczos3' } : { height: lat, kernel: 'lanczos3' })
  if (clar) p = p.grayscale().normalise().sharpen({ sigma: 1.2 })
  return (await p.jpeg({ quality: 92 }).toBuffer()).toString('base64')
}
type Cadru = { x0: number; y0: number; x1: number; y1: number }
// decuparea actului, cu margine (cadrul dat de AI e aproximativ); cadru absurd -> toată poza
async function decupat(buf: Buffer, c: Cadru | null | undefined): Promise<Buffer> {
  const ok = c && [c.x0, c.y0, c.x1, c.y1].every(x => typeof x === 'number' && x >= -0.05 && x <= 1.05) && c.x1 - c.x0 > 0.08 && c.y1 - c.y0 > 0.08
  if (!ok) return buf
  const { w, h } = await dim(buf), m = 0.07
  const x0 = Math.max(0, c!.x0 - m), y0 = Math.max(0, c!.y0 - m), x1 = Math.min(1, c!.x1 + m), y1 = Math.min(1, c!.y1 + m)
  if ((x1 - x0) * (y1 - y0) > 0.9) return buf
  const left = Math.round(x0 * w), top = Math.round(y0 * h)
  return jpg(sharp(buf).extract({ left, top, width: Math.max(1, Math.round(x1 * w) - left), height: Math.max(1, Math.round(y1 * h) - top) }))
}
// fâșia de jos a actului întors drept (acolo e MRZ-ul), mărită mult
async function fasieMrz(buf: Buffer): Promise<string> {
  const { w, h } = await dim(buf), top = Math.round(h * 0.62)
  const f = await jpg(sharp(buf).extract({ left: 0, top, width: w, height: h - top }))
  return (await sharp(f).resize({ width: 2400, kernel: 'lanczos3' }).grayscale().normalise().sharpen({ sigma: 1 }).jpeg({ quality: 92 }).toBuffer()).toString('base64')
}

export type RezultatAct = ActVerificat & { eroare?: string; citiri?: number; depanare?: unknown }
// o poză care nu e act se oprește după primul pas (o singură cerere AI); rapid rămâne pentru compatibilitate
export async function citesteAct(base64Data: string, o: { rapid?: boolean; depanare?: boolean } = {}): Promise<RezultatAct> {
  const gol = combinaCitiri([])
  if (!OPENAI_KEY) return { ...gol, eroare: 'Lipsește OPENAI_API_KEY pe server' }
  let buf: Buffer
  try { buf = await drept(Buffer.from(base64Data, 'base64')) } catch { return { ...gol, eroare: 'Poza nu se poate citi' } }
  // 1. unde e actul
  const loc = await apelJson(PROMPT_LOC, await pregatita(buf, 1600), 200)
  if (loc.eroare) return { ...gol, eroare: String(loc.eroare) }
  if (loc.este_act === false) return { ...gol, citiri: 1 }
  // 2. decupat
  const act = await decupat(buf, loc.cadru as Cadru)
  // 3. orientarea: actul e lat; cele 2 variante late se verifică prin MRZ (cifre de control)
  const { w, h } = await dim(act)
  const rotAi = [0, 90, 180, 270].includes(Number(loc.rotire)) ? Number(loc.rotire) : 0
  const late = w >= h ? [0, 180] : [90, 270]
  const ordine = late.includes(rotAi) ? [rotAi, late.find(g => g !== rotAi)!] : late
  const variante = await Promise.all(ordine.map(g => roteste(act, g)))
  const mrzuri = await Promise.all(variante.map(async v => apelJson(PROMPT_MRZ, await fasieMrz(v), 300)))
  const okMrz = mrzuri.map(m => { const r = citesteMrz(m.mrz); return r?.numar ? 2 + (r.nrPersonal ? 1 : 0) : r ? 1 : 0 })
  const ales = okMrz[1] > okMrz[0] ? 1 : 0
  const actDrept = variante[ales]
  // 4. citirile complete pe actul întors drept
  const [r1, r2] = await Promise.all([apelJson(PROMPT + '\nFotografia e deja decupată pe act și întoarsă drept.', await pregatita(actDrept, 2000)), apelJson(PROMPT + '\nFotografia e deja decupată pe act, întoarsă drept, alb-negru și clarificată.', await pregatita(actDrept, 2000, true))])
  const brut = [r1, r2].filter(r => !r.eroare).map(j => ({ ...j, nume: `${j.prenume || ''} ${j.nume_familie || ''}`.trim() } as CitireBruta))
  const mrzCitit = mrzuri[ales] && !mrzuri[ales].eroare && Array.isArray(mrzuri[ales].mrz) ? [{ este_act: true, mrz: mrzuri[ales].mrz as string[] } as CitireBruta] : []
  if (!brut.length && !mrzCitit.length) return { ...gol, eroare: String(r1.eroare || 'Eroare la citire') }
  const rez = combinaCitiri([...brut, ...mrzCitit])
  return { ...rez, citiri: 1 + mrzuri.length + brut.length,
    ...(o.depanare ? { depanare: { loc, dim: { w, h }, ordine, okMrz, ales: ordine[ales], mrz: mrzuri.map(m => m.mrz), citiri: brut } } : {}) }
}

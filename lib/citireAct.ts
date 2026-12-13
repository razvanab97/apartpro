import sharp from 'sharp'
import { combinaCitiri, type CitireBruta, type ActVerificat } from '@/lib/actCombinat'

// Citirea unui act de identitate din poză (Update 383, raportat direct: citea greșit și inventa date). Un singur loc pentru
// Calendar, Asistent și fișa oaspetelui. Pașii: poza se îndreaptă după EXIF, se mărește și se clarifică; AI-ul (model
// de vedere mai bun decât gpt-4o-mini) citește actul de 2 ori - originalul și varianta clarificată; dacă spune că actul e
// rotit, încă o citire pe poza întoarsă drept. Alegerea valorilor (MRZ, cifre de control, județ) e în lib/actCombinat.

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

async function apel(model: string, b64: string, nota: string) {
  return fetch(URL_AI, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_KEY}` },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 900, response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT + (nota ? `\n${nota}` : '') }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}`, detail: 'high' } }] }] }),
  })
}
async function citeste(b64: string, nota = ''): Promise<CitireBruta & { eroare?: string }> {
  let res = await apel(MODEL, b64, nota)
  if (!res.ok && [400, 403, 404].includes(res.status) && MODEL !== MODEL_REZERVA) { const t = await res.clone().text(); if (/model/i.test(t)) res = await apel(MODEL_REZERVA, b64, nota) }
  const d = await res.json().catch(() => ({}))
  if (d.error) return { eroare: d.error.message || 'Eroare AI' }
  try { const j = JSON.parse(d.choices?.[0]?.message?.content || '{}'); return { ...j, nume: `${j.prenume || ''} ${j.nume_familie || ''}`.trim() } } catch { return { eroare: 'Răspuns AI invalid' } }
}

// variantele pozei: dreaptă după EXIF, latura mare 1600-2400 px (pozele mici se măresc), rotită la cerere; „clar” = alb-negru,
// contrast întins, mai ascuțită (ajută la reflexii / poze mișcate)
async function varianta(buf: Buffer, rot: number, clar: boolean): Promise<string> {
  // sharp face o singură rotire pe operație: întâi EXIF, apoi întoarcerea, apoi mărirea / clarificarea
  let img = await sharp(buf, { failOn: 'none' }).rotate().jpeg({ quality: 95 }).toBuffer()
  if (rot) img = await sharp(img).rotate(rot).jpeg({ quality: 95 }).toBuffer()
  const meta = await sharp(img).metadata(), w = meta.width || 0, h = meta.height || 0
  const tinta = Math.min(2400, Math.max(1600, Math.max(w, h) || 2000))
  let p = sharp(img).resize(w >= h ? { width: tinta, kernel: 'lanczos3' } : { height: tinta, kernel: 'lanczos3' })
  if (clar) p = p.grayscale().normalise().sharpen({ sigma: 1.2 })
  return (await p.jpeg({ quality: 92 }).toBuffer()).toString('base64')
}

export type RezultatAct = ActVerificat & { eroare?: string; citiri?: number }
// rapid = întâi o citire (Asistentul: majoritatea pozelor atașate nu sunt acte); restul doar dacă e act
export async function citesteAct(base64Data: string, o: { rapid?: boolean } = {}): Promise<RezultatAct> {
  if (!OPENAI_KEY) return { ...combinaCitiri([]), eroare: 'Lipsește OPENAI_API_KEY pe server' }
  let buf: Buffer
  try { buf = Buffer.from(base64Data, 'base64'); await sharp(buf).metadata() } catch { return { ...combinaCitiri([]), eroare: 'Poza nu se poate citi' } }
  const [b0, b1] = await Promise.all([varianta(buf, 0, false), varianta(buf, 0, true)])
  const citiri: (CitireBruta & { eroare?: string })[] = []
  if (o.rapid) {
    const r = await citeste(b0); citiri.push(r)
    if (r.eroare) return { ...combinaCitiri([]), eroare: r.eroare }
    if (r.este_act === false) return { ...combinaCitiri([]), citiri: 1 }
    citiri.push(await citeste(b1, 'Fotografia e alb-negru și clarificată.'))
  } else citiri.push(...await Promise.all([citeste(b0), citeste(b1, 'Fotografia e alb-negru și clarificată.')]))
  const bune = citiri.filter(r => !r.eroare)
  if (!bune.length) return { ...combinaCitiri([]), eroare: citiri[0]?.eroare || 'Eroare la citire' }
  // actul e rotit: încă o citire pe poza întoarsă drept (cea mai sigură - pusă ultima, câștigă la egalitate)
  const rot = [90, 180, 270].find(g => bune.some(r => Number(r.rotire) === g))
  if (rot && bune.some(r => r.este_act !== false)) {
    const r = await citeste(await varianta(buf, rot, false), 'Fotografia a fost întoarsă drept.')
    if (!r.eroare) bune.push({ ...r, rotire: 0 })
  }
  return { ...combinaCitiri(bune), citiri: bune.length }
}

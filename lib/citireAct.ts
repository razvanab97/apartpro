import sharp from 'sharp'
import { combinaCitiri, type CitireBruta, type ActVerificat } from '@/lib/actCombinat'
import { citesteMrz, cnpValid } from '@/lib/actIdentitate'

// Citirea unui act de identitate din poză (Update 383-386, raportat direct: citea greșit și inventa date). Un singur loc
// pentru Calendar, Asistent și fișa oaspetelui. v3, după probele pe un buletin real fotografiat mic și rotit (AI-ul nu știe
// fiabil nici unde e actul, nici cum e rotit): 1. este act? 2. zona MRZ se citește pe toate cele 4 rotiri ale pozei - câștigă
// rotirea al cărei MRZ trece verificarea strictă (toate cifrele de control); 3. citirile complete pe poza întoarsă drept
// (color + clarificată); fără MRZ valid, citiri pe toate cele 4 rotiri și câștigă cea mai coerentă. Valorile se aleg în
// lib/actCombinat (MRZ, cifre de control, județ, ce nu se potrivește rămâne gol + „de verificat”).

const OPENAI_KEY = process.env.OPENAI_API_KEY ?? ''
const URL_AI = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions'
// modelele (probe pe buletinul real, 13.12.2026): gpt-5.1 / gpt-5.2 citesc actul complet corect (CNP, serie, nume, localitate
// cu diacritice) dar încet; gpt-4.1-mini citește repede rândul MRZ valid pe rotirea bună; gpt-5, gpt-5-mini, o3, o4-mini sunt
// retrase pe cont. Pașii rapizi (este act? / MRZ pe 4 rotiri) cu modelele rapide, citirile complete cu modelul bun.
const RAPID = process.env.OPENAI_ACT_MODEL_RAPID || 'gpt-4.1-mini'
const MODELE_MRZ = [RAPID, 'gpt-4o'].filter((x, i, a) => a.indexOf(x) === i)
// citirea completă: modelul bun, cu rezervă dacă e retras / indisponibil
const MODELE = [process.env.OPENAI_ACT_MODEL, 'gpt-5.1', 'gpt-5.2', 'gpt-4o'].filter((x, i, a): x is string => !!x && a.indexOf(x) === i)
const eRationament = (m: string) => /^(gpt-5|o\d)/.test(m)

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
const PROMPT_MRZ = `Imaginea conține un act de identitate. Găsește zona MRZ (rândurile lungi cu „<<<”, de obicei la baza actului) și transcrie EXACT rândurile zonei MRZ (fontul OCR-B, rândurile lungi cu „<”): fiecare rând complet, caracter cu caracter, fără spații, cu fiecare „<”. Cifra 0 și litera O, cifra 1 și litera I: scrie exact ce vezi. Fără rânduri MRZ: listă goală.
Răspunde STRICT cu JSON: {"mrz":["…","…"]}`

// panaLa = momentul (ms) după care nu mai așteptăm (al fiecărei citiri): un model lent (gpt-5.1) e întrerupt și se trece pe ultimul din listă
async function apelJson(prompt: string, b64: string, max = 900, model?: string | string[], panaLa = 0): Promise<Record<string, unknown> & { eroare?: string; model?: string }> {
  const trimite = (m: string, ms: number) => fetch(URL_AI, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENAI_KEY}` }, signal: AbortSignal.timeout(Math.max(3000, ms)),
    body: JSON.stringify({ model: m, response_format: { type: 'json_object' },
      ...(eRationament(m) ? { max_completion_tokens: max + 6000, reasoning_effort: 'low' } : { temperature: 0, max_tokens: max }),
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}`, detail: 'high' } }] }] }),
  })
  const lista = Array.isArray(model) ? model : model ? [model] : MODELE
  for (let i = 0; i < lista.length; i++) {
    const m = lista[i], ultim = i === lista.length - 1
    // modelul lent primește timpul rămas minus ~10 s (rezerva pentru ultimul model); ultimul - tot ce a rămas
    const ramas = panaLa ? panaLa - Date.now() : 50_000, ms = ultim ? ramas : Math.min(eRationament(m) ? 32_000 : 20_000, ramas - 10_000)
    if (!ultim && ms < 4000) continue
    let res: Response
    try { res = await trimite(m, ms) } catch { if (ultim) return { eroare: 'Citirea a durat prea mult', model: m }; i = lista.length - 2; continue }
    if (!res.ok && [400, 403, 404].includes(res.status) && !ultim) { const t = await res.clone().text(); if (/does not exist|deprecat|not found|do not have access|model_not_found/i.test(t)) continue }
    const d = await res.json().catch(() => ({}))
    if (d.error) return { eroare: d.error.message || 'Eroare AI', model: m }
    try { return { ...JSON.parse(d.choices?.[0]?.message?.content || '{}'), model: m } } catch { return { eroare: 'Răspuns AI invalid', model: m } }
  }
  return { eroare: 'Niciun model disponibil' }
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
export type RezultatAct = ActVerificat & { eroare?: string; citiri?: number; depanare?: unknown }
const scorMrz = (m: unknown) => { const r = citesteMrz(m); return r?.numar ? 2 + (r.nrPersonal ? 1 : 0) : 0 }
// cât de coerentă e o citire completă (fără MRZ valid): CNP valid, seria / numărul în formă, nume, domiciliu cu „Jud.”
const scorCitire = (r: Record<string, unknown>) => (cnpValid(String(r.cnp || '').replace(/\D/g, '')) ? 3 : 0) + (/^[A-Z]{2}$/.test(String(r.serie || '')) && /^\d{6,7}$/.test(String(r.numar || '')) ? 2 : 0)
  + (String(r.nume_familie || '').trim() && String(r.prenume || '').trim() ? 1 : 0) + (/jud/i.test(String(r.domiciliu || '')) ? 1 : 0)

// o poză care nu e act se oprește după primul pas (o cerere AI); rapid rămâne pentru compatibilitate; model = doar la probe
// timpMs: cât poate dura toată citirea (Asistentul mai are nevoie de timp după ea, în aceeași funcție de 60 s)
export async function citesteAct(base64Data: string, o: { rapid?: boolean; depanare?: boolean; model?: string; timpMs?: number } = {}): Promise<RezultatAct> {
  const gol = combinaCitiri([])
  if (!OPENAI_KEY) return { ...gol, eroare: 'Lipsește OPENAI_API_KEY pe server' }
  let buf: Buffer
  try { buf = await drept(Buffer.from(base64Data, 'base64')) } catch { return { ...gol, eroare: 'Poza nu se poate citi' } }
  const t0 = Date.now()
  const panaLa = t0 + (o.timpMs || 50_000)   // toată citirea sub ~50 s (funcțiile Vercel au maxim 60)
  const apel = (p: string, b: string, mx: number, m?: string | string[]) => apelJson(p, b, mx, m, panaLa)
  // 1. e un act?
  const loc = await apel(PROMPT_LOC, await pregatita(buf, 1600), 200, o.model || [RAPID, 'gpt-4o'])
  if (loc.eroare) return { ...gol, eroare: String(loc.eroare) }
  if (loc.este_act === false) return { ...gol, citiri: 1 }
  // 2. MRZ pe toate cele 4 rotiri; câștigă prima rotire cu MRZ valid (verificare strictă)
  const ROT = [0, 90, 180, 270]
  const rotite = await Promise.all(ROT.map(g => roteste(buf, g)))
  const mod = o.model ? [o.model] : MODELE_MRZ
  const imgRot = await Promise.all(rotite.map(v => pregatita(v, 2000)))
  const mrzToate = await Promise.all(imgRot.flatMap(b => mod.map(m => apel(PROMPT_MRZ, b, 400, m))))
  // pe fiecare rotire, cea mai bună dintre citirile modelelor
  const mrzuri = ROT.map((_, i) => { const c = mrzToate.slice(i * mod.length, (i + 1) * mod.length); return c.reduce((a, b) => (b.eroare ? 0 : scorMrz(b.mrz)) > (a.eroare ? 0 : scorMrz(a.mrz)) ? b : a) })
  const scoruri = mrzuri.map(m => m.eroare ? 0 : scorMrz(m.mrz))
  const iMrz = scoruri.indexOf(Math.max(...scoruri))
  const mrzCitit = scoruri[iMrz] > 0 ? [{ este_act: true, mrz: mrzuri[iMrz].mrz as string[] } as CitireBruta] : []
  // 3. citirile complete: pe rotirea cu MRZ valid (color + clarificată); altfel pe toate 4, câștigă cea mai coerentă
  // citirile complete cu modelul bun: color + clarificată (două priviri; ce nu se potrivește rămâne gol + „de verificat”)
  const citeste = async (v: Buffer, clar: boolean, m?: string | string[]) => apel(PROMPT + (clar ? '\nFotografia e alb-negru și clarificată.' : ''), await pregatita(v, 2000, clar), 900, o.model || m)
  let brute: Record<string, unknown>[], rotAleasa: number | null = null
  if (mrzCitit.length) { rotAleasa = ROT[iMrz]; brute = await Promise.all([citeste(rotite[iMrz], false), citeste(rotite[iMrz], true)]) }
  else {
    // fără MRZ valid: rotirea cea mai coerentă după o citire rapidă pe fiecare, apoi cele 2 citiri bune pe ea
    const toate = await Promise.all(rotite.map(v => citeste(v, false, [RAPID, 'gpt-4o'])))
    const sc = toate.map(r => r.eroare ? -1 : scorCitire(r)), best = sc.indexOf(Math.max(...sc))
    rotAleasa = ROT[best]
    brute = await Promise.all([citeste(rotite[best], false), citeste(rotite[best], true)])
  }
  const brut = brute.filter(r => !r.eroare).map(j => ({ ...j, nume: `${j.prenume || ''} ${j.nume_familie || ''}`.trim() } as CitireBruta))
  if (!brut.length && !mrzCitit.length) return { ...gol, eroare: String(brute[0]?.eroare || 'Eroare la citire') }
  const rez = combinaCitiri([...brut, ...mrzCitit])
  return { ...rez, citiri: 1 + mrzToate.length + brute.length + (mrzCitit.length ? 0 : 2),
    ...(o.depanare ? { depanare: { secunde: Math.round((Date.now() - t0) / 100) / 10, modele: [loc.model, ...mrzToate.map(m => m.model), ...brute.map(b => b.model)], erori: [loc, ...mrzToate, ...brute].map(x => x.eroare).filter(Boolean),
      scoruriMrz: scoruri, rotire: rotAleasa, mrz: mrzToate.map(m => [m.model, m.mrz]), citiri: brut } } : {}) }
}

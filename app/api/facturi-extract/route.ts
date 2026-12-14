import { NextRequest, NextResponse } from 'next/server'
import { dovadaPlata } from '@/lib/facturaLuna'

const OPENAI_KEY = process.env.OPENAI_API_KEY ?? ''

const FURNIZORI: Record<string, string[]> = {
  'E.ON Curent':    ['e.on energie','eon energie','eon curent','energie electrica','electricitate','standard electricity','curent electric','kwh'],
  'E.ON Gaz':       ['gaz natural','consum gaz','eon gaz','mc gaz','standard gas','gaze naturale','metri cubi gaz','mwh gaz'],
  'Urbica':         ['urbica','apa canal','apa rece','apa calda','termoficare urbica'],
  'TermoService':   ['termoservice','termoficare','caldura','gigacalorie','gcal','tsiasi','termo-service','sc termo'],
  'Salubris':       ['salubris','salubritate','gunoi','deseuri','colectare'],
  'Orange':         ['orange','abonament orange'],
  'Vodafone':       ['vodafone','abonament vodafone'],
  'Royal':          ['royal','royal imob','royal property','bl. r7','r7 sc'],
  'Internet':       ['internet','fibra','broadband','rds','digi','telekom'],
  // chiria facturata de proprietar (ex. VMD Investment la Urban Oasis / Mint Loft, cerut direct: „factura de la VMD se pune
  // în locul chiriei”); VMD refactureaza uneori si utilitati - atunci tipul serviciului le numeste si merge la Asociație
  'Chirie':         ['chirie','inchiriere','închiriere','contravaloare folosinta'],
  'Asociatie':      ['asociatie','fond rulment','intretinere','cheltuieli comune','cheltuiala ','plata cheltuieli','plată cheltuieli','e-bloc','ebloc','nota de plata','kondo plus'],
  'Alta':           [],
}

export async function POST(req: NextRequest) {
  try {
    const { base64Data, mimeType, filename } = await req.json()
    if (!base64Data) return NextResponse.json({ error: 'No file data' }, { status: 400 })

    const isImage = mimeType?.startsWith('image/')
    const mediaType = isImage ? mimeType : 'application/pdf'

    const URBICA_COD_MAP: Record<string,string> = {
      'isextia5': '83', 'is1c3zgu': '94', 'isue3rni': '88', 'isqu7njc': '99',
      'isrjpjvo': '32', 'is9woaaw': '33',
      'isbiba8y': '59', 'is9pgrum': '9', 'isxdhxbg': '64', 'islynpyd': '16',
    }

    const prompt = `Esti un expert in citirea facturilor romanesti. Analizeaza aceasta factura si extrage EXACT:
1. Furnizor: numele companiei emitente
2. Suma CURENTA de plata - REGULA PENTRU TOATE FACTURILE: ne intereseaza DOAR suma lunii curente, fara restante/solduri anterioare/penalizari/fonduri. Pune aceasta valoare atat in "suma_totala" cat si in "suma_luna_curenta".
   - Pentru facturi normale: cauta 'Total valoare factura curenta' sau 'Suma factura curenta'
   - Pentru TermoService (tsiasi.ro): cauta EXACT 'Total luna [LUNA] [AN]:' - aceasta e suma lunii curente. NU folosi 'Rest de plata' sau 'Restanta' care includ datorii vechi
   - Pentru E-BLOC (e-bloc.ro, Kondo Plus): cauta EXACT 'TOTAL LUNA CURENTĂ:' - aceasta e suma corecta. NU folosi 'TOTAL DE PLATĂ' care include restante
   - Pentru URBICA ('SITUAȚIE INDIVIDUALĂ'): suma corecta este DOAR valoarea de pe randul 'Luna curentă' (ex: 'Luna curentă ... 668,97' → 668.97). NU folosi 'Total general' si NU aduna 'Restanța întreținere', 'Restanță fonduri', 'Penalizări' sau 'Fond reparații'/'Fond rulment'/'Fond modernizare lift'. Pune aceeasi valoare si in "suma_luna_curenta".
   - Pentru Royal (aplicatie mobila, Bl. R7): e un screenshot cu lista de cheltuieli individuale grupate pe luna (Salubris, ApaVital, Administratie, Cheltuieli statie de pompare etc), fiecare cu status 'Neachitata' si o suma. Screenshot-ul poate arata MAI MULTE luni deodata (grupate sub un titlu de luna, ex. 'Iunie 2026', 'Mai 2026') - CITESTE TOATE lunile vizibile in imagine, nu doar prima de sus. Pentru FIECARE luna: suma_totala = suma valorilor mari (NU sumele mici rosii de 'restanta' de sub fiecare, alea sunt penalizari separate deja incluse in valoarea mare) ale TUTUROR liniilor din acea luna. Furnizor = 'Royal'. Adresa = apartamentul din header (ex: 'Bl. R7, sc. A, ap. 99'). nr_apartament = numarul din header. Populeaza campul "facturi_multiple" cu CATE UN OBIECT PENTRU FIECARE LUNA vizibila in imagine (chiar daca e doar una), cu perioada/suma_totala/detalii proprii fiecarei luni; campurile perioada/suma_totala/detalii de la nivelul principal al JSON-ului trebuie sa fie identice cu prima luna din facturi_multiple (compatibilitate). In "detalii" (atat la nivel principal cat si in fiecare intrare din facturi_multiple) scrie OBLIGATORIU calculul exact, verificat, cu fiecare linie si suma ei si rezultatul final, ca sa poata fi verificat manual, ex: "Salubris 38.1 + ApaVital 146.78 + Administratie 156.15 + Cheltuieli statie de pompare 10.49 = 351.52 RON (Iunie 2026)".
   - NU folosi 'Sold de plata', 'Total de achitat', 'Rest de plata' care includ restante
2b. CAPTURI DIN PORTALURI DE ASOCIATIE / INTRETINERE (ex. Urbica online: tabel 'Descriere | Dată emitere | Valoare' cu randuri 'Cheltuiala <luna> <an>' si 'Plată cheltuieli cu CI …'): perioada = EXACT luna din 'Cheltuiala <luna> <an>' (ex. 'august 2026' - NU luna din data emiterii sau a platii), suma_totala = valoarea acelui rand, data_emitere = data de pe randul 'Cheltuiala', tip_serviciu = 'intretinere asociatie'. Daca exista si un rand 'Plată …' cu aceeasi valoare: este_dovada_plata = true, data_plata = data acelui rand. Furnizorul: doar daca scrie in imagine (ex. logo/nume Urbica), altfel null - NU inventa si NU pune 'Alte'. Scadenta: doar daca scrie, altfel null.
3. Data scadentei (termenul limita de plata, format YYYY-MM-DD) - cauta 'Data scadenta', 'Termen plata', 'Data limita'
4. Data emiterii facturii (format YYYY-MM-DD) - cauta 'Data emitere', 'Data facturii', 'Emisa la'
5. Perioada facturata - pentru URBICA, luna facturata scrie de obicei chiar in TITLUL/antetul documentului (nu doar in corpul facturii) - verifica intai acolo daca in corpul facturii nu e clar.
5. Numarul facturii - copiaza-l EXACT, cifra cu cifra, inclusiv tot ce e dupa "/" (ex: "AV980/26706972", nu "AV980/1" sau alta trunchiere/aproximare). Daca nu esti sigur ca ai citit numarul COMPLET si corect (ex: cifre neclare, taiate din cadru, sau vezi doar un numar de pagina/referinta scurt care nu pare numarul real al facturii), NU ghici si NU intoarce un numar partial sau generic - intoarce null. Un numar gresit sau trunchiat poate face doua facturi diferite sa para identice si sa fie blocate ca duplicat.
   - Pentru URBICA ('SITUAȚIE INDIVIDUALĂ'): acest document NU are un numar de factura propriu - tabelul 'Serie și nr. factură' listeaza numerele facturilor INDIVIDUALE ale furnizorilor din spate (apa, paza, salubritate etc), care sunt ACELEASI pe situatia fiecarui apartament din bloc in luna respectiva (ex: linia 'Apă rece' → 'AV980/1' apare identic la toate apartamentele, nu e un identificator unic al acestui document). NU folosi niciuna din acele valori ca nr_factura - intoarce null pentru nr_factura la facturile Urbica.
6. Tipul serviciului (gaz natural, curent electric, apa, termoficare, salubritate, telefonie, internet, asociatie, altele)
7. ADRESA LOCULUI DE CONSUM - strada, numarul, blocul, scara, apartamentul (NU adresa sediului companiei)
8. Numele titularului contractului
9. NUMARUL APARTAMENTULUI - DOAR cifra. Surse in ordine de prioritate:
   a) Daca factura e de la URBICA: cauta campul "cod locatie" (ex: "cod locatie: is1c3zgu") si extrage codul exact in campul "cod_locatie_urbica"
   b) Din adresa de consum: "ap 83" → "83", "ap. 94" → "94"
   FOARTE IMPORTANT pentru diferentierea apartamentelor la aceeasi adresa.

Raspunde DOAR cu JSON valid, fara explicatii, fara markdown:
{
  "furnizor": "numele companiei",
  "suma_totala": 123.45,
  "suma_luna_curenta": "suma DOAR pentru luna curenta, fara restante/penalizari/fonduri (la Urbica: randul 'Luna curentă'), ca numar",
  "moneda": "RON",
  "data_scadenta": "YYYY-MM-DD sau null",
  "data_emitere": "YYYY-MM-DD sau null",
  "perioada": "descriere perioada",
  "nr_factura": "numarul facturii",
  "tip_serviciu": "categoria (ex. energie electrica / gaz natural; la E.ON DUO, cand factura are si energie si gaz: energie si gaz DUO)",
  "adresa_consum": "strada si numarul complet al locului de consum inclusiv nr apartament",
  "nr_apartament": "doar cifra apartamentului sau null",
  "cod_locatie_urbica": "codul locatie din factura Urbica (ex: is1c3zgu) sau null",
  "adresa_titular": "adresa titularului daca e diferita",
  "titular": "numele titularului",
  "detalii": "orice info relevant",
  "randuri_tabel": [ { "descriere": "textul exact al randului", "data": "data de pe rand, exact cum scrie", "valoare": 123.45 } ],
  "este_dovada_plata": "true DOAR daca imaginea arata ca suma a fost PLATITA (rand/chitanta 'Plată …', 'Achitat', 'Plătit', 'Plata efectuata', confirmare de plata); altfel false",
  "data_plata": "YYYY-MM-DD - data platii din imagine, doar daca este_dovada_plata, altfel null",
  "facturi_multiple": [
    { "perioada": "ex: Iunie 2026", "suma_totala": 123.45, "detalii": "calculul exact linie cu linie" }
  ]
}
Campul "randuri_tabel": la capturi cu un TABEL de randuri (portal asociatie, extras, istoric plati), copiaza TOATE randurile vizibile, inclusiv randurile 'Plată …' / 'Achitat'; altfel []. Campul "facturi_multiple" e relevant DOAR pentru Royal cu mai multe luni intr-un screenshot (vezi punctul 2) - pentru orice alta factura normala (o singura suma), lasa-l ca array gol [].`

    const filePart = isImage
      ? { type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64Data}` } }
      : { type: 'file', file: { filename: filename || 'factura.pdf', file_data: `data:${mediaType};base64,${base64Data}` } }

    const openaiRes = await fetch((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        max_tokens: 1024,
        response_format: { type: 'json_object' },
        messages: [{
          role: 'user',
          content: [filePart, { type: 'text', text: prompt }],
        }],
      }),
    })

    const openaiData = await openaiRes.json()

    if (openaiData.error) {
      console.error('OpenAI API error:', openaiData.error)
      return NextResponse.json({ error: openaiData.error.message }, { status: 500 })
    }

    const raw = openaiData?.choices?.[0]?.message?.content || '{}'
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    const cleaned = jsonMatch ? jsonMatch[0] : '{}'

    let parsed: any = {}
    try {
      parsed = JSON.parse(cleaned)
    } catch {
      console.error('JSON parse failed. Raw:', raw.slice(0, 300))
      parsed = { furnizor: 'Necunoscut', suma_totala: 0 }
    }

    // AI-ul uneori returneaza string-ul literal "null" (sau "n/a"/"undefined") in loc de null JSON
    // cand nu gaseste o valoare (ex: numarul facturii). Fara sanitizare, acel text ajunge folosit
    // ca identificator real (ex: "#null" afisat, sau detectie falsa de duplicat intre facturi diferite).
    for (const key of Object.keys(parsed)) {
      const v = parsed[key]
      if (typeof v === 'string' && ['null', 'n/a', 'undefined', ''].includes(v.trim().toLowerCase())) {
        parsed[key] = null
      }
    }

    // Pentru TOATE facturile ne intereseaza doar suma lunii curente (fara restante, penalizari,
    // fonduri). AI-ul o intoarce separat in suma_luna_curenta si ea suprascrie suma_totala, ca sa
    // nu depindem de un calcul facut de AI (ex. Urbica: Total general 3915.21 → Luna curentă 668.97).
    // Royal cu mai multe luni foloseste facturi_multiple, deci nu se atinge.
    const lunaCurenta = parseSuma(parsed.suma_luna_curenta)
    const multiLuni = Array.isArray(parsed.facturi_multiple) && parsed.facturi_multiple.length > 1
    if (!multiLuni && lunaCurenta !== null && lunaCurenta > 0) {
      parsed.suma_totala = lunaCurenta
    }

    // dovada de plata decisa de cod din randurile tabelului (modelul vede randul „Plată …”, dar nu bifeaza mereu singur)
    const dov = dovadaPlata(parsed.randuri_tabel, Number(parsed.suma_totala) || 0)
    if (dov) { parsed.este_dovada_plata = true; if (dov.data_plata) parsed.data_plata = dov.data_plata }
    else if (parsed.este_dovada_plata !== true) parsed.este_dovada_plata = false

    // Detectare categorie dupa furnizor + tip_serviciu + filename
    const textLower = ((parsed.furnizor || '') + ' ' + (parsed.tip_serviciu || '') + ' ' + (filename || '')).toLowerCase()
    let categorie = 'alta'
    let categorieLabel = 'Alta cheltuiala'
    // E.ON DUO = energie + gaz pe aceeasi factura (inainte se recunostea doar una din ele)
    // gazul se verifica inaintea energiei: furnizorul e „E.ON Energie România” si la gaz, deci „e.on energie” prindea si gazul
    // (furnizorul e mereu „E.ON Energie România”, deci energia + gazul se cauta doar in tipul serviciului / numele fisierului)
    const svc = ((parsed.tip_serviciu || '') + ' ' + (filename || '')).toLowerCase()
    const eVmd = /vmd/.test(textLower) && !/utilit|refactur|intretinere|întreținere|apa |gaz|energie|curent|asociat/.test(svc)
    const eDuo = /e\.?on/.test(textLower) && (/\bduo\b/.test(textLower) || (/energie electric|electricitate|electricity|curent electric|kwh/.test(svc) && FURNIZORI['E.ON Gaz'].some(k => svc.includes(k))))
    for (const [label, keywords] of eDuo ? [['E.ON DUO', ['']] as [string, string[]]] : eVmd ? [['Chirie', ['']] as [string, string[]]] : Object.entries(FURNIZORI).sort(([x]) => x === 'E.ON Gaz' ? -1 : 0)) {
      if (keywords.some(k => textLower.includes(k))) {
        categorieLabel = label
        categorie = label.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z_]/g, '')
        break
      }
    }

    const adrese = [parsed.adresa_consum, parsed.adresa_titular].filter(Boolean)

    return NextResponse.json({
      ...parsed,
      categorie,
      categorieLabel,
      filename,
      adrese_matching: adrese,
    })
  } catch (e: any) {
    console.error('facturi-extract error:', e)
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}

// Accepta numar sau text in format romanesc/englezesc ("1 553,66", "1.553,66", "668.97", "1,553.66")
function parseSuma(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) ? Math.round(v * 100) / 100 : null
  if (typeof v !== 'string') return null
  let t = v.replace(/[^\d.,-]/g, '')
  const lastComma = t.lastIndexOf(','), lastDot = t.lastIndexOf('.')
  if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.')
  else t = t.replace(/,/g, '')
  const n = parseFloat(t)
  return isFinite(n) ? Math.round(n * 100) / 100 : null
}

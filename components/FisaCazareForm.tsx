'use client'
import { useMemo, useRef, useState } from 'react'
import { fisaGoala, firmaGoala, valideazaFisa, eRomania, cuiCurat, type Fisa, type FirmaFisa, type Erori } from '@/lib/fisaCazare'

// Pasul 1 din linkul personal al rezervării: fișa de cazare (RO / EN), în stilul ghidului de check-in.
// După trimiterea fișei valide pagina se reîncarcă și serverul arată ghidul cu datele de acces (pasul 2).

type P = { token: string; demo: boolean; titlu: string; fundal: string; telefon: string; checkin: string; checkout: string; ore: [string, string]; prenume: string; nume: string
  // Update 371: datele din buletin le avem deja (rezervare făcută din aplicație cu buletinul) -> doar scopul + ce mai trebuie
  scurt?: { nume: string; cnp: string; pasaport: boolean; localitate: string; tara: string } }

const T = {
  ro: { pas1: 'Fișa de cazare', pas2: 'Datele de acces', h: 'Înainte de sosire', intro: 'Conform legii, fiecare oaspete completează la sosire fișa de cazare; datele se folosesc și pentru factură. Durează un minut — după ce o trimiteți, apar imediat datele de acces (adresa, codurile, Wi-Fi-ul).',
    scan: '📷 Completează din poza actului', scanSub: 'Buletin sau pașaport — câmpurile se completează singure, verificați-le.', scanning: 'Citesc actul…',
    s1: 'Date personale', s2: 'Domiciliul', s3: 'Cod numeric personal', nume: 'Nume', prenume: 'Prenume', dn: 'Data nașterii', ln: 'Locul nașterii', cet: 'Cetățenia',
    tara: 'Țara', loc: 'Localitatea', adr: 'Adresa (stradă, număr, bloc, apartament)', act: 'Tip act', ci: 'Carte de identitate', pas: 'Pașaport', alt: 'Alt act',
    serie: 'Seria', numar: 'Numărul', cnp: 'CNP', cnpSub: '13 cifre, de pe cartea de identitate.', nrAct: 'Nr. pașaport / act de identitate', actSub: 'Cetățenii străini nu au CNP — scrieți numărul pașaportului.',
    scop: 'Scopul călătoriei', turism: 'Turism', afaceri: 'Afaceri', altul: 'Altul',
    acord: 'Declar că datele sunt corecte. Am citit temeiul legal și informarea privind protecția datelor (GDPR) și accept regulile locației.',
    legalT: '⚖️ De ce vă cerem aceste date', legal: [
      ['Evidența turiștilor', 'Unitățile de cazare sunt obligate prin lege să înregistreze la sosire datele de identificare ale oaspeților (fișa de anunțare a sosirii și plecării). Pentru cetățenii străini, obligația vine și din art. 45 al Convenției de punere în aplicare a Acordului Schengen.'],
      ['Facturare', 'Toate rezervările se facturează, chiar dacă nu aveți nevoie de factură. Numele, domiciliul și CNP-ul sunt datele de identificare ale clientului de pe factură (Codul fiscal — Legea nr. 227/2015, art. 319); factura se păstrează conform Legii contabilității nr. 82/1991.'],
      ['Temeiul legal', 'Îndeplinirea unei obligații legale și executarea contractului de cazare — art. 6 alin. (1) lit. b) și c) din Regulamentul (UE) 2016/679 (GDPR). CNP-ul se prelucrează cu garanțiile prevăzute de art. 4 din Legea nr. 190/2018.'],
    ],
    gdprT: '🔒 Protecția datelor personale (GDPR)', gdpr: [
      ['Operator', 'AB Homes — ne puteți scrie oricând pe WhatsApp, la numărul de mai sus.'],
      ['Ce date', 'Nume, prenume, domiciliu, CNP (la străini: numărul pașaportului), scopul călătoriei și datele rezervării. Dacă folosiți poza actului, păstrăm și datele citite de pe act (tip, serie, număr, țară, data nașterii, adresa de pe act); poza în sine nu o păstrăm.'],
      ['Scop', 'Evidența turiștilor cazați, facturarea șederii și accesul în locație. Nu folosim datele pentru marketing și nu le vindem.'],
      ['Cine le primește', 'Autoritățile, doar la cerere și conform legii; programul de facturare și contabilitatea; furnizorii tehnici care ne asigură aplicația.'],
      ['Cât timp', 'Fișa — pe durata cerută de legislația privind evidența turiștilor; datele de pe factură — pe termenele legislației contabile și fiscale. Apoi se șterg.'],
      ['Drepturile dumneavoastră', 'Acces, rectificare, ștergere (în limita obligațiilor legale), restricționare, opoziție și portabilitate. Puteți depune plângere la Autoritatea Națională de Supraveghere a Prelucrării Datelor cu Caracter Personal (ANSPDCP, www.dataprotection.ro).'],
      ['Este obligatoriu?', 'Da — fără aceste date nu putem înregistra cazarea și nu putem emite factura, deci nu putem finaliza check-in-ul.'],
    ],
    trimite: 'Trimite fișa și vezi datele de acces →', trimit: 'Se trimite…', lipsa: 'Completați câmpurile marcate cu roșu.', ajutor: 'Aveți o problemă? Scrieți-ne pe WhatsApp',
    sosire: 'Sosire', plecare: 'Plecare', dupa: 'după', panala: 'până la', obl: 'obligatoriu', errCnp: 'CNP invalid — verificați cele 13 cifre', errAct: 'Număr invalid', errSerie: '2 litere', errNr: 'Număr invalid', errDn: 'Dată invalidă' },
  en: { pas1: 'Registration form', pas2: 'Access details', h: 'Before you arrive', intro: 'By Romanian law, every guest is registered on arrival; the details are also used for your invoice. It takes a minute — as soon as you submit the form, your access details (address, codes, Wi-Fi) appear.',
    scan: '📷 Fill in from a photo of your ID', scanSub: 'ID card or passport — the fields fill in by themselves, please check them.', scanning: 'Reading your document…',
    s1: 'Personal details', s2: 'Home address', s3: 'Identification', nume: 'Last name', prenume: 'First name', dn: 'Date of birth', ln: 'Place of birth', cet: 'Citizenship',
    tara: 'Country', loc: 'City / town', adr: 'Address (street, number, flat)', act: 'Document type', ci: 'ID card', pas: 'Passport', alt: 'Other',
    serie: 'Series', numar: 'Number', cnp: 'Romanian personal numeric code (CNP)', cnpSub: '13 digits, from the Romanian ID card.', nrAct: 'Passport / ID document number', actSub: 'Foreign guests do not have a CNP — enter your passport number.',
    scop: 'Purpose of travel', turism: 'Tourism', afaceri: 'Business', altul: 'Other',
    acord: 'I confirm the details are correct. I have read the legal basis and the data protection (GDPR) notice and accept the house rules.',
    legalT: '⚖️ Why we ask for this information', legal: [
      ['Guest register', 'Accommodation providers are required by Romanian law to record the identification details of guests on arrival (the arrival and departure registration form). For non-Romanian citizens this also follows from Article 45 of the Convention implementing the Schengen Agreement.'],
      ['Invoicing', 'Every booking is invoiced, even if you do not need an invoice. Your name, home address and personal number are the customer details on the invoice (Romanian Fiscal Code — Law 227/2015, art. 319); invoices are kept under the Accounting Law 82/1991.'],
      ['Legal basis', 'Compliance with a legal obligation and performance of the accommodation contract — Article 6(1)(b) and (c) of Regulation (EU) 2016/679 (GDPR). The Romanian personal number (CNP) is processed with the safeguards of art. 4 of Law 190/2018.'],
    ],
    gdprT: '🔒 Personal data protection (GDPR)', gdpr: [
      ['Controller', 'AB Homes — you can message us at any time on WhatsApp, at the number above.'],
      ['What data', 'First and last name, home address, CNP (for foreign guests: passport number), purpose of travel and booking details. If you use a photo of your document, we also keep the details read from it (type, series, number, country, date of birth, address on the document); we do not keep the photo itself.'],
      ['Purpose', 'Guest registration, invoicing of your stay and access to the property. We do not use your data for marketing and we never sell it.'],
      ['Who receives it', 'The authorities, only on request and as required by law; our invoicing software and accountant; the technical providers that run our app.'],
      ['How long', 'The registration form — for the period required by the guest-register rules; invoice data — for the periods set by accounting and tax law. After that it is deleted.'],
      ['Your rights', 'Access, rectification, erasure (within our legal obligations), restriction, objection and portability. You may complain to the Romanian data protection authority (ANSPDCP, www.dataprotection.ro).'],
      ['Is it required?', 'Yes — without these details we cannot register your stay or issue the invoice, so we cannot complete your check-in.'],
    ],
    trimite: 'Submit and see access details →', trimit: 'Sending…', lipsa: 'Please fill in the fields marked in red.', ajutor: 'Having trouble? Message us on WhatsApp',
    sosire: 'Check-in', plecare: 'Check-out', dupa: 'from', panala: 'until', obl: 'required', errCnp: 'Invalid CNP — please check the 13 digits', errAct: 'Invalid number', errSerie: '2 letters', errNr: 'Invalid number', errDn: 'Invalid date' },
}

const TARI: Record<string, [string, string, string, string]> = {   // cod -> [cetățenie RO, țară RO, citizenship EN, country EN]
  ROU: ['Română', 'România', 'Romanian', 'Romania'], MDA: ['Moldovenească', 'Republica Moldova', 'Moldovan', 'Moldova'], ITA: ['Italiană', 'Italia', 'Italian', 'Italy'],
  DEU: ['Germană', 'Germania', 'German', 'Germany'], FRA: ['Franceză', 'Franța', 'French', 'France'], GBR: ['Britanică', 'Regatul Unit', 'British', 'United Kingdom'],
  ESP: ['Spaniolă', 'Spania', 'Spanish', 'Spain'], ISR: ['Israeliană', 'Israel', 'Israeli', 'Israel'], TUR: ['Turcă', 'Turcia', 'Turkish', 'Turkey'], UKR: ['Ucraineană', 'Ucraina', 'Ukrainian', 'Ukraine'],
  USA: ['Americană', 'SUA', 'American', 'United States'], BGR: ['Bulgară', 'Bulgaria', 'Bulgarian', 'Bulgaria'], HUN: ['Maghiară', 'Ungaria', 'Hungarian', 'Hungary'], GRC: ['Greacă', 'Grecia', 'Greek', 'Greece'],
  AUT: ['Austriacă', 'Austria', 'Austrian', 'Austria'], NLD: ['Olandeză', 'Țările de Jos', 'Dutch', 'Netherlands'], POL: ['Poloneză', 'Polonia', 'Polish', 'Poland'], BEL: ['Belgiană', 'Belgia', 'Belgian', 'Belgium'],
}


async function micsoreaza(f: File): Promise<{ base64Data: string; mimeType: string }> {
  const url = URL.createObjectURL(f)
  try {
    const img = await new Promise<HTMLImageElement>((ok, nu) => { const i = new Image(); i.onload = () => ok(i); i.onerror = nu; i.src = url })
    const k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement('canvas')
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return { base64Data: c.toDataURL('image/jpeg', 0.88).split(',')[1], mimeType: 'image/jpeg' }
  } finally { URL.revokeObjectURL(url) }
}

// texte ale noii așezări (Update: „organizează mai bine și mai frumos”)
const X = {
  ro: { nopti: (n: number) => n === 1 ? '1 noapte' : `${n} nopți`, rapid: 'Cel mai rapid', manual: 'sau completați manual', fisa: 'Fișa de cazare',
    legalScurt: 'Datele sunt cerute de lege pentru evidența turiștilor și pentru factură — toate rezervările se facturează, chiar dacă nu aveți nevoie de factură.',
    chips: ['📋 Evidența turiștilor', '🧾 Facturare', '🔒 GDPR'], detalii: 'Detalii legale', ascunde: 'Ascunde detaliile',
    progres: (a: number, b: number) => a === b ? 'Gata de trimis' : `${a} din ${b} completate`, scopSub: 'Alegeți una', s1: 'Datele dumneavoastră', s3: 'Scopul călătoriei', acordT: 'Confirmare',
    fact: 'Factura', pf: 'Persoană fizică', pfSub: 'pe numele meu', pj: 'Persoană juridică', pjSub: 'pe firmă (CUI)', cui: 'CUI firmă', cuiSub: 'Cu sau fără RO — completăm restul de la ANAF.', cauta: 'Caută',
    cautand: 'Caut…', gasita: '✓ Firma găsită la ANAF — verificați datele.', denumire: 'Denumirea firmei', regCom: 'Nr. Reg. Comerțului', locF: 'Localitatea sediului', judF: 'Județul', adrF: 'Adresa sediului',
    errCui: 'CUI invalid', pjNota: 'Factura se emite pe firmă; datele dumneavoastră de mai sus rămân pentru fișa de cazare (obligatorie prin lege).',
    inactiva: 'Atenție: firma apare inactivă la ANAF.', radiata: 'Atenție: firma apare radiată la ANAF.',
    scH: 'Încă un pas scurt', scIntro: 'Datele din buletin le avem deja de la rezervare. Mai confirmați doar scopul călătoriei și ne spuneți dacă aveți nevoie de ceva — apoi apar datele de acces.',
    scDate: 'Datele dumneavoastră — le avem deja', scDateSub: 'Preluate din actul de identitate trimis la rezervare.', scGresit: 'Ceva nu e corect? Scrieți-ne pe WhatsApp',
    scNume: 'Nume', scCnp: 'CNP', scPas: 'Pașaport', scDom: 'Domiciliu', scNevoi: 'Mai aveți nevoie de ceva?', scNevoiSub: 'Opțional — ex. ora sosirii, pat suplimentar, pătuț, parcare, factură pe firmă.',
    scNevoiPh: 'Scrieți aici (opțional)', scAcord: 'Confirm că datele de mai sus sunt corecte. Am citit temeiul legal și informarea privind protecția datelor (GDPR) și accept regulile locației.',
    scTrimite: 'Confirmă și vezi datele de acces →' },
  en: { nopti: (n: number) => n === 1 ? '1 night' : `${n} nights`, rapid: 'Fastest', manual: 'or fill in manually', fisa: 'Registration form',
    legalScurt: 'These details are required by law for the guest register and for your invoice — every booking is invoiced, even if you do not need one.',
    chips: ['📋 Guest register', '🧾 Invoicing', '🔒 GDPR'], detalii: 'Legal details', ascunde: 'Hide details',
    progres: (a: number, b: number) => a === b ? 'Ready to submit' : `${a} of ${b} completed`, scopSub: 'Choose one', s1: 'Your details', s3: 'Purpose of travel', acordT: 'Confirmation',
    fact: 'Invoice', pf: 'Individual', pfSub: 'in my name', pj: 'Company', pjSub: 'Romanian company (CUI)', cui: 'Company tax ID (CUI)', cuiSub: 'With or without RO — we fill in the rest from ANAF.', cauta: 'Search',
    cautand: 'Searching…', gasita: '✓ Company found at ANAF — please check the details.', denumire: 'Company name', regCom: 'Trade register no.', locF: 'City (registered office)', judF: 'County', adrF: 'Registered office address',
    errCui: 'Invalid tax ID', pjNota: 'The invoice is issued to the company; your details above are still needed for the registration form (required by law).',
    inactiva: 'Note: the company is listed as inactive at ANAF.', radiata: 'Note: the company is listed as deregistered at ANAF.',
    scH: 'One quick step', scIntro: 'We already have your ID details from the booking. Just confirm the purpose of your trip and tell us if you need anything — then your access details appear.',
    scDate: 'Your details — we already have them', scDateSub: 'Taken from the ID document sent with your booking.', scGresit: 'Something not right? Message us on WhatsApp',
    scNume: 'Name', scCnp: 'Personal no. (CNP)', scPas: 'Passport', scDom: 'Home', scNevoi: 'Do you need anything else?', scNevoiSub: 'Optional — e.g. arrival time, extra bed, baby cot, parking, company invoice.',
    scNevoiPh: 'Write here (optional)', scAcord: 'I confirm the details above are correct. I have read the legal basis and the data protection (GDPR) notice and accept the house rules.',
    scTrimite: 'Confirm and see access details →' },
}

const CSS = `
.fc{--ink:#E4E2DC;--dim:#aeaba1;--faint:#7f7b71;--acc:#ff6600;--accd:#e65c00;--accs:rgba(255,102,0,.14);--red:#ff5a4e;--green:#1ebe57;--panel:rgba(22,17,13,.66);--panel2:rgba(30,24,18,.9);--field:rgba(10,8,6,.6);--line:rgba(228,226,220,.12);--line2:rgba(228,226,220,.24);
  --disp:"Anton",Impact,"Arial Narrow",sans-serif;--body:"Quicksand","Nunito","Segoe UI",system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;
  position:fixed;inset:0;overflow-y:auto;-webkit-overflow-scrolling:touch;color:var(--ink);font-family:var(--body);font-size:16px;line-height:1.55;background:#120d0a;color-scheme:dark;-webkit-font-smoothing:antialiased}
.fc *{box-sizing:border-box}
.fc-bg{position:fixed;inset:-24px;z-index:0;background:#120d0a center/cover no-repeat;filter:blur(22px) brightness(.42);transform:scale(1.1)}
.fc-veil{position:fixed;inset:0;z-index:0;background:linear-gradient(180deg,rgba(10,8,6,.45),rgba(10,8,6,.9) 38%,rgba(10,8,6,.96))}
.fc-wrap{position:relative;z-index:1;max-width:600px;margin:0 auto;padding:22px 16px 0;display:flex;flex-direction:column;gap:18px}
.fc-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.fc-brand{font-weight:700;font-size:13px;letter-spacing:.22em;text-transform:uppercase;color:var(--dim)}.fc-brand b{color:var(--acc)}
.fc-lang{display:inline-flex;padding:3px;border-radius:50px;border:1px solid var(--line);background:var(--panel)}
.fc-lang button{border:0;background:transparent;color:var(--dim);font:700 12px/1 var(--body);letter-spacing:.08em;padding:7px 12px;border-radius:50px;cursor:pointer}
.fc-lang button[aria-pressed="true"]{background:var(--acc);color:#fff}
.fc-demo{padding:8px 12px;border-radius:12px;background:#3b2f00;color:#ffe08a;font-size:12.5px;font-weight:700}
.fc-hero{text-align:center;padding-top:6px}
.fc-eye{margin:0 0 6px;font-weight:700;font-size:12.5px;letter-spacing:.22em;text-transform:uppercase;color:var(--acc)}
.fc h1{margin:0;padding-top:.14em;font-family:var(--disp);font-weight:400;font-size:clamp(40px,11vw,62px);line-height:1;letter-spacing:.01em;text-wrap:balance;text-shadow:0 6px 30px rgba(0,0,0,.45)}
.fc-intro{margin:10px auto 0;max-width:30em;color:var(--dim);font-size:15px;text-wrap:pretty}
/* biletul sederii */
.fc-ticket{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;border:1px solid var(--line2);background:var(--panel2);border-radius:22px;overflow:hidden;backdrop-filter:blur(8px)}
.fc-ticket>div{padding:14px 16px;min-width:0}
.fc-ticket .k{display:block;font-size:11.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--faint)}
.fc-ticket .d{display:block;white-space:nowrap;font-family:var(--disp);font-size:clamp(24px,7vw,30px);line-height:1.15;letter-spacing:.02em;margin-top:3px}
.fc-ticket .h{display:block;font-size:13px;font-weight:700;color:var(--dim)}
.fc-ticket .r{text-align:right}
.fc-ticket .mid{display:flex;flex-direction:column;align-items:center;gap:4px;padding:0 6px;color:var(--acc);font-weight:700;font-size:12.5px;white-space:nowrap}
.fc-ticket .mid i{display:block;width:44px;height:0;border-top:1.5px dashed rgba(255,102,0,.6)}
.fc-steps{display:flex;align-items:center;gap:10px;font-size:13px;font-weight:700}
.fc-steps span{display:inline-flex;align-items:center;gap:8px;color:var(--faint);white-space:nowrap}
.fc-steps i{font-style:normal;display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;border:1.5px solid var(--line2);font-size:12px}
.fc-steps .on{color:var(--ink)}.fc-steps .on i{background:var(--acc);border-color:var(--acc);color:#fff}
.fc-steps hr{flex:1;min-width:16px;border:0;border-top:1.5px dashed var(--line2);margin:0}
/* temeiul legal pe scurt */
.fc-legal{border:1px solid var(--line);border-left:3px solid var(--acc);background:var(--panel);border-radius:16px;padding:13px 15px}
.fc-legal p{margin:0;font-size:13.5px;line-height:1.5;color:var(--ink);font-weight:600;text-wrap:pretty}
.fc-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.fc-chips span{padding:4px 10px;border-radius:50px;background:rgba(228,226,220,.07);border:1px solid var(--line);font-size:12px;font-weight:700;color:var(--dim)}
.fc-more{margin-top:10px;border:0;background:none;padding:0;color:var(--acc);font:700 13px/1.3 var(--body);cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.fc-legal dl{margin:12px 0 0;display:flex;flex-direction:column;gap:10px;padding-top:12px;border-top:1px solid var(--line)}
.fc-legal dt{font-weight:700;font-size:13px}
.fc-legal dd{margin:2px 0 0;font-size:12.8px;line-height:1.5;color:var(--dim);text-wrap:pretty}
/* poza actului */
.fc-scan{width:100%;display:grid;grid-template-columns:auto 1fr;align-items:center;gap:14px;text-align:left;padding:15px 16px;border-radius:20px;border:1.5px solid rgba(255,102,0,.55);background:linear-gradient(135deg,rgba(255,102,0,.2),rgba(255,102,0,.07));color:var(--ink);cursor:pointer;font-family:var(--body)}
.fc-scan:disabled{opacity:.65;cursor:wait}
.fc-scan .ic{display:grid;place-items:center;width:48px;height:48px;border-radius:14px;background:var(--acc);font-size:23px;box-shadow:0 8px 20px rgba(255,102,0,.35)}
.fc-scan .tg{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--acc)}
.fc-scan b{display:block;font-size:16px;line-height:1.25}
.fc-scan small{display:block;margin-top:2px;font-size:12.5px;font-weight:600;color:var(--dim);line-height:1.35}
.fc-or{display:flex;align-items:center;gap:12px;color:var(--faint);font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase}
.fc-or::before,.fc-or::after{content:'';flex:1;border-top:1px solid var(--line2)}
/* fisa */
.fc-card{border:1px solid var(--line2);background:var(--panel2);border-radius:24px;padding:6px 18px;backdrop-filter:blur(8px)}
.fc-sec{padding:18px 0;border-bottom:1px solid var(--line)}
.fc-sec:last-child{border-bottom:0}
.fc-sec h2{display:flex;align-items:center;gap:10px;margin:0 0 14px;font-size:15px;font-weight:700;letter-spacing:.01em}
.fc-sec h2 i{font-style:normal;display:inline-grid;place-items:center;width:26px;height:26px;border-radius:8px;background:var(--accs);color:var(--acc);font-size:13px;font-weight:700;flex-shrink:0}
.fc-sec h2 .okc{background:rgba(30,190,87,.16);color:var(--green)}
.fc-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.fc-grid .w{grid-column:1/-1}
@media (max-width:420px){.fc-grid{grid-template-columns:1fr}}
.fc label{display:flex;flex-direction:column;gap:6px;min-width:0}
.fc label>b{font-size:12.5px;font-weight:700;color:var(--dim);letter-spacing:.02em}
.fc input{width:100%;min-width:0;padding:13px 14px;border-radius:14px;border:1.5px solid var(--line2);background:var(--field);color:var(--ink);font:600 16px/1.2 var(--body);outline:none;-webkit-appearance:none;appearance:none;transition:border-color .15s,background .15s}
.fc input:focus{border-color:var(--acc);background:rgba(255,102,0,.06)}
.fc input.mono{font-family:var(--mono);letter-spacing:.08em}
.fc .err input{border-color:var(--red);background:rgba(255,90,78,.08)}
.fc .msg{font-size:12px;color:var(--red);font-weight:700}
.fc .sub{font-size:12px;color:var(--faint);font-weight:600}
.fc-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.fc-seg button{padding:13px 6px;border-radius:14px;border:1.5px solid var(--line2);background:var(--field);color:var(--dim);font:700 14px/1.2 var(--body);cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:4px}
.fc-seg button span{font-size:20px;line-height:1}
.fc-seg button[aria-pressed="true"]{border-color:var(--acc);background:var(--accs);color:var(--ink)}
.fc-seg.two{grid-template-columns:1fr 1fr}
.fc-seg button small{font-size:11.5px;font-weight:600;color:var(--faint)}
.fc-pj{display:flex;flex-direction:column;gap:12px;margin-top:14px}
.fc-cui{display:flex;gap:8px}
.fc-cui input{flex:1}
.fc-cui button{flex-shrink:0;padding:0 18px;border-radius:14px;border:1.5px solid var(--acc);background:var(--accs);color:var(--ink);font:700 14.5px/1 var(--body);cursor:pointer}
.fc-cui button:disabled{opacity:.6;cursor:wait}
.fc-note{font-size:12.5px;font-weight:600;color:var(--dim);line-height:1.45}
.fc-note.ok{color:var(--green)}.fc-note.warn{color:#ffcf6b}.fc-note.bad{color:var(--red)}
.fc-acord{display:flex!important;flex-direction:row!important;gap:12px!important;align-items:flex-start;cursor:pointer;font-weight:600;font-size:14.5px;line-height:1.45;color:var(--ink)}
.fc-acord input{width:22px;height:22px;flex-shrink:0;margin-top:1px;accent-color:var(--acc);-webkit-appearance:auto;appearance:auto;padding:0}
.fc-acord.err span{color:var(--red)}
.fc textarea{width:100%;min-height:92px;padding:13px 14px;border-radius:14px;border:1.5px solid var(--line2);background:var(--field);color:var(--ink);font:600 15px/1.45 var(--body);outline:none;resize:vertical}
.fc textarea:focus{border-color:var(--acc);background:rgba(255,102,0,.06)}
.fc-have{display:grid;grid-template-columns:max-content 1fr;gap:7px 14px;font-size:14.5px}
.fc-have dt{color:var(--faint);font-weight:700;font-size:12.5px;letter-spacing:.04em;align-self:center}
.fc-have dd{margin:0;font-weight:700;overflow-wrap:anywhere}
.fc-have .mono{font-family:var(--mono);letter-spacing:.06em}
.fc-help{display:block;text-align:center;color:var(--dim);font-weight:700;font-size:14px;text-decoration:none}
.fc-help u{text-underline-offset:3px}
.fc-help span{white-space:nowrap}
/* bara de jos: progres + trimitere */
.fc-bar{position:sticky;bottom:0;z-index:5;margin:6px -16px 0;padding:12px 16px calc(12px + env(safe-area-inset-bottom,0px));background:rgba(16,12,9,.97);border-top:1px solid var(--line);box-shadow:0 -14px 30px rgba(0,0,0,.45);display:flex;flex-direction:column;gap:9px}
@media (min-width:640px){.fc-bar{margin:6px 0 0;border:1px solid var(--line);border-radius:22px 22px 0 0}}
.fc-prog{display:flex;align-items:center;gap:10px;font-size:12.5px;font-weight:700;color:var(--dim)}
.fc-prog .tr{flex:1;height:5px;border-radius:5px;background:rgba(228,226,220,.12);overflow:hidden}
.fc-prog .tr i{display:block;height:100%;border-radius:5px;background:var(--acc);transition:width .25s}
.fc-prog.gata{color:var(--green)}.fc-prog.gata .tr i{background:var(--green)}
.fc-go{width:100%;padding:16px;border:0;border-radius:50px;background:var(--acc);color:#fff;font:700 16.5px/1.2 var(--body);cursor:pointer;box-shadow:0 10px 26px rgba(255,102,0,.32)}
.fc-go:hover{background:var(--accd)}.fc-go:disabled{opacity:.6;cursor:wait}
.fc-alert{padding:10px 14px;border-radius:14px;background:rgba(255,90,78,.14);border:1px solid rgba(255,90,78,.45);color:#ffd2cd;font-weight:700;font-size:13.5px}
.fc-ok{background:rgba(30,190,87,.14);border-color:rgba(30,190,87,.45);color:#c9f5d8}
/* GDPR */
.fc-foot{margin:10px 0 0;padding:22px 0 calc(30px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--line)}
.fc-foot h2{margin:0 0 6px;font-size:12.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--dim);font-weight:700}
.fc-foot details{border-bottom:1px solid var(--line)}
.fc-foot summary{list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 0;cursor:pointer;font-size:13.5px;font-weight:700;color:var(--ink)}
.fc-foot summary::-webkit-details-marker{display:none}
.fc-foot summary::after{content:'+';color:var(--acc);font-size:18px;line-height:1}
.fc-foot details[open] summary::after{content:'–'}
.fc-foot p{margin:0 0 12px;font-size:12.8px;line-height:1.55;color:var(--dim);text-wrap:pretty}
.fc button:focus-visible,.fc summary:focus-visible,.fc a:focus-visible{outline:2px solid var(--acc);outline-offset:3px}
`

const nopti = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 864e5))

export default function FisaCazareForm(p: P) {
  const [l, setL] = useState<'ro' | 'en'>('ro')
  const t = T[l], x = X[l]
  const [f, setF] = useState<Fisa>({ ...fisaGoala(), nume: p.nume, prenume: p.prenume })
  const [incercat, setIncercat] = useState(false)
  const [legalDeschis, setLegalDeschis] = useState(false)
  const [stare, setStare] = useState<'' | 'scan' | 'trimit'>('')
  const [mesaj, setMesaj] = useState<{ ok: boolean; t: string } | null>(null)
  const fis = useRef<HTMLInputElement>(null)
  const [anaf, setAnaf] = useState<{ t: string; c: 'ok' | 'warn' | 'bad' } | null>(null)
  const [caut, setCaut] = useState(false)
  const firma = f.firma || firmaGoala()
  const setFirma = (k: keyof FirmaFisa, v: any) => setF(o => ({ ...o, firma: { ...(o.firma || firmaGoala()), [k]: v } }))
  const err: Erori = useMemo(() => incercat ? valideazaFisa(f) : {}, [f, incercat])
  const roman = eRomania(f.tara_domiciliu)
  const set = <K extends keyof Fisa>(k: K, v: Fisa[K]) => setF(o => ({ ...o, [k]: v }))
  // progresul: câmpurile obligatorii completate corect + acordul
  const toate = valideazaFisa(f), CHEI: (keyof Erori)[] = ['nume', 'prenume', 'cnp', 'tara_domiciliu', 'localitate', 'adresa', ...(f.pj ? ['cui', 'denumire_firma', 'localitate_firma'] as const : []), 'acord']
  const gata = CHEI.filter(k => !toate[k]).length
  const okSec = (ks: readonly (keyof Erori)[]) => ks.every(k => !toate[k])

  // factură pe firmă: CUI -> datele firmei de la ANAF (prin linkul rezervării)
  async function cautaFirma() {
    const cui = cuiCurat(firma.cui)
    if (!/^\d{2,10}$/.test(cui)) { setAnaf({ t: x.errCui, c: 'bad' }); return }
    setCaut(true); setAnaf(null)
    try {
      const r = await fetch(`/api/fisa/${p.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cui }) }).then(y => y.json())
      if (!r.ok) { setAnaf({ t: r.eroare || 'Eroare', c: 'bad' }); return }
      const o = r.firma || {}
      setF(v => ({ ...v, firma: { cui: o.cui || cui, denumire: o.firma || '', regCom: o.regCom || '', platitorTva: !!o.platitorTva, judet: o.judet || '', localitate: o.localitate || '', adresa: o.adresa || '' } }))
      setAnaf(o.radiata ? { t: x.radiata, c: 'warn' } : o.inactiva ? { t: x.inactiva, c: 'warn' } : { t: x.gasita, c: 'ok' })
    } catch { setAnaf({ t: l === 'ro' ? 'Fără conexiune — completați manual.' : 'No connection — please fill in manually.', c: 'bad' }) }
    finally { setCaut(false) }
  }

  async function scaneaza(file: File) {
    setStare('scan'); setMesaj(null)
    try {
      const scan = await micsoreaza(file)
      const r = await fetch(`/api/fisa/${p.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scan }) }).then(x => x.json())
      if (!r.ok) { setMesaj({ ok: false, t: r.eroare || 'Eroare' }); return }
      const a = r.act || {}, tara = TARI[String(a.tara || '').toUpperCase()]
      const parti = String(a.nume || '').trim().split(/\s+/).filter(Boolean)
      setF(o => {
        const n: Fisa = { ...o }
        if (parti.length > 1) { n.nume = parti[parti.length - 1]; n.prenume = parti.slice(0, -1).join(' ') }
        const buletin = a.tip_act !== 'pasaport'
        // buletin -> domiciliul e în țara actului; pașaport străin -> țara pașaportului ca propunere (se poate schimba)
        if (tara && (buletin || (String(a.tara).toUpperCase() !== 'ROU' && !o.tara_domiciliu))) n.tara_domiciliu = l === 'ro' ? tara[1] : tara[3]
        if (a.cnp && a.cnp_verificat) n.cnp = a.cnp
        else if (!buletin && a.numar && String(a.tara || '').toUpperCase() !== 'ROU') n.cnp = String(a.numar).toUpperCase()
        // tot ce s-a citit de pe act se păstrează în fișă (cerut direct), chiar dacă formularul nu le cere
        n.din_act = { tip_act: buletin ? 'buletin' : 'pasaport', serie: a.serie || '', numar: a.numar || '', tara: a.tara || '', cnp: a.cnp_verificat ? a.cnp : '', data_nasterii: '',
          judet: a.judet || '', localitate: a.localitate || '', strada: a.strada || '', nume: a.nume || '', citit_la: new Date().toISOString() }
        if (a.localitate) n.localitate = [a.localitate, a.judet && a.judet !== a.localitate ? `jud. ${a.judet}` : ''].filter(Boolean).join(', ')
        if (a.strada) n.adresa = a.strada
        return n
      })
      setMesaj({ ok: true, t: l === 'ro' ? '✓ Am completat din act — verificați datele și completați ce lipsește.' : '✓ Filled in from your document — please check and complete the rest.' })
    } catch { setMesaj({ ok: false, t: l === 'ro' ? 'Nu am putut citi poza — completați manual.' : 'Could not read the photo — please fill in manually.' }) }
    finally { setStare(''); if (fis.current) fis.current.value = '' }
  }

  async function trimiteScurt() {
    setIncercat(true); setMesaj(null)
    if (!f.acord) { setMesaj({ ok: false, t: t.lipsa }); return }
    setStare('trimit')
    try {
      const r = await fetch(`/api/fisa/${p.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scurt: { scop: f.scop, nevoi: f.nevoi || '', acord: f.acord } }) }).then(y => y.json())
      if (r.ok) { try { sessionStorage.setItem('fisa_trimisa_' + p.token, '1') } catch { /* */ } window.location.replace(window.location.pathname); return }
      setMesaj({ ok: false, t: r.eroare || 'Eroare' })
    } catch { setMesaj({ ok: false, t: l === 'ro' ? 'Fără conexiune — reîncercați.' : 'No connection — please try again.' }) }
    setStare('')
  }

  async function trimite() {
    setIncercat(true); setMesaj(null)
    const e = valideazaFisa(f)
    if (Object.keys(e).length) {
      setMesaj({ ok: false, t: t.lipsa })
      setTimeout(() => document.querySelector('.fc .err')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30)
      return
    }
    setStare('trimit')
    try {
      const r = await fetch(`/api/fisa/${p.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fisa: f }) }).then(x => x.json())
      if (r.ok) { try { sessionStorage.setItem('fisa_trimisa_' + p.token, '1') } catch { /* */ } window.location.replace(window.location.pathname); return }
      setMesaj({ ok: false, t: r.eroare || 'Eroare' })
    } catch { setMesaj({ ok: false, t: l === 'ro' ? 'Fără conexiune — reîncercați.' : 'No connection — please try again.' }) }
    setStare('')
  }

  const Camp = ({ k, label, w, children, msg, sub }: { k: keyof Erori; label: string; w?: boolean; children: React.ReactNode; msg?: string; sub?: string }) => (
    <label className={(w ? 'w ' : '') + (err[k] ? 'err' : '')}><b>{label}</b>{children}{err[k] && <span className="msg">{msg || t.obl}</span>}{sub && !err[k] && <span className="sub">{sub}</span>}</label>
  )
  const inp = (k: keyof Fisa, extra: Record<string, any> = {}) => (
    <input value={String(f[k] ?? '')} onChange={e => set(k, e.target.value as any)} {...extra} />
  )
  const nrSec = (n: number, ok: boolean) => <i className={ok ? 'okc' : ''}>{ok ? '✓' : n}</i>
  const wa = 'https://wa.me/' + p.telefon.replace(/\D/g, '')
  const zi = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + 'T12:00:00Z').toLocaleDateString(l === 'ro' ? 'ro-RO' : 'en-GB', { ...o, timeZone: 'UTC' }).replace(/\.$/, '')

  return (
    <div className="fc" lang={l}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Quicksand:wght@500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap" />
      <div className="fc-bg" style={p.fundal ? { backgroundImage: `url("${p.fundal}")` } : undefined} />
      <div className="fc-veil" />
      <div className="fc-wrap">
        <div className="fc-top">
          <span className="fc-brand"><b>AB</b> Homes</span>
          <div className="fc-lang" role="group" aria-label="Limba / Language">
            <button type="button" aria-pressed={l === 'ro'} onClick={() => setL('ro')}>RO</button>
            <button type="button" aria-pressed={l === 'en'} onClick={() => setL('en')}>EN</button>
          </div>
        </div>
        {p.demo && <div className="fc-demo">PROBĂ LOCALĂ — fișa se ține doar în memoria serverului, nu se scrie în bază. Adaugă ?reset=1 la link ca s-o iei de la capăt.</div>}

        <header className="fc-hero">
          <p className="fc-eye">{p.titlu}</p>
          <h1>{p.scurt ? x.scH : t.h}</h1>
          <p className="fc-intro">{p.scurt ? x.scIntro : t.intro}</p>
        </header>

        <div className="fc-ticket">
          <div><span className="k">{t.sosire} · {zi(p.checkin, { weekday: 'short' })}</span><span className="d">{zi(p.checkin, { day: 'numeric', month: 'short' })}</span><span className="h">{t.dupa} {p.ore[0]}</span></div>
          <div className="mid"><i />{x.nopti(nopti(p.checkin, p.checkout))}<i /></div>
          <div className="r"><span className="k">{t.plecare} · {zi(p.checkout, { weekday: 'short' })}</span><span className="d">{zi(p.checkout, { day: 'numeric', month: 'short' })}</span><span className="h">{t.panala} {p.ore[1]}</span></div>
        </div>

        <div className="fc-steps"><span className="on"><i>1</i>{t.pas1}</span><hr /><span><i>2</i>{t.pas2}</span></div>

        {p.scurt ? <>
          <section className="fc-card" aria-label={x.scDate} data-fisa-scurta>
            <div className="fc-sec">
              <h2><i className="okc">✓</i>{x.scDate}</h2>
              <dl className="fc-have" data-fisa-scurta-date>
                <dt>{x.scNume}</dt><dd>{p.scurt.nume}</dd>
                <dt>{p.scurt.pasaport ? x.scPas : x.scCnp}</dt><dd className="mono">{p.scurt.cnp}</dd>
                {(p.scurt.localitate || p.scurt.tara) && <><dt>{x.scDom}</dt><dd>{[p.scurt.localitate, p.scurt.tara].filter(Boolean).join(', ')}</dd></>}
              </dl>
              <div className="sub" style={{ marginTop: 10 }}>{x.scDateSub} <a href={wa} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--acc)' }}>{x.scGresit}</a></div>
            </div>
            <div className="fc-sec">
              <h2><i>1</i>{x.s3}</h2>
              <div className="fc-seg" role="group" aria-label={t.scop} data-fisa-scurta-scop>
                {(['turism', 'afaceri', 'altul'] as const).map(y => <button key={y} type="button" aria-pressed={f.scop === y} onClick={() => set('scop', y)}><span aria-hidden>{y === 'turism' ? '🏖️' : y === 'afaceri' ? '💼' : '✳️'}</span>{t[y]}</button>)}
              </div>
            </div>
            <div className="fc-sec">
              <h2><i>2</i>{x.scNevoi}</h2>
              <label><textarea data-fisa-nevoi value={f.nevoi || ''} maxLength={600} placeholder={x.scNevoiPh} onChange={e => set('nevoi', e.target.value)} /><span className="sub">{x.scNevoiSub}</span></label>
            </div>
            <div className="fc-sec">
              <h2>{nrSec(3, f.acord)}{x.acordT}</h2>
              <label className={'fc-acord' + (incercat && !f.acord ? ' err' : '')}>
                <input type="checkbox" data-fisa-acord checked={f.acord} onChange={e => set('acord', e.target.checked)} />
                <span>{x.scAcord}</span>
              </label>
            </div>
          </section>
          <section className="fc-legal" aria-label={t.legalT}>
            <p>{x.legalScurt}</p>
            {legalDeschis && <dl>{t.legal.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>}
            <button type="button" className="fc-more" aria-expanded={legalDeschis} onClick={() => setLegalDeschis(v => !v)}>{legalDeschis ? x.ascunde : `⚖️ ${x.detalii}`}</button>
          </section>
        </> : <>
        <section className="fc-legal" aria-label={t.legalT}>
          <p>{x.legalScurt}</p>
          <div className="fc-chips">{x.chips.map(c => <span key={c}>{c}</span>)}</div>
          {legalDeschis && <dl>{t.legal.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>}
          <button type="button" className="fc-more" aria-expanded={legalDeschis} onClick={() => setLegalDeschis(v => !v)}>{legalDeschis ? x.ascunde : `⚖️ ${x.detalii}`}</button>
        </section>

        <input ref={fis} type="file" accept="image/*" capture="environment" hidden onChange={e => { const y = e.target.files?.[0]; if (y) scaneaza(y) }} />
        <button type="button" className="fc-scan" disabled={!!stare} onClick={() => fis.current?.click()}>
          <span className="ic" aria-hidden>📷</span>
          <span><span className="tg">{x.rapid}</span><b>{stare === 'scan' ? t.scanning : t.scan.replace(/^📷\s*/, '')}</b><small>{t.scanSub}</small></span>
        </button>
        <div className="fc-or">{x.manual}</div>

        <section className="fc-card" aria-label={x.fisa}>
          <div className="fc-sec">
            <h2>{nrSec(1, okSec(['nume', 'prenume', 'cnp']))}{x.s1}</h2>
            <div className="fc-grid">
              {Camp({ k: 'nume', label: t.nume, children: inp('nume', { autoComplete: 'family-name' }) })}
              {Camp({ k: 'prenume', label: t.prenume, children: inp('prenume', { autoComplete: 'given-name' }) })}
              {Camp({ k: 'cnp', label: roman ? t.cnp : t.nrAct, w: true, msg: f.cnp ? (roman ? t.errCnp : t.errAct) : undefined, sub: roman ? t.cnpSub : t.actSub,
                children: inp('cnp', roman ? { inputMode: 'numeric', maxLength: 13, autoComplete: 'off', className: 'mono' } : { maxLength: 14, autoCapitalize: 'characters', autoComplete: 'off', className: 'mono' }) })}
            </div>
          </div>
          <div className="fc-sec">
            <h2>{nrSec(2, okSec(['tara_domiciliu', 'localitate', 'adresa']))}{t.s2}</h2>
            <div className="fc-grid">
              {Camp({ k: 'tara_domiciliu', label: t.tara, children: inp('tara_domiciliu', { list: 'fc-tara', autoComplete: 'country-name' }) })}
              {Camp({ k: 'localitate', label: t.loc, children: inp('localitate', { autoComplete: 'address-level2' }) })}
              {Camp({ k: 'adresa', label: t.adr, w: true, children: inp('adresa', { autoComplete: 'street-address' }) })}
            </div>
          </div>
          <div className="fc-sec" data-fisa-factura>
            <h2>{nrSec(3, !f.pj || okSec(['cui', 'denumire_firma', 'localitate_firma']))}{x.fact}</h2>
            <div className="fc-seg two" role="group" aria-label={x.fact}>
              <button type="button" data-fisa-pf aria-pressed={!f.pj} onClick={() => setF(o => ({ ...o, pj: false }))}><span aria-hidden>👤</span>{x.pf}<small>{x.pfSub}</small></button>
              <button type="button" data-fisa-pj aria-pressed={!!f.pj} onClick={() => setF(o => ({ ...o, pj: true, firma: o.firma || firmaGoala() }))}><span aria-hidden>🏢</span>{x.pj}<small>{x.pjSub}</small></button>
            </div>
            {f.pj && (
              <div className="fc-pj">
                {Camp({ k: 'cui', label: x.cui, msg: x.errCui, sub: x.cuiSub, children: (
                  <span className="fc-cui">
                    <input data-fisa-cui value={firma.cui} inputMode="text" autoCapitalize="characters" autoComplete="off" className="mono" maxLength={14} placeholder="RO12345678"
                      onChange={e => { setFirma('cui', e.target.value); setAnaf(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void cautaFirma() } }} />
                    <button type="button" data-fisa-cui-cauta disabled={caut} onClick={() => void cautaFirma()}>{caut ? x.cautand : x.cauta}</button>
                  </span>) })}
                {anaf && <div className={'fc-note ' + anaf.c} data-fisa-anaf role="status">{anaf.t}</div>}
                <div className="fc-grid">
                  {Camp({ k: 'denumire_firma', label: x.denumire, w: true, children: <input data-fisa-firma value={firma.denumire} onChange={e => setFirma('denumire', e.target.value)} autoComplete="organization" /> })}
                  {Camp({ k: 'localitate_firma', label: x.locF, children: <input value={firma.localitate} onChange={e => setFirma('localitate', e.target.value)} /> })}
                  <label><b>{x.judF}</b><input value={firma.judet} onChange={e => setFirma('judet', e.target.value)} /></label>
                  <label className="w"><b>{x.adrF}</b><input value={firma.adresa} onChange={e => setFirma('adresa', e.target.value)} /></label>
                  <label className="w"><b>{x.regCom}</b><input value={firma.regCom} onChange={e => setFirma('regCom', e.target.value)} className="mono" autoComplete="off" /></label>
                </div>
                <div className="fc-note">{x.pjNota}</div>
              </div>
            )}
          </div>
          <div className="fc-sec">
            <h2>{nrSec(4, true)}{x.s3}</h2>
            <div className="fc-seg" role="group" aria-label={t.scop}>
              {(['turism', 'afaceri', 'altul'] as const).map(y => <button key={y} type="button" aria-pressed={f.scop === y} onClick={() => set('scop', y)}><span aria-hidden>{y === 'turism' ? '🏖️' : y === 'afaceri' ? '💼' : '✳️'}</span>{t[y]}</button>)}
            </div>
          </div>
          <div className="fc-sec">
            <h2>{nrSec(5, f.acord)}{x.acordT}</h2>
            <label className={'fc-acord' + (err.acord ? ' err' : '')}>
              <input type="checkbox" checked={f.acord} onChange={e => set('acord', e.target.checked)} />
              <span>{t.acord}</span>
            </label>
          </div>
        </section>

        </>}

        <a className="fc-help" href={wa} target="_blank" rel="noopener noreferrer">💬 <u>{t.ajutor}</u> · <span>{p.telefon}</span></a>

        <div className="fc-bar">
          {p.scurt ? <>
            {mesaj && !(mesaj.t === t.lipsa && f.acord) && <div className={'fc-alert' + (mesaj.ok ? ' fc-ok' : '')} role="status">{mesaj.t}</div>}
            <button type="button" className="fc-go" data-fisa-scurta-trimite disabled={!!stare} onClick={trimiteScurt}>{stare === 'trimit' ? t.trimit : x.scTrimite}</button>
          </> : <>
          {mesaj && !(mesaj.t === t.lipsa && gata === CHEI.length) && <div className={'fc-alert' + (mesaj.ok ? ' fc-ok' : '')} role="status">{mesaj.t}</div>}
          <div className={'fc-prog' + (gata === CHEI.length ? ' gata' : '')}><span>{x.progres(gata, CHEI.length)}</span><span className="tr"><i style={{ width: `${Math.round(gata / CHEI.length * 100)}%` }} /></span></div>
          <button type="button" className="fc-go" disabled={!!stare} onClick={trimite}>{stare === 'trimit' ? t.trimit : t.trimite}</button>
          </>}
        </div>

        <footer className="fc-foot" aria-labelledby="fc-gdpr-h">
          <h2 id="fc-gdpr-h">{t.gdprT}</h2>
          {t.gdpr.map(([a, b]) => <details key={a}><summary>{a}</summary><p>{b}</p></details>)}
        </footer>

        <datalist id="fc-tara">{Object.values(TARI).map(y => <option key={y[1]} value={l === 'ro' ? y[1] : y[3]} />)}</datalist>
      </div>
    </div>
  )
}

import { NextRequest, NextResponse } from 'next/server'
import { eGazdaGhid } from '@/lib/gazdeGhid'
import { citesteFisa, setUrgenta, rezervareDinToken, areDateAct, salveazaPrecompletare, TABEL_LIPSA, citesteVizite, VIZITE_LIPSA, citesteAccesDeLa, setAccesDeLa, salveazaIdentitate } from '@/lib/fisaCazareServer'
import { fisaDinAct, precompletareCompleta } from '@/lib/fisaCazare'

// Fișa de cazare în apartpro (fila WhatsApp a rezervării): starea fișei și butonul de urgență „acces fără fișă”.
// DOAR din aplicația internă: pe adresa oaspeților ruta nu există (middleware) și cererea trebuie să vină din aceeași origine.
export const dynamic = 'force-dynamic'
const fara = { 'Cache-Control': 'no-store' }
const permis = (req: NextRequest) => {
  const host = req.headers.get('host') || '', origin = req.headers.get('origin') || ''
  if (eGazdaGhid(host)) return false
  return !origin || new URL(origin).host === host
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!permis(req)) return NextResponse.json({ ok: false }, { status: 403, headers: fara })
  const { token } = await params
  const rez = await rezervareDinToken(token)
  const [st, viz, accesDeLa] = await Promise.all([citesteFisa(token), citesteVizite(token), citesteAccesDeLa(token)])
  if (st === TABEL_LIPSA) return NextResponse.json({ ok: true, oprit: true }, { headers: fara })
  const pre = !st?.completata_la && precompletareCompleta(st?.date)
  return NextResponse.json({ ok: true, valabil: !!rez, dateAct: rez ? areDateAct(rez) : false, completata_la: st?.completata_la || null, // Update 382: și datele incomplete (scrise de mână / din buletin), ca fereastra rezervării să le arate pentru completare
    date: st?.completata_la || pre || st?.date?.precompletata ? st!.date : null, precompletata: pre,
    fara_fisa: !!st?.fara_fisa, fara_fisa_la: st?.fara_fisa_la || null,
    // Update 376: istoricul linkului (prima / ultima deschidere, datele de acces văzute)
    vizite: viz === VIZITE_LIPSA ? null : viz, vizite_lipsa: viz === VIZITE_LIPSA, checkin: rez?.data_checkin || null,
    // Update 380: ora de la care oaspetele vede datele de acces (null = imediat, ca până acum)
    acces_de_la: accesDeLa }, { headers: fara })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!permis(req) || !req.headers.get('origin')) return NextResponse.json({ ok: false }, { status: 403, headers: fara })
  const { token } = await params
  const corp = await req.json().catch(() => ({}))
  // Update 371: datele din buletinul citit la crearea rezervării (Asistent / Calendar) -> fișa precompletată
  if (corp?.precompletare && typeof corp.precompletare === 'object') {
    const rez = await rezervareDinToken(token)
    if (!rez) return NextResponse.json({ ok: false, eroare: 'Rezervare negăsită' }, { status: 400, headers: fara })
    const f = fisaDinAct(corp.precompletare, rez.nume_client || '', String(corp.sursa || 'aplicatie').slice(0, 20))
    const e = await salveazaPrecompletare(token, f)
    return NextResponse.json(e ? { ok: false, eroare: e } : { ok: true, completa: precompletareCompleta(f) }, { headers: fara })
  }
  // Update 382: datele de identificare scrise de mână (CNP / act / domiciliu)
  if (corp?.identitate && typeof corp.identitate === 'object') {
    if (!(await rezervareDinToken(token))) return NextResponse.json({ ok: false, eroare: 'Rezervare negăsită' }, { status: 400, headers: fara })
    const r = await salveazaIdentitate(token, corp.identitate)
    return NextResponse.json(r.eroare ? { ok: false, eroare: r.eroare } : { ok: true, date: r.f, precompletata: precompletareCompleta(r.f) }, { headers: fara })
  }
  // Update 380: ora de activare a datelor de acces (ISO) sau null = imediat
  if ('acces_de_la' in (corp || {})) {
    const la = corp.acces_de_la
    if (la !== null && (typeof la !== 'string' || isNaN(Date.parse(la)) || Date.parse(la) > Date.now() + 60 * 86400_000)) return NextResponse.json({ ok: false, eroare: 'Ora nu e validă' }, { status: 400, headers: fara })
    if (!(await rezervareDinToken(token))) return NextResponse.json({ ok: false, eroare: 'Rezervare negăsită' }, { status: 400, headers: fara })
    const e = await setAccesDeLa(token, la ? new Date(la).toISOString() : null)
    return NextResponse.json(e ? { ok: false, eroare: e } : { ok: true, acces_de_la: la ? new Date(la).toISOString() : null }, { headers: fara })
  }
  const { urgenta } = corp
  if (typeof urgenta !== 'boolean' || !(await rezervareDinToken(token))) return NextResponse.json({ ok: false, eroare: 'Cerere invalidă' }, { status: 400, headers: fara })
  const e = await setUrgenta(token, urgenta)
  return NextResponse.json(e ? { ok: false, eroare: e } : { ok: true }, { headers: fara })
}

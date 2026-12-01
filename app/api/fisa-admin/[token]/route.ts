import { NextRequest, NextResponse } from 'next/server'
import { eGazdaGhid } from '@/lib/gazdeGhid'
import { citesteFisa, setUrgenta, rezervareDinToken, areDateAct, TABEL_LIPSA } from '@/lib/fisaCazareServer'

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
  const st = await citesteFisa(token)
  if (st === TABEL_LIPSA) return NextResponse.json({ ok: true, oprit: true }, { headers: fara })
  return NextResponse.json({ ok: true, valabil: !!rez, dateAct: rez ? areDateAct(rez) : false, completata_la: st?.completata_la || null, date: st?.completata_la ? st.date : null,
    fara_fisa: !!st?.fara_fisa, fara_fisa_la: st?.fara_fisa_la || null }, { headers: fara })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!permis(req) || !req.headers.get('origin')) return NextResponse.json({ ok: false }, { status: 403, headers: fara })
  const { token } = await params
  const { urgenta } = await req.json().catch(() => ({}))
  if (typeof urgenta !== 'boolean' || !(await rezervareDinToken(token))) return NextResponse.json({ ok: false, eroare: 'Cerere invalidă' }, { status: 400, headers: fara })
  const e = await setUrgenta(token, urgenta)
  return NextResponse.json(e ? { ok: false, eroare: e } : { ok: true }, { headers: fara })
}

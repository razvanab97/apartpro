import { NextRequest, NextResponse } from 'next/server'
import { config, trimiteLa5sd, jurnalTrimitere } from '@/lib/pms5sdTrimite'

// 5starDesk PMS Connect - TRIMITERE DE TEST pentru UN SINGUR apartament (Update 322, cerut direct: „da” la butonul „Trimite
// test”): set_disp + set_prices + set_restrictions pe 365 de zile, la URL-ul lor (FIVESTAR_PMS_URL), cu tokenul din
// FIVESTAR_PMS_TOKEN pus în corpul JSON (cum cere documentația 5stardesk v1.0). Tokenul nu ajunge niciodată în browser.
// Calculul și trimiterea: lib/pms5sdTrimite.ts (aceleași ca la trimiterea automată, Update 327).

export const dynamic = 'force-dynamic'
const fara = { 'Cache-Control': 'no-store' }

export async function POST(req: NextRequest) {
  // doar din aplicație (aceeași origine) - nu de pe alt site
  const origin = req.headers.get('origin') || '', host = req.headers.get('host') || ''
  if (!origin || new URL(origin).host !== host) return NextResponse.json({ ok: false, eroare: 'Cerere refuzată' }, { status: 403, headers: fara })
  const c = config()
  if ('eroare' in c) return NextResponse.json({ ok: false, eroare: c.eroare }, { headers: fara })
  const { aptId, confirmat, ce } = await req.json().catch(() => ({}))
  if (!aptId || confirmat !== true) return NextResponse.json({ ok: false, eroare: 'Alege apartamentul și confirmă' }, { status: 400, headers: fara })
  const r = await trimiteLa5sd({ aptId: String(aptId), ce: ce || {}, ...c })
  if (r.eroare) return NextResponse.json({ ok: false, eroare: r.eroare }, { headers: fara })
  try { await jurnalTrimitere({ apt: aptId, nota: r.eticheta, ok: r.ok, rezultate: r.rezultate }) } catch {}
  return NextResponse.json({ ok: r.ok, apt: r.eticheta, rezultate: r.rezultate }, { headers: fara })
}

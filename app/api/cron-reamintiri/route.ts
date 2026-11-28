import { NextRequest, NextResponse } from 'next/server'
import { livreazaReamintiri } from '@/lib/reamintiri'
import { livreazaScadente } from '@/lib/facturiPlata'

export const dynamic = 'force-dynamic'
const CRON_SECRET = process.env.CRON_SECRET || 'apartpro-cron-2026'

// Reamintirile programate din Asistent („amintește-mi pe 5 decembrie să încasez restul de la X”) - trimise dimineata
// (cron Vercel 07:00 UTC = 9-10 la Bucuresti): push pe telefon + 🔔 clopotel + mesaj in Asistent. Cele puse dupa
// aceasta ora pentru aceeasi zi pleaca la ~16:00, odata cu reamintirea de incasari. ?simulare=1 = doar arata ce ar trimite.
// Tot aici: facturile / platile cu scadenta azi sau peste 3 zile (lib/facturiPlata, o data pe zi; lunea si restantele).
export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') || req.nextUrl.searchParams.get('secret')
  if (auth !== CRON_SECRET && auth !== `Bearer ${CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const simulare = req.nextUrl.searchParams.get('simulare') === '1'
  try {
    const r = await livreazaReamintiri(req.nextUrl.origin, { simulare })
    const facturi = await livreazaScadente(req.nextUrl.origin, { simulare }).catch(e => ({ eroare: e instanceof Error ? e.message : 'facturi' }))
    return NextResponse.json({ ok: true, ...r, facturi })
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'eroare' }, { status: 500 }) }
}

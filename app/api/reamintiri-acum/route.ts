import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { livreazaReamintiri, livreazaAvansuriOra } from '@/lib/reamintiri'

// Reamintirile cu oră (Update 390): verificate la câteva minute de aplicația deschisă (orice dispozitiv) și, opțional, de un
// job pg_cron din Supabase (SQL dat în chat) - ca să plece și cu aplicația închisă. Fără secret: trimite DOAR ce e scadent
// (idempotent - fiecare reamintire / avans pleacă o singură dată). O singură rulare la 60 s, oricâte apeluri (setari).
export const dynamic = 'force-dynamic'
const K = 'reamintiri_acum_ultim'

export async function GET(req: NextRequest) {
  // proba locală (REAMINTIRI_TEST=1): doar simulare - nimic scris în bază, nicio notificare
  if (process.env.REAMINTIRI_TEST === '1') {
    const [ream, avans] = await Promise.all([livreazaReamintiri(req.nextUrl.origin, { simulare: true }), livreazaAvansuriOra(req.nextUrl.origin, { simulare: true })])
    return NextResponse.json({ ok: true, simulare: true, reamintiri: ream, avansuri: avans }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const acum = new Date().toISOString(), prag = new Date(Date.now() - 60_000).toISOString()
  await supabase.from('setari').upsert({ cheie: K, valoare: '' }, { onConflict: 'cheie', ignoreDuplicates: true })
  const rev = await supabase.from('setari').update({ valoare: acum }).eq('cheie', K).or(`valoare.is.null,valoare.eq."",valoare.lt."${prag}"`).select('cheie')
  if (!rev.error && !(rev.data || []).length) return NextResponse.json({ ok: true, sarit: true }, { headers: { 'Cache-Control': 'no-store' } })
  try {
    const [ream, avans] = await Promise.all([livreazaReamintiri(req.nextUrl.origin), livreazaAvansuriOra(req.nextUrl.origin)])
    return NextResponse.json({ ok: true, reamintiri: ream.n, avansuri: avans.n, ...('eroare' in avans && avans.eroare ? { eroare_avans: avans.eroare } : {}) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ ok: false, eroare: e instanceof Error ? e.message : 'eroare' }, { status: 500 }) }
}
export const POST = GET

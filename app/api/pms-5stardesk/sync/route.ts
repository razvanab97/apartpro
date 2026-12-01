import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { config, trimiteLa5sd, jurnalTrimitere, type Ce } from '@/lib/pms5sdTrimite'
import { CHEIE_MOD, parseMod } from '@/lib/pms5sdAplica'

// 5starDesk PMS Connect - TRIMITERE AUTOMATĂ pentru toate apartamentele active și neexcluse (Update 327, cerut direct:
// „hai să trecem toată platforma pe real, cu toate funcțiile”). Doar în modul REAL (setari „pms5sd_mod”).
//  - POST (din aplicație, aceeași origine): după o scriere care schimbă disponibilitatea / prețurile (components/Pms5sdAuto)
//  - GET cu secretul cron (vercel.json, noaptea după sincronizarea de la 03:00): tot (disponibilitate + prețuri + minim nopți)
// Două trimiteri suprapuse se evită cu un „lacăt” în setari (pms5sd_auto_lacat, 2 minute).

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const fara = { 'Cache-Control': 'no-store' }
const CRON_SECRET = process.env.CRON_SECRET || 'apartpro-cron-2026'
const LACAT = 'pms5sd_auto_lacat'

async function ruleaza(ce: Ce, sursa: string) {
  const m = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MOD).maybeSingle()
  if (parseMod(m.data?.valoare) !== 'real') return { ok: true, sarit: 'modul e TEST — nu trimit automat' }
  const c = config()
  if ('eroare' in c) return { ok: false, eroare: c.eroare }
  const test = process.env.PMS_TEST_FARA_JURNAL === '1'   // testele locale: fără lacăt / jurnal în baza reală
  const l = test ? { data: null } : await supabase.from('setari').select('valoare').eq('cheie', LACAT).maybeSingle()
  if (l.data?.valoare && Date.now() - Date.parse(l.data.valoare) < 120000) return { ok: true, sarit: 'altă trimitere e în curs' }
  if (!test) await supabase.from('setari').upsert({ cheie: LACAT, valoare: new Date().toISOString() }, { onConflict: 'cheie' })
  try {
    const r = await trimiteLa5sd({ aptId: null, ce, ...c })
    if (r.eroare) { try { await jurnalTrimitere({ apt: null, nota: 'automat', sursa, ok: false, rezultate: [{ metoda: '-', ok: false, status: 'netrimis', detaliu: r.eroare }] }) } catch {} return { ok: false, eroare: r.eroare } }
    try { await jurnalTrimitere({ apt: null, nota: `automat · ${r.eticheta}`, sursa, ok: r.ok, rezultate: r.rezultate }) } catch {}
    return { ok: r.ok, rezultate: r.rezultate }
  } finally { if (!test) await supabase.from('setari').upsert({ cheie: LACAT, valoare: '' }, { onConflict: 'cheie' }) }
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin') || '', host = req.headers.get('host') || ''
  if (!origin || new URL(origin).host !== host) return NextResponse.json({ ok: false, eroare: 'Cerere refuzată' }, { status: 403, headers: fara })
  const { ce, sursa } = await req.json().catch(() => ({}))
  const c: Ce = { disp: true, preturi: !!ce?.preturi, restrictii: !!ce?.restrictii }
  return NextResponse.json(await ruleaza(c, String(sursa || 'schimbare').slice(0, 60)), { headers: fara })
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') || req.nextUrl.searchParams.get('secret')
  if (auth !== CRON_SECRET && auth !== `Bearer ${CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await ruleaza({ disp: true, preturi: true, restrictii: true }, 'noapte'), { headers: fara })
}

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { config, trimiteLa5sd, jurnalTrimitere, type Ce } from '@/lib/pms5sdTrimite'
import { CHEIE_MOD, parseMod } from '@/lib/pms5sdAplica'
import { subLacat, stocareSupabase, stocareMemorie } from '@/lib/pms5sdLacat'

// 5starDesk PMS Connect - TRIMITERE AUTOMATĂ pentru toate apartamentele active și neexcluse (Update 327, cerut direct:
// „hai să trecem toată platforma pe real, cu toate funcțiile”). Doar în modul REAL (setari „pms5sd_mod”).
//  - POST (din aplicație, aceeași origine): după o scriere care schimbă disponibilitatea / prețurile (components/Pms5sdAuto)
//  - GET cu secretul cron (vercel.json, noaptea după sincronizarea de la 03:00): tot (disponibilitate + prețuri + minim nopți)
// Două trimiteri suprapuse se evită cu un lacăt ATOMIC în setari (lib/pms5sdLacat: pms5sd_auto_lacat, expiră după 90 s dacă
// execuția a fost întreruptă); schimbările care găsesc lacătul ocupat se notează și se reiau (nu se pierd).
// Optimizare CPU: după o schimbare din aplicație se trimit doar DIFERENȚELE (lib/pms5sdDiferente); noaptea și „Trimite tot”
// rămân complete (reconcilierea zilnică).

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const fara = { 'Cache-Control': 'no-store' }
const CRON_SECRET = process.env.CRON_SECRET || 'apartpro-cron-2026'
// testele locale (PMS_TEST_FARA_JURNAL=1): lacăt / notă în memorie, nimic în baza reală
const stocareTest = stocareMemorie()

async function ruleaza(ce: Ce, sursa: string, mod: 'complet' | 'diferente') {
  const m = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MOD).maybeSingle()
  if (parseMod(m.data?.valoare) !== 'real') return { ok: true, sarit: 'modul e TEST — nu trimit automat' }
  const c = config()
  if ('eroare' in c) return { ok: false, eroare: c.eroare }
  const st = process.env.PMS_TEST_FARA_JURNAL === '1' ? stocareTest : stocareSupabase
  const rez = await subLacat(st, { preturi: !!ce.preturi, complet: mod === 'complet', sursa }, async () => {
    const r = await trimiteLa5sd({ aptId: null, ce, mod, ...c })
    if (r.eroare) { try { await jurnalTrimitere({ apt: null, nota: 'automat', sursa, ok: false, rezultate: [{ metoda: '-', ok: false, status: 'netrimis', detaliu: r.eroare }] }) } catch {} return { ok: false, eroare: r.eroare } }
    // o trimitere fără nimic de trimis (nicio diferență) nu mai umple jurnalul
    const nimic = r.rezultate.every(z => z.status === 'netrimis')
    if (!nimic) { try { await jurnalTrimitere({ apt: null, nota: `automat · ${r.eticheta}`, sursa, ok: r.ok, rezultate: r.rezultate }) } catch {} }
    return { ok: r.ok, rezultate: r.rezultate }
  })
  if (rez.ocupat) return { ok: true, sarit: 'altă trimitere e în curs', notat: true }
  return { ...rez.r, ...(rez.reluare ? { reluare: rez.reluare } : {}) }
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin') || '', host = req.headers.get('host') || ''
  if (!origin || new URL(origin).host !== host) return NextResponse.json({ ok: false, eroare: 'Cerere refuzată' }, { status: 403, headers: fara })
  const { ce, sursa, mod } = await req.json().catch(() => ({}))
  const c: Ce = { disp: true, preturi: !!ce?.preturi, restrictii: !!ce?.restrictii }
  // „diferente” doar când o cere trimiterea automată (components/Pms5sdAuto); butonul „Trimite tot” rămâne complet
  return NextResponse.json(await ruleaza(c, String(sursa || 'schimbare').slice(0, 60), mod === 'diferente' ? 'diferente' : 'complet'), { headers: fara })
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') || req.nextUrl.searchParams.get('secret')
  if (auth !== CRON_SECRET && auth !== `Bearer ${CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await ruleaza({ disp: true, preturi: true, restrictii: true }, 'noapte', 'complet'), { headers: fara })
}

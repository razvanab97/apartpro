import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import { CHEIE_TARIFE, parseTarife, calculeazaZile, tarifEfectiv } from '@/lib/tarife'
import { allocation, rates, cerere, plusZile, apartamenteActive, RATE_PLAN, CHEIE_EXCLUSE, parseExcluse, CHEIE_TRIMITERI } from '@/lib/pms5sd'

// 5starDesk PMS Connect - TRIMITERE DE TEST pentru UN SINGUR apartament (Update 322, cerut direct: „da” la butonul „Trimite
// test”): set_disp + set_prices + set_restrictions pe 365 de zile, la URL-ul lor (FIVESTAR_PMS_URL), cu tokenul din
// FIVESTAR_PMS_TOKEN pus în corpul JSON (cum cere documentația 5stardesk v1.0). Tokenul nu ajunge niciodată în browser.
// Datele se calculează AICI, din bază (nu se iau din pagină). Pornește doar din butonul paginii PMS Connect, cu confirmare.
// Fiecare trimitere intră în jurnal (setari „pms5sd_trimiteri”), fără token.

export const dynamic = 'force-dynamic'
const fara = { 'Cache-Control': 'no-store' }
const ZILE = 365
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })

async function jurnal(intrare: Record<string, any>) {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_TRIMITERI).maybeSingle()
  let l: any[] = []; try { const v = JSON.parse(data?.valoare || '[]'); if (Array.isArray(v)) l = v } catch {}
  await supabase.from('setari').upsert({ cheie: CHEIE_TRIMITERI, valoare: JSON.stringify([{ la: new Date().toISOString(), ...intrare }, ...l].slice(0, 50)) }, { onConflict: 'cheie' })
}

async function trimite(url: string, corp: any): Promise<{ ok: boolean; status: string }> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000)
  try {
    // fără redirecționări urmate automat: un 301 poate transforma POST-ul în GET și pierde datele
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corp), redirect: 'manual', signal: ctl.signal })
    const txt = (await r.text()).slice(0, 400)
    if (r.status >= 300 && r.status < 400) return { ok: false, status: `Redirecționare ${r.status} spre ${r.headers.get('location') || '?'} — pune în FIVESTAR_PMS_URL adresa finală` }
    let st = txt; try { st = String(JSON.parse(txt)?.status ?? txt) } catch {}
    return { ok: r.ok && /^ok$/i.test(st.trim()), status: `${r.status} · ${st || '(gol)'}` }
  } catch (e: any) { return { ok: false, status: e?.name === 'AbortError' ? 'Fără răspuns în 25 s' : String(e?.message || e).slice(0, 200) } }
  finally { clearTimeout(t) }
}

export async function POST(req: NextRequest) {
  // doar din aplicație (aceeași origine) - nu de pe alt site
  const origin = req.headers.get('origin') || '', host = req.headers.get('host') || ''
  if (!origin || new URL(origin).host !== host) return NextResponse.json({ ok: false, eroare: 'Cerere refuzată' }, { status: 403, headers: fara })
  const token = String(process.env.FIVESTAR_PMS_TOKEN || '').trim(), url = String(process.env.FIVESTAR_PMS_URL || '').trim()
  if (!token) return NextResponse.json({ ok: false, eroare: 'Lipsește FIVESTAR_PMS_TOKEN în Vercel' }, { headers: fara })
  // https obligatoriu (localhost doar pentru testele locale cu un 5starDesk simulat)
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url)) return NextResponse.json({ ok: false, eroare: 'Lipsește FIVESTAR_PMS_URL în Vercel (adresa https a 5starDesk)' }, { headers: fara })
  const { aptId, confirmat, ce } = await req.json().catch(() => ({}))
  // ce se trimite (bifele din pagină); disponibilitatea e mereu prima
  const cePreturi = ce?.preturi !== false, ceRestrictii = ce?.restrictii !== false, ceDisp = ce?.disp !== false
  if (!aptId || confirmat !== true) return NextResponse.json({ ok: false, eroare: 'Alege apartamentul și confirmă' }, { status: 400, headers: fara })

  const azi = aziRo()
  const [a, r, b, tf, ex] = await Promise.all([
    supabase.from('apartamente').select('id,nume,nota,status,pret_standard,capacitate_max').eq('id', aptId).maybeSingle(),
    supabase.from('rezervari').select('id,apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata').eq('apartament_id', aptId).gte('data_checkout', plusZile(azi, -40)),
    supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
    supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle(),
    supabase.from('setari').select('valoare').eq('cheie', CHEIE_EXCLUSE).maybeSingle(),
  ])
  if (a.error || r.error || b.error) return NextResponse.json({ ok: false, eroare: 'Nu am putut citi datele: ' + (a.error || r.error || b.error)!.message }, { headers: fara })
  const apt = a.data
  if (!apt) return NextResponse.json({ ok: false, eroare: 'Apartamentul nu există' }, { headers: fara })
  if (parseExcluse(ex.data?.valoare).includes(apt.id)) return NextResponse.json({ ok: false, eroare: 'Apartamentul e exclus de la 5starDesk' }, { headers: fara })
  if (!apartamenteActive([apt as any]).length) return NextResponse.json({ ok: false, eroare: 'Apartamentul nu e activ' }, { headers: fara })

  const rez = r.data || [], blocari = blocariDinSetari(b.data) as any[], set = parseTarife(tf.data?.valoare)
  const disp = allocation([apt as any], rez as any, blocari, azi, ZILE)
  const pr = rates([apt as any], azi, ZILE, { set, rez, blocari, azi })
  // minimul de nopți pe TOATE zilele (și 1), ca starea de pe platforme să fie complet definită de noi
  const ta = tarifEfectiv(set, apt.id, apt.pret_standard)?.t
  const reguli = ta
    ? { [apt.id]: { [RATE_PLAN.RatePlanId]: Object.fromEntries(calculeazaZile({ aptId: apt.id, t: ta, set, rez: rez as any, blocari, azi, de: azi, zile: ZILE }).map(z => [z.zi, { MinStay: Math.max(1, z.minNopti) }])) } }
    : null

  const rezultate: { metoda: string; ok: boolean; status: string; detaliu: string }[] = []
  const libere = Object.values(disp[apt.id] || {}).filter(v => v.AvailableRooms > 0).length
  let x: { ok: boolean; status: string } = { ok: true, status: 'netrimis' }
  if (ceDisp) { x = await trimite(url, cerere('set_disp', token, { Allocation: disp })); rezultate.push({ metoda: 'set_disp', ...x, detaliu: `${ZILE} zile · ${libere} libere, ${ZILE - libere} ocupate/blocate` }) }
  else rezultate.push({ metoda: 'set_disp', ok: true, status: 'netrimis', detaliu: 'nebifat' })
  if (x.ok) {
    if (!cePreturi) rezultate.push({ metoda: 'set_prices', ok: true, status: 'netrimis', detaliu: 'nebifat' })
    else if (pr.length && pr[0].Entry.length) {
      const v = pr[0].Entry.map(e => Number(e.Rate))
      x = await trimite(url, cerere('set_prices', token, { Rates: pr }))
      rezultate.push({ metoda: 'set_prices', ...x, detaliu: `${pr[0].Entry.length} zile · ${Math.min(...v)}–${Math.max(...v)} ${'RON'}` })
    } else rezultate.push({ metoda: 'set_prices', ok: true, status: 'netrimis', detaliu: 'apartamentul nu are preț (Setare prețuri / preț standard)' })
    if (!ceRestrictii) rezultate.push({ metoda: 'set_restrictions', ok: true, status: 'netrimis', detaliu: 'nebifat' })
    else if (reguli) {
      const zile = Object.values(reguli[apt.id][RATE_PLAN.RatePlanId]), peste1 = zile.filter(z => z.MinStay > 1).length
      x = await trimite(url, cerere('set_restrictions', token, { Rules: reguli }))
      rezultate.push({ metoda: 'set_restrictions', ...x, detaliu: `${zile.length} zile · ${peste1} cu minim peste 1 noapte` })
    } else rezultate.push({ metoda: 'set_restrictions', ok: true, status: 'netrimis', detaliu: 'apartamentul nu are preț (Setare prețuri / preț standard)' })
  } else rezultate.push({ metoda: 'set_prices / set_restrictions', ok: false, status: 'oprit', detaliu: 'disponibilitatea n-a fost acceptată — nu am trimis restul' })

  const ok = rezultate.every(z => z.ok)
  if (process.env.PMS_TEST_FARA_JURNAL !== '1') try { await jurnal({ apt: apt.id, nota: apt.nota || apt.nume, ok, rezultate }) } catch {}
  return NextResponse.json({ ok, apt: apt.nota || apt.nume, rezultate }, { headers: fara })
}

import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { roomTypes, citesteRezervare, tokenEgal, CHEIE_JURNAL, MAX_JURNAL, CHEIE_EXCLUSE, parseExcluse } from '@/lib/pms5sd'
import { aplicaRezervare5sd, noteazaInJurnal, CHEIE_MOD, parseMod } from '@/lib/pms5sdAplica'

// 5starDesk PMS Connect - endpoint-ul nostru (URL-ul dat la 5starDesk la activare), MOD TEST - vezi lib/pms5sd.ts.
// 5starDesk -> noi: { action: 'GetRooms' } si { Method: 'reservation', Body: {...} }, cu „Authorization: Bearer <token>”.
// Tokenul NU e in cod: variabila de mediu FIVESTAR_PMS_TOKEN (Vercel). Fara ea endpoint-ul refuza tot.
// Orice rezervare primita intra intai in jurnal (setari „pms5sd_test_rezervari”). In modul TEST (implicit) ramane doar acolo;
// in modul REAL (setari „pms5sd_mod” = 'real', comutat din pagina PMS Connect, Update 325) se scrie si in `rezervari`
// (lib/pms5sdAplica.ts), iar rezultatul se noteaza pe intrarea din jurnal.

export const dynamic = 'force-dynamic'
// corpul rezervării exact cum l-a trimis 5starDesk (fără Token, care e în afara Body), plafonat, pentru „Tot ce a trimis” (Update 326)
const brut = (b: any) => { try { const t = JSON.stringify(b); return t.length > 12000 ? JSON.parse(JSON.stringify(b, (k, v) => typeof v === 'string' && v.length > 3000 ? v.slice(0, 3000) + '…' : v)) : b } catch { return null } }
const fara = { 'Cache-Control': 'no-store' }
const tokenServer = () => String(process.env.FIVESTAR_PMS_TOKEN || '').trim()

async function jurnal(intrare: Record<string, any>, la = new Date().toISOString()) {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_JURNAL).maybeSingle()
  let l: any[] = []; try { const v = JSON.parse(data?.valoare || '[]'); if (Array.isArray(v)) l = v } catch {}
  const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_JURNAL, valoare: JSON.stringify([{ la, ...intrare }, ...l].slice(0, MAX_JURNAL)) }, { onConflict: 'cheie' })
  if (error) throw new Error(error.message)
}

// starea conexiunii pentru pagina de test (fara secrete: doar daca exista)
export async function GET() {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MOD).maybeSingle()
  return NextResponse.json({ ok: true, mod: parseMod(data?.valoare), token_configurat: !!tokenServer(), url_5sd_configurat: !!String(process.env.FIVESTAR_PMS_URL || '').trim() }, { headers: fara })
}

export async function POST(req: NextRequest) {
  const tk = tokenServer()
  if (!tk) return NextResponse.json({ status: 'Eroare: conexiunea PMS nu este configurata' }, { status: 503, headers: fara })
  const body = await req.json().catch(() => null)
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!tokenEgal(bearer, tk) && !tokenEgal(String(body?.Token || ''), tk)) {
    try { await jurnal({ tip: 'refuzat', detaliu: 'token lipsă sau greșit' }) } catch {}
    return NextResponse.json({ status: 'Eroare: token invalid' }, { status: 401, headers: fara })
  }
  if (!body || typeof body !== 'object') return NextResponse.json({ status: 'Eroare: corp JSON invalid' }, { status: 400, headers: fara })

  const actiune = String(body.action || body.Method || '')
  if (/^getrooms$/i.test(actiune)) {
    const [{ data }, ex] = await Promise.all([supabase.from('apartamente').select('id,nume,status,capacitate_max').order('nume'), supabase.from('setari').select('valoare').eq('cheie', CHEIE_EXCLUSE).maybeSingle()])
    const excluse = parseExcluse(ex.data?.valoare)
    const rt = roomTypes((data || []) as any[], excluse)
    try { await jurnal({ tip: 'GetRooms', detaliu: `${rt.length} apartamente trimise${excluse.length ? ` (${excluse.length} excluse)` : ''}`, hotel_id: String(body.hotel_id || '') }) } catch {}
    return NextResponse.json({ status: 'OK', body: { RoomTypes: rt } }, { headers: fara })
  }
  if (/^reservation$/i.test(actiune)) {
    const c = citesteRezervare(body)
    // salvam intai, raspundem OK doar dupa (5starDesk nu reincearca)
    const la = new Date().toISOString()
    try { await jurnal(c.ok ? { tip: 'reservation', r: c.r, brut: brut(body.Body) } : { tip: 'reservation_invalida', detaliu: c.eroare }, la) }
    catch (e: any) { return NextResponse.json({ status: 'Eroare: nu am putut salva (' + String(e?.message || e).slice(0, 80) + ')' }, { status: 500, headers: fara }) }
    // modul REAL: o scriem si in rezervari; o eroare aici NU se intoarce la 5starDesk (rezervarea e deja salvata in jurnal,
    // de unde se poate crea din buton) - altfel 5starDesk ar considera-o respinsa si nu mai reincearca
    if (c.ok) try {
      const m = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_MOD).maybeSingle()
      if (parseMod(m.data?.valoare) === 'real') await noteazaInJurnal(CHEIE_JURNAL, la, c.r.reservationId, await aplicaRezervare5sd(c.r))
    } catch {}
    return NextResponse.json(c.ok ? { status: 'OK' } : { status: 'Eroare: ' + c.eroare }, { status: c.ok ? 200 : 400, headers: fara })
  }
  return NextResponse.json({ status: 'Eroare: actiune necunoscuta' }, { status: 400, headers: fara })
}

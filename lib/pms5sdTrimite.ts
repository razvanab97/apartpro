import { supabase } from '@/lib/supabase'
import { CHEI_BLOCARE, blocariDinSetari } from '@/lib/mentenanta'
import { CHEIE_TARIFE, parseTarife } from '@/lib/tarife'
import { allocation, tarifeSiMinim, cerere, plusZile, apartamenteActive, CHEIE_EXCLUSE, parseExcluse, CHEIE_TRIMITERI } from '@/lib/pms5sd'
import { CHEIE_INSTANTANEU, citesteInstantaneu, instantaneuGol, dispDeTrimis, dispSir, preturiDeTrimis, amprentePreturi, minimDeTrimis, amprenteMinim, type Instantaneu } from '@/lib/pms5sdDiferente'

// Trimiterea spre 5starDesk (set_disp → set_prices → set_restrictions), DOAR pe server: tokenul (FIVESTAR_PMS_TOKEN) nu
// ajunge în browser, datele se calculează din bază. Folosită de „Trimite test” (un apartament, Update 322) și de
// trimiterea AUTOMATĂ (toate apartamentele active și neexcluse, Update 327): la fiecare schimbare din apartpro + noaptea.

export const ZILE_5SD = 365
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
export type Ce = { disp?: boolean; preturi?: boolean; restrictii?: boolean }
export type Rezultat = { metoda: string; ok: boolean; status: string; detaliu: string }

export function config(): { token: string; url: string } | { eroare: string } {
  const token = String(process.env.FIVESTAR_PMS_TOKEN || '').trim(), url = String(process.env.FIVESTAR_PMS_URL || '').trim()
  if (!token) return { eroare: 'Lipsește FIVESTAR_PMS_TOKEN în Vercel' }
  // https obligatoriu (localhost doar pentru testele locale cu un 5starDesk simulat)
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url)) return { eroare: 'Lipsește FIVESTAR_PMS_URL în Vercel (adresa https a 5starDesk)' }
  return { token, url }
}

export async function jurnalTrimitere(intrare: Record<string, any>) {
  if (process.env.PMS_TEST_FARA_JURNAL === '1') return
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_TRIMITERI).maybeSingle()
  let l: any[] = []; try { const v = JSON.parse(data?.valoare || '[]'); if (Array.isArray(v)) l = v } catch {}
  await supabase.from('setari').upsert({ cheie: CHEIE_TRIMITERI, valoare: JSON.stringify([{ la: new Date().toISOString(), ...intrare }, ...l].slice(0, 50)) }, { onConflict: 'cheie' })
}

async function post(url: string, corp: any): Promise<{ ok: boolean; status: string }> {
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

// Instantaneul ultimei trimiteri acceptate (lib/pms5sdDiferente): în setari; în testele locale (PMS_TEST_FARA_JURNAL=1) doar în
// memorie, ca testele să nu scrie în baza reală. O citire eșuată = instantaneu gol -> se trimite tot (starea reală, sigur).
const memorieTest: { v: string | null } = { v: null }
export const instantaneuTest = { citeste: () => memorieTest.v, seteaza: (v: string | null) => { memorieTest.v = v } }
async function citesteInst(): Promise<Instantaneu> {
  if (process.env.PMS_TEST_FARA_JURNAL === '1') return citesteInstantaneu(memorieTest.v)
  const { data, error } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_INSTANTANEU).maybeSingle()
  return error ? instantaneuGol() : citesteInstantaneu(data?.valoare)
}
async function scrieInst(i: Instantaneu) {
  const v = JSON.stringify({ ...i, la: new Date().toISOString() })
  if (process.env.PMS_TEST_FARA_JURNAL === '1') { memorieTest.v = v; return }
  await supabase.from('setari').upsert({ cheie: CHEIE_INSTANTANEU, valoare: v }, { onConflict: 'cheie' })
}
const zz = (z: string) => `${z.slice(8, 10)}.${z.slice(5, 7)}`

// aptId = un apartament (test, nu atinge instantaneul) sau null = toate cele active și neexcluse.
// mod „diferente” (după o schimbare din aplicație): se calculează DOAR categoriile cerute și se trimit doar apartamentele /
// zilele care diferă de ultima trimitere acceptată; „complet” (implicit: noaptea, „Trimite tot”, testul) trimite tot.
export async function trimiteLa5sd(o: { aptId: string | null; ce: Ce; token: string; url: string; mod?: 'complet' | 'diferente' }): Promise<{ ok: boolean; eroare?: string; eticheta: string; rezultate: Rezultat[] }> {
  const azi = aziRo(), ceDisp = o.ce.disp !== false, cePreturi = o.ce.preturi !== false, ceRestrictii = o.ce.restrictii !== false
  const cuTarife = cePreturi || ceRestrictii, toate = !o.aptId, dif = toate && o.mod === 'diferente'
  const qa = supabase.from('apartamente').select('id,nume,nota,status,pret_standard,capacitate_max')
  const qr = supabase.from('rezervari').select('id,apartament_id,data_checkin,data_checkout,status_rezervare,camera_semnalata').gte('data_checkout', plusZile(azi, -40))
  const [a, r, b, tf, ex, inst] = await Promise.all([
    o.aptId ? qa.eq('id', o.aptId) : qa, o.aptId ? qr.eq('apartament_id', o.aptId) : qr,
    supabase.from('setari').select('cheie,valoare').in('cheie', CHEI_BLOCARE),
    // tarifele se citesc doar dacă trimitem prețuri / minim de nopți
    cuTarife ? supabase.from('setari').select('valoare').eq('cheie', CHEIE_TARIFE).maybeSingle() : Promise.resolve({ data: null, error: null }),
    supabase.from('setari').select('valoare').eq('cheie', CHEIE_EXCLUSE).maybeSingle(),
    toate ? citesteInst() : Promise.resolve(instantaneuGol()),
  ])
  const nul = (eroare: string) => ({ ok: false, eroare, eticheta: '', rezultate: [] })
  // orice citire eșuată oprește TOT: tarife implicite / apartamente excluse trimise / calendar deschis din greșeală
  const err = a.error || r.error || b.error || tf.error || ex.error
  if (err) return nul('Nu am putut citi datele: ' + err.message)
  // fără rezervări citite NU trimitem nimic: ar deschide tot calendarul pe platforme
  if (!o.aptId && !(r.data || []).length) return nul('Nu am citit nicio rezervare — nu trimit (ar deschide toate zilele)')
  const excluse = parseExcluse(ex.data?.valoare)
  const apts = apartamenteActive((a.data || []) as any[], excluse) as any[]
  if (o.aptId && !(a.data || []).length) return nul('Apartamentul nu există')
  if (o.aptId && excluse.includes(o.aptId)) return nul('Apartamentul e exclus de la 5starDesk')
  if (!apts.length) return nul(o.aptId ? 'Apartamentul nu e activ' : 'Niciun apartament activ')
  const eticheta = o.aptId ? (apts[0].nota || apts[0].nume) : `${dif ? 'diferențe' : 'toate'} (${apts.length})`
  const cod = (id: string) => String(apts.find(x => x.id === id)?.nota || id.slice(0, 6))

  const rez = (r.data || []) as any[], blocari = blocariDinSetari(b.data) as any[]
  // fiecare categorie se calculează DOAR dacă trebuie trimisă; prețurile și minimul de nopți dintr-un singur calcul pe zile
  const disp = ceDisp ? allocation(apts, rez, blocari, azi, ZILE_5SD) : {}
  const { pr, reguli } = cuTarife ? tarifeSiMinim(apts, azi, ZILE_5SD, { set: parseTarife(tf.data?.valoare), rez, blocari, azi }) : { pr: [] as ReturnType<typeof tarifeSiMinim>['pr'], reguli: {} as ReturnType<typeof tarifeSiMinim>['reguli'] }
  const nou: Instantaneu = { v: 1, disp: inst.disp, pr: inst.pr, mn: inst.mn }

  const rezultate: Rezultat[] = []
  let x: { ok: boolean; status: string } = { ok: true, status: 'netrimis' }
  if (ceDisp) {
    const d = dif ? dispDeTrimis(disp, inst) : { alloc: disp, perioade: [] }
    const zileDisp = Object.values(d.alloc).flatMap(q => Object.values(q)), libere = zileDisp.filter(v => v.AvailableRooms > 0).length
    if (!Object.keys(d.alloc).length) rezultate.push({ metoda: 'set_disp', ok: true, status: 'netrimis', detaliu: 'nicio schimbare față de ultima trimitere' })
    else {
      x = await post(o.url, cerere('set_disp', o.token, { Allocation: d.alloc }))
      rezultate.push({ metoda: 'set_disp', ...x, detaliu: dif
        ? `${d.perioade.length} ap. · ${d.perioade.map(p => `${cod(p.apt)} ${zz(p.de)}${p.zile > 1 ? '–' + zz(p.pana) : ''}`).join(', ')} · ${libere} libere, ${zileDisp.length - libere} ocupate/blocate`
        : `${Object.keys(disp).length} ap. × ${ZILE_5SD} zile · ${libere} nopți libere, ${zileDisp.length - libere} ocupate/blocate` })
    }
    if (x.ok && toate) nou.disp = Object.fromEntries(Object.entries(disp).map(([k, m]) => [k, dispSir(m)]))
  } else rezultate.push({ metoda: 'set_disp', ok: true, status: 'netrimis', detaliu: 'nebifat' })
  if (x.ok) {
    if (!cePreturi) rezultate.push({ metoda: 'set_prices', ok: true, status: 'netrimis', detaliu: 'nebifat' })
    else {
      const p = dif ? preturiDeTrimis(pr, inst).pr.filter(q => q.Entry.length) : pr.filter(q => q.Entry.length)
      if (p.length) {
        const v = (k: string) => p.filter(q => q.RatePlanId === k).flatMap(q => q.Entry.map(e => Number(e.Rate))), vb = v('STD'), va = v('ABN')
        x = await post(o.url, cerere('set_prices', o.token, { Rates: p }))
        rezultate.push({ metoda: 'set_prices', ...x, detaliu: `${new Set(p.map(q => q.RoomTypeId)).size} ap.${dif ? ' (schimbate)' : ''} · Booking ${vb.length ? `${Math.min(...vb)}–${Math.max(...vb)}` : '-'} RON · Airbnb ${va.length ? `${Math.min(...va)}–${Math.max(...va)}` : '-'} RON` })
      } else rezultate.push({ metoda: 'set_prices', ok: true, status: 'netrimis', detaliu: dif && pr.some(q => q.Entry.length) ? 'nicio schimbare față de ultima trimitere' : 'fără preț (Setare prețuri / preț standard)' })
      if (x.ok && toate) nou.pr = amprentePreturi(pr)
    }
    if (!ceRestrictii) rezultate.push({ metoda: 'set_restrictions', ok: true, status: 'netrimis', detaliu: 'nebifat' })
    else if (!x.ok) rezultate.push({ metoda: 'set_restrictions', ok: false, status: 'oprit', detaliu: 'prețurile n-au fost acceptate — nu am trimis minimul de nopți' })
    else if (!Object.keys(reguli).length) rezultate.push({ metoda: 'set_restrictions', ok: true, status: 'netrimis', detaliu: 'fără preț (Setare prețuri / preț standard)' })
    else {
      const rg = dif ? minimDeTrimis(reguli, inst).reguli : reguli
      if (!Object.keys(rg).length) rezultate.push({ metoda: 'set_restrictions', ok: true, status: 'netrimis', detaliu: 'nicio schimbare față de ultima trimitere' })
      else {
        const zile = Object.values(rg).flatMap(q => Object.values(q.STD || {})), peste1 = zile.filter(z => z.MinStay > 1).length
        x = await post(o.url, cerere('set_restrictions', o.token, { Rules: rg }))
        rezultate.push({ metoda: 'set_restrictions', ...x, detaliu: `${Object.keys(rg).length} ap.${dif ? ' (schimbate)' : ''} · ${peste1} nopți cu minim peste 1` })
      }
      if (x.ok && toate) nou.mn = amprenteMinim(reguli)
    }
  } else rezultate.push({ metoda: 'set_prices / set_restrictions', ok: false, status: 'oprit', detaliu: 'disponibilitatea n-a fost acceptată — nu am trimis restul' })
  // instantaneul se rescrie doar cu categoriile acceptate de 5starDesk (cele respinse se retrimit la rularea următoare)
  if (toate && (nou.disp !== inst.disp || nou.pr !== inst.pr || nou.mn !== inst.mn)) { try { await scrieInst(nou) } catch {} }
  return { ok: rezultate.every(z => z.ok), eticheta, rezultate }
}

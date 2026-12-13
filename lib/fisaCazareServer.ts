import { supabase } from '@/lib/supabase'
import { clientFacturaDinFisa, curataFisa, valideazaFisa, precompletareCompleta, fisaDinIdentitate, type Fisa, type IdentitateManuala } from '@/lib/fisaCazare'
import { clientDinFisa } from '@/lib/fisaFactura'
import type { Vizite, EtapaVizita, TipVizita, CeCopiat } from '@/lib/fisaVizite'
import { tipCopiere } from '@/lib/fisaVizite'
import { cheieAcces } from '@/lib/accesProgramat'

// Fișa de cazare - partea de server: rezervarea după linkul personal (/c/<id rezervare>) și păstrarea fișei.
// Tabelul fise_cazare (o fișă pe rezervare). Cu FISA_DEMO=1 (doar local, pentru probă) fișele stau în memoria
// serverului și NU se scrie nimic în bază.

const DEMO = process.env.FISA_DEMO === '1'
const mem: Map<string, { date: Fisa; completata_la: string; fara_fisa?: boolean }> = ((globalThis as any).__fiseDemo ||= new Map())
export const eDemoFisa = () => DEMO

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const aziRo = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })

export type RezFisa = { id: string; apartament_id: string; nume_client: string | null; data_checkin: string; data_checkout: string; nr_persoane: number | null; canal: string | null; observatii: string | null }

// linkul e valabil de la rezervare până la o zi după plecare; anulată -> nu
export async function rezervareDinToken(token: string): Promise<RezFisa | null> {
  if (!UUID.test(token || '')) return null
  const { data } = await supabase.from('rezervari').select('id,apartament_id,nume_client,data_checkin,data_checkout,nr_persoane,status_rezervare,canal,observatii').eq('id', token).maybeSingle()
  if (!data || data.status_rezervare === 'anulata') return null
  const d = new Date(data.data_checkout + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)
  if (d.toISOString().slice(0, 10) < aziRo()) return null
  return data as RezFisa
}

export type StareFisa = { date: Fisa | null; completata_la: string | null; fara_fisa: boolean; fara_fisa_la?: string | null } | null
// tabelul încă necreat (SQL nerulat) -> funcția e oprită și oaspetele vede ghidul ca înainte, nu rămâne blocat
export const TABEL_LIPSA = 'tabel_lipsa'
export async function citesteFisa(rezId: string): Promise<StareFisa | typeof TABEL_LIPSA> {
  if (DEMO) { const m = mem.get(rezId); return m ? { date: m.date, completata_la: m.completata_la, fara_fisa: !!m.fara_fisa } : null }
  const { data, error } = await supabase.from('fise_cazare').select('date,completata_la,acces_fara_fisa,acces_fara_fisa_la').eq('rezervare_id', rezId).maybeSingle()
  if (error) return /fise_cazare|42P01|PGRST205|schema cache/i.test(`${error.code} ${error.message}`) ? TABEL_LIPSA : null
  return data ? { date: data.date as Fisa | null, completata_la: data.completata_la, fara_fisa: !!data.acces_fara_fisa, fara_fisa_la: data.acces_fara_fisa_la } : null
}

// butonul de urgență din apartpro (cerut direct: „buton de urgență, dar nu foarte evident, astfel încât să nu profite
// oaspeții”) - doar din aplicația internă, niciodată de pe pagina oaspetelui
export async function setUrgenta(rezId: string, da: boolean): Promise<string | null> {
  const la = da ? new Date().toISOString() : null
  if (DEMO) { const m = mem.get(rezId); mem.set(rezId, { date: m?.date as Fisa, completata_la: m?.completata_la || '', fara_fisa: da }); return null }
  const { error } = await supabase.from('fise_cazare').upsert({ rezervare_id: rezId, acces_fara_fisa: da, acces_fara_fisa_la: la }, { onConflict: 'rezervare_id' })
  return error ? error.message : null
}

export async function salveazaFisa(rezId: string, f: Fisa): Promise<string | null> {
  const completata_la = new Date().toISOString()
  if (DEMO) { mem.set(rezId, { ...mem.get(rezId), date: f, completata_la }); return null }
  const { error } = await supabase.from('fise_cazare').upsert({ rezervare_id: rezId, date: f, completata_la }, { onConflict: 'rezervare_id' })
  return error ? error.message : null
}

// factura pe firmă aleasă în fișă -> datele de facturare ale rezervării (setari client_factura_<id>, pj: true), ca factura
// să se emită pe PJ chiar dacă rezervarea e pe o persoană fizică. Nu atingem o rezervare deja facturată; „umbrela” (firmă
// cu alt oaspete principal, Update 348) se păstrează. În proba locală (FISA_DEMO) doar se întoarce ce s-ar scrie.
export async function salveazaFacturaPJ(rezId: string, f: Fisa): Promise<{ scris: boolean; motiv?: string; client?: any }> {
  if (!f.pj || !f.firma) return { scris: false, motiv: 'pf' }
  const nou = clientFacturaDinFisa(f.firma)
  if (DEMO) { mem.set(rezId, { ...(mem.get(rezId) as any), client_factura_demo: nou }); return { scris: false, motiv: 'demo', client: nou } }
  const [{ data: r }, { data: v }] = await Promise.all([
    supabase.from('rezervari').select('factura_numar').eq('id', rezId).maybeSingle(),
    supabase.from('setari').select('valoare').eq('cheie', `client_factura_${rezId}`).maybeSingle(),
  ])
  if (r?.factura_numar) return { scris: false, motiv: 'facturata' }
  let vechi: any = {}; try { vechi = JSON.parse(v?.valoare || '{}') || {} } catch {}
  const client = { ...nou, ...(vechi.umbrela ? { umbrela: true } : {}) }
  const { error } = await supabase.from('setari').upsert({ cheie: `client_factura_${rezId}`, valoare: JSON.stringify(client) }, { onConflict: 'cheie' })
  return error ? { scris: false, motiv: error.message } : { scris: true, client }
}

// persoană fizică: domiciliul din fișă devine adresa de facturare (cerut direct: „datele de locație puse direct în zona de
// facturare”), DOAR dacă rezervarea nu are încă o adresă de facturare (nu scriem peste ce s-a completat de mână / firmă)
// și nu e facturată. Apoi o văd fereastra rezervării, „Facturi gata de emis” și proforma.
export async function salveazaFacturaPF(rezId: string, f: Fisa): Promise<{ scris: boolean; motiv?: string; client?: any }> {
  if (f.pj) return { scris: false, motiv: 'pj' }
  const nou = clientDinFisa(f)
  if (!nou.localitate) return { scris: false, motiv: 'fara_localitate' }
  if (DEMO) { mem.set(rezId, { ...(mem.get(rezId) as any), client_factura_demo: nou }); return { scris: false, motiv: 'demo', client: nou } }
  const [{ data: r }, { data: v }] = await Promise.all([
    supabase.from('rezervari').select('factura_numar').eq('id', rezId).maybeSingle(),
    supabase.from('setari').select('valoare').eq('cheie', `client_factura_${rezId}`).maybeSingle(),
  ])
  if (r?.factura_numar) return { scris: false, motiv: 'facturata' }
  let vechi: any = null; try { vechi = JSON.parse(v?.valoare || 'null') } catch {}
  if (vechi && (vechi.pj || vechi.umbrela || String(vechi.localitate || '').trim())) return { scris: false, motiv: 'exista' }
  const { error } = await supabase.from('setari').upsert({ cheie: `client_factura_${rezId}`, valoare: JSON.stringify({ ...(vechi || {}), ...nou }) }, { onConflict: 'cheie' })
  return error ? { scris: false, motiv: error.message } : { scris: true, client: nou }
}

// Update 371: fișa precompletată din buletinul citit la crearea rezervării (Asistent / Calendar). Nu e „completată”
// (completata_la rămâne gol): oaspetele mai confirmă doar scopul și ce mai are nevoie. Nu scrie peste o fișă deja
// completată; domiciliul trece și în datele de facturare (aceeași regulă ca la fișa completată).
export async function salveazaPrecompletare(rezId: string, f: Fisa): Promise<string | null> {
  const st = await citesteFisa(rezId)
  if (st === TABEL_LIPSA) return 'Tabelul fișelor nu există încă'
  if (st?.completata_la) return 'Fișa e deja completată'
  if (DEMO) { mem.set(rezId, { ...mem.get(rezId), date: f, completata_la: '' }); return null }
  const { error } = await supabase.from('fise_cazare').upsert({ rezervare_id: rezId, date: f, completata_la: null }, { onConflict: 'rezervare_id' })
  if (error) return error.message
  await salveazaFacturaPF(rezId, f).catch(() => null)
  return null
}

// Update 382: datele de identificare scrise de mână în apartpro (lib/fisaCazare fisaDinIdentitate). Fișa completată de
// oaspete rămâne completată (se corectează doar identitatea); altfel devine / rămâne precompletată. Factura nu se atinge
// aici (fereastra rezervării are datele de facturare deschise și le salvează singură).
export async function salveazaIdentitate(rezId: string, x: Partial<IdentitateManuala>): Promise<{ eroare?: string; f?: Fisa }> {
  const st = await citesteFisa(rezId)
  if (st === TABEL_LIPSA) return { eroare: 'Tabelul fișelor nu există încă' }
  const { f, eroare } = fisaDinIdentitate(st?.date, x)
  if (!f) return { eroare }
  if (DEMO) { mem.set(rezId, { ...mem.get(rezId), date: f, completata_la: st?.completata_la || '' }); return { f } }
  const { error } = await supabase.from('fise_cazare').upsert({ rezervare_id: rezId, date: f, completata_la: st?.completata_la || null }, { onConflict: 'rezervare_id' })
  return error ? { eroare: error.message } : { f }
}

// fișa scurtă a oaspetelui (Update 371): datele precompletate + scopul + ce mai are nevoie + acordul
export async function completeazaScurt(rezId: string, x: { scop?: any; nevoi?: any; acord?: any }): Promise<{ ok: boolean; eroare?: string; campuri?: string[] }> {
  const st = await citesteFisa(rezId)
  if (!st || st === TABEL_LIPSA || st.completata_la || !precompletareCompleta(st.date)) return { ok: false, eroare: 'Fișa scurtă nu mai e valabilă — reîncărcați pagina' }
  const f = curataFisa({ ...st.date, scop: x.scop, nevoi: x.nevoi, acord: x.acord === true })
  const e = valideazaFisa(f)
  if (Object.keys(e).length) return { ok: false, eroare: 'Fișa nu e completă', campuri: Object.keys(e) }
  const err = await salveazaFisa(rezId, f)
  if (err) return { ok: false, eroare: 'Nu am putut salva fișa — scrieți-ne pe WhatsApp' }
  await salveazaFacturaPF(rezId, f).catch(() => null)
  return { ok: true }
}

export function stergeFisaDemo(rezId: string) { if (DEMO) mem.delete(rezId) }

// ── Istoricul linkului de check-in (Update 376, lib/fisaVizite): o deschidere = un apel atomic al funcției SQL
// fisa_link_vizita (migrarea dată în chat). Fără migrare: nu se notează nimic și panoul spune că lipsește tabelul.
const memVizite: Map<string, Vizite> = ((globalThis as { __viziteDemo?: Map<string, Vizite> }).__viziteDemo ||= new Map())
export const VIZITE_LIPSA = 'vizite_lipsa'
export async function noteazaVizita(rezId: string, etapa: EtapaVizita, tip: TipVizita, disp: string): Promise<string | null> {
  if (DEMO) {
    const la = new Date().toISOString(), v = memVizite.get(rezId), e = { la, etapa, disp: disp.slice(0, 30), tip }
    memVizite.set(rezId, v ? { ...v, ultima_la: la, nr: v.nr + 1, acces_prima_la: v.acces_prima_la || (etapa === 'acces' ? la : null), acces_ultima_la: etapa === 'acces' ? la : v.acces_ultima_la, evenimente: [e, ...v.evenimente].slice(0, 40) }
      : { prima_la: la, ultima_la: la, nr: 1, acces_prima_la: etapa === 'acces' ? la : null, acces_ultima_la: etapa === 'acces' ? la : null, evenimente: [e] })
    return null
  }
  const { error } = await supabase.rpc('fisa_link_vizita', { p_rez: rezId, p_etapa: etapa, p_disp: disp.slice(0, 30), p_tip: tip })
  return error ? error.message : null
}
// Update 379: o copiere de pe pagina cu datele de acces (Wi-Fi / parola / codul) - funcția SQL fisa_link_copiere (migrarea
// dată în chat). Nu crește numărul de deschideri. Fără migrare: nu se notează nimic (eroarea se întoarce, pagina oaspetelui o ignoră).
export async function noteazaCopiere(rezId: string, ce: CeCopiat, disp: string): Promise<string | null> {
  if (DEMO) {
    const la = new Date().toISOString(), v = memVizite.get(rezId), e = { la, etapa: 'acces', disp: disp.slice(0, 30), tip: tipCopiere(ce) }, w = ce !== 'cod'
    memVizite.set(rezId, v ? { ...v, wifi_prima_la: v.wifi_prima_la || (w ? la : null), wifi_ultima_la: w ? la : v.wifi_ultima_la || null, evenimente: [e, ...v.evenimente].slice(0, 40) }
      : { prima_la: la, ultima_la: la, nr: 0, acces_prima_la: null, acces_ultima_la: null, wifi_prima_la: w ? la : null, wifi_ultima_la: w ? la : null, evenimente: [e] })
    return null
  }
  const { error } = await supabase.rpc('fisa_link_copiere', { p_rez: rezId, p_ce: ce, p_disp: disp.slice(0, 30) })
  return error ? error.message : null
}
export async function citesteVizite(rezId: string): Promise<Vizite | null | typeof VIZITE_LIPSA> {
  if (DEMO) return memVizite.get(rezId) || null
  const { data, error } = await supabase.from('fisa_link_vizite').select('*').eq('rezervare_id', rezId).maybeSingle()
  if (error) return /fisa_link_vizite|42P01|PGRST205|schema cache/i.test(`${error.code} ${error.message}`) ? VIZITE_LIPSA : null
  return data ? { ...data, evenimente: Array.isArray(data.evenimente) ? data.evenimente : [] } as Vizite : null
}
export function stergeViziteDemo(rezId: string) { if (DEMO) memVizite.delete(rezId) }

export { areDateAct } from '@/lib/fisaCazare'

// ── Datele de acces programate (Update 380, lib/accesProgramat): ora din setari acces_de_la_<rezervare> ──
const memAcces: Map<string, string> = ((globalThis as { __accesDemo?: Map<string, string> }).__accesDemo ||= new Map())
export async function citesteAccesDeLa(rezId: string): Promise<string | null> {
  if (DEMO) return memAcces.get(rezId) || null
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', cheieAcces(rezId)).maybeSingle()
  const v = String(data?.valoare || '').trim()
  return v && !isNaN(Date.parse(v)) ? v : null
}
export async function setAccesDeLa(rezId: string, la: string | null): Promise<string | null> {
  if (DEMO) { if (la) memAcces.set(rezId, la); else memAcces.delete(rezId); return null }
  const { error } = la ? await supabase.from('setari').upsert({ cheie: cheieAcces(rezId), valoare: la }, { onConflict: 'cheie' })
    : await supabase.from('setari').delete().eq('cheie', cheieAcces(rezId))
  return error ? error.message : null
}
export function stergeAccesDemo(rezId: string) { if (DEMO) memAcces.delete(rezId) }

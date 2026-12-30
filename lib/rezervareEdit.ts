import { supabase, calculeazaDecont, type Apartament } from '@/lib/supabase'
import { comisionPlatforma, procentPlatforma } from '@/lib/comisionPlatforma'
import { HH, notaOre, faraNotaOre, oreRezervare } from '@/lib/oreRezervare'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyR = any

// Logica formularului complet de rezervare, comuna paginii Rezervari si calendarului (butonul
// „Editează” din cardul rezervarii) - aceeasi salvare in ambele locuri, nu doua variante diferite.

export const SELECT_REZERVARE = '*, apartament:apartamente(id,nume,nota,comision_tip,comision_procent,comision_fix,proprietar_id,proprietar:proprietari(id,nume,telefon)), proprietar:proprietari(id,nume)'

export function cuApartament(prev: any, aptId: string, apartamente: Apartament[]) {
  const apt = apartamente.find(a => a.id === aptId)
  return {
    ...prev,
    apartament_id: aptId,
    proprietar_id: apt?.proprietar_id || '',
    // (inainte: procentul se reseta la 0 la orice schimbare de apartament - comisionul platformei nu tine de apartament)
  }
}

// Schimbarea canalului: Airbnb 15% / Booking 17% + TVA 21% din comision; celelalte canale fara comision de platforma
export function cuCanal(prev: any, canal: string) {
  const fact = canal === 'airbnb' && (!prev.status_facturare || prev.status_facturare === 'nefacturat') ? { status_facturare: 'de_facturat' } : {}
  return { ...prev, canal, ...fact, ...comisionPlatforma(Number(prev.valoare_bruta) || 0, procentPlatforma(canal)) }
}

export function cuComision(prev: any, brut: number | '', pct: number | '') {
  // TVA intracomunitar 21% din comision (inainte 19%)
  return { ...prev, valoare_bruta: brut, ...comisionPlatforma(Number(brut || 0), Number(pct || 0)), comision_platforma_procent: pct }
}

export function decont(editing: any, apartamente: Apartament[]) {
  const apt = apartamente.find(a => a.id === editing?.apartament_id)
  return apt ? calculeazaDecont(editing, apt) : null
}

// fără apartament, deliberat: ales „⏸ În așteptare” (true), sau o rezervare deja salvată fără apartament la care lista n-a
// fost atinsă (undefined + id). „— Selectează —” ales în listă pune false -> blocat, ca în Update 389 (scoasă din greșeală).
export const inAsteptare = (e: { id?: string | null; status_rezervare?: string | null; _in_asteptare?: boolean }) =>
  e.status_rezervare !== 'anulata' && (e._in_asteptare === true || (e._in_asteptare === undefined && !!e.id))

export function validareRezervare(editing: any): string | null {
  if (!editing.nume_client) return 'Completează numele clientului'
  // Update 389 (raportat direct: două rezervări „pierdute” - scoase de pe orice apartament, deci invizibile în calendar)
  // Update 393 (cerut direct: „să putem scoate rezervarea de pe apartament și să rămână în aer, ca ulterior s-o asociem altui
  // apartament”): fără apartament se poate salva DOAR ales deliberat („⏸ În așteptare”) -> apare în „Rezervări fără apartament”
  if (!editing.apartament_id && editing.status_rezervare !== 'anulata' && !inAsteptare(editing)) return 'Alege apartamentul sau „⏸ În așteptare — fără apartament” (o pui mai târziu din calendar)'
  if (!editing.data_checkin || !editing.data_checkout) return 'Completează datele'
  if (editing.data_checkout < editing.data_checkin) return 'Data checkout nu poate fi înainte de check-in'
  // rezervare de zi (check-out în aceeași zi): orele de stat la locație sunt obligatorii
  if (editing.data_checkout === editing.data_checkin) {
    const o = oreRezervare(editing), de = o?.de || '', pana = o?.pana || ''
    if (!HH.test(de) || !HH.test(pana)) return 'Rezervare de zi: completează orele de stat la locație (de la – până la)'
    if (pana <= de) return 'Rezervare de zi: ora de plecare trebuie să fie după ora de sosire'
  }
  return null
}

// Randul gata de scris in baza de date (decontul calculat, numerele curatate, campurile calculate scoase)
export function payloadRezervare(editing: any, apartamente: Apartament[]) {
  const apt = apartamente.find(a => a.id === editing.apartament_id)
  const c = calculeazaDecont(editing, apt || {})
  const payload = {
    ...editing,
    baza_calcul_comision: c.baza,
    comision_administrator: c.comision,
    suma_proprietar: c.suma_proprietar,
    // UUID-urile goale devin null
    apartament_id: editing.apartament_id || null,
    proprietar_id: editing.proprietar_id || null,
    // Campurile numerice pot fi ramase '' daca inputul a fost golit (vezi numVal/numInput) - trimise ca 0
    nr_persoane: Number(editing.nr_persoane) || 1,
    valoare_bruta: Number(editing.valoare_bruta) || 0,
    taxa_curatenie_incasata: Number(editing.taxa_curatenie_incasata) || 0,
    suma_incasata: Number(editing.suma_incasata) || 0,
    comision_platforma_procent: Number(editing.comision_platforma_procent) || 0,
    comision_platforma_valoare: Number(editing.comision_platforma_valoare) || 0,
    tva_comision_platforma: Number(editing.tva_comision_platforma) || 0,
    cost_curatenie: Number(editing.cost_curatenie) || 0,
    cost_spalatorie: Number(editing.cost_spalatorie) || 0,
    cost_consumabile: Number(editing.cost_consumabile) || 0,
    cost_mentenanta: Number(editing.cost_mentenanta) || 0,
    alte_costuri: Number(editing.alte_costuri) || 0,
    cod_rezervare_platforma: String(editing.cod_rezervare_platforma || '').trim() || null,
    platit_proprietar: !!editing.platit_proprietar,
    suma_platita_proprietar: editing.platit_proprietar ? (Number(editing.suma_platita_proprietar) || 0) : null,
    data_plata_proprietar: editing.platit_proprietar ? (editing.data_plata_proprietar || new Date().toISOString().slice(0, 10)) : null,
  }
  // avansul (coloanele avans / avans_data / avans_metoda): trimis doar daca rezervarea il are, ca o baza de date fara
  // migrarea de avans sa salveze in continuare rezervarile fara avans
  if ('avans' in editing || 'avans_data' in editing || 'avans_metoda' in editing) {
    const av = Math.round((Number(editing.avans) || 0) * 100) / 100
    Object.assign(payload, { avans: av, avans_data: av > 0 ? (editing.avans_data || new Date().toISOString().slice(0, 10)) : null, avans_metoda: av > 0 ? (editing.avans_metoda || null) : null })
  }
  // avansul de incasat (coloanele avans_cerut / avans_termen): la fel, trimis doar daca e pus, ca fara migrare sa nu blocheze
  if ('avans_cerut' in editing || 'avans_termen' in editing) {
    const ac = Math.round((Number(editing.avans_cerut) || 0) * 100) / 100
    Object.assign(payload, { avans_cerut: ac > 0 ? ac : null, avans_termen: ac > 0 ? (editing.avans_termen || null) : null })
  }
  // Update 390: ora termenului avansului (coloana avans_termen_ora) - doar dacă e în rând / pusă; fără migrare, scrieRezervare o scoate
  if ('avans_termen_ora' in editing) payload.avans_termen_ora = Number(editing.avans_cerut) > 0 && editing.avans_termen && HH.test(String(editing.avans_termen_ora || '').slice(0, 5)) ? String(editing.avans_termen_ora).slice(0, 5) : null
  // culoarea din calendar (coloana culoare): trimisa doar daca e pusa, ca fara migrare sa nu blocheze; si pe Airbnb / Booking (jumatate de bara)
  if ('culoare' in editing) payload.culoare = (editing.culoare === 'rosu' || editing.culoare === 'galben' ? editing.culoare : null)
  // rezervare Airbnb noua -> „De facturat”
  if (!editing.id && payload.canal === 'airbnb' && (!payload.status_facturare || payload.status_facturare === 'nefacturat')) payload.status_facturare = 'de_facturat'
  // orele de stat la locație (coloane noi): trimise doar dacă sunt puse sau există deja în rând, ca fără migrare să nu blocheze
  // (fără coloane, scrieRezervare le mută în observații)
  for (const k of ['ora_checkin', 'ora_checkout']) if (k in editing) payload[k] = HH.test(String(editing[k] || '').slice(0, 5)) ? String(editing[k]).slice(0, 5) : null
  for (const k of ['id', 'apartament', 'proprietar', 'nr_nopti', 'created_at', 'updated_at', 'rezervare_id', '_in_asteptare']) delete payload[k]
  return payload
}

// Valideaza si salveaza (insert pentru rezervare noua, update altfel). Intoarce mesajul de eroare sau null.
export async function salveazaRezervare(editing: any, apartamente: Apartament[]): Promise<string | null> {
  const invalid = validareRezervare(editing)
  if (invalid) return invalid
  const payload = payloadRezervare(editing, apartamente)
  const { error } = await scrieRezervare(payload, editing.id || null, 'manual')
  if (error && /culoare/i.test(error.message)) return 'Culoarea nu se poate salva încă: rulează în Supabase migrarea pentru culoare (coloana culoare)'
  if (error && /avans_cerut|avans_termen/i.test(error.message)) return 'Avansul de încasat nu se poate salva încă: rulează în Supabase migrarea (coloanele avans_cerut, avans_termen)'
  if (error && /avans/i.test(error.message)) return 'Avansul nu se poate salva încă: rulează în Supabase migrarea pentru avans (coloanele avans, avans_data, avans_metoda)'
  return error ? error.message : null
}

// Scrie rândul (insert / update). Fără migrarea pentru ore (coloanele ora_checkin / ora_checkout), orele se mută în
// observații („⏱ Ore la locație: 10:00–18:00”) și se reîncearcă - rezervarea de zi merge și înainte de migrare.
export async function scrieRezervare(payload: AnyR, id: string | null, sursa: string, select?: string): Promise<{ data: AnyR; error: AnyR }> {
  // Update 396: o listă de rezervări (rezervarea combinată) = o singură inserare: ori toate, ori niciuna
  const lista = Array.isArray(payload)
  const run = (p: AnyR) => {
    const q = id ? supabase.from('rezervari').update(p).setHeader('x-sursa', sursa).eq('id', id) : supabase.from('rezervari').insert(p).setHeader('x-sursa', sursa)
    return (select ? (lista ? (q as AnyR).select(select) : (q as AnyR).select(select).single()) : q) as Promise<{ data: AnyR; error: AnyR }>
  }
  const fiecare = (f: (x: AnyR) => AnyR) => lista ? payload.map(f) : f(payload)
  const are = (k: string) => lista ? payload.some((x: AnyR) => k in x) : k in payload
  let r = await run(payload)
  // Update 390: fără migrarea pentru ora termenului avansului, rezervarea se salvează fără ea (ca înainte)
  if (r.error && /avans_termen_ora/i.test(r.error.message || '') && are('avans_termen_ora')) { payload = fiecare((x: AnyR) => { const y = { ...x }; delete y.avans_termen_ora; return y }); r = await run(payload) }
  if (!r.error || !/ora_check(in|out)/i.test(r.error.message || '')) return r
  return run(fiecare((x: AnyR) => {
    const p2 = { ...x }; const de = p2.ora_checkin, pana = p2.ora_checkout
    delete p2.ora_checkin; delete p2.ora_checkout
    const baza = faraNotaOre(p2.observatii)
    p2.observatii = de && pana ? [baza, notaOre(de, pana)].filter(Boolean).join(' · ') : baza || null
    return p2
  }))
}

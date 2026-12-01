// Blocari pentru mentenanta (cerut direct: „să putem selecta în calendar date și să le blocăm ca mentenanță și astfel să
// se blocheze locația pe platforme până setăm: mentenanță rezolvată; la mentenanță să putem scrie și informații”).
// Fara migrare - in setari, cheia `blocari_mentenanta` = [ { id, apt, de_la, pana_la, nota, creat_la, rezolvata_la } ]
// de_la / pana_la = NOPTILE blocate, inclusiv (ca la blocarile proprietarilor). O mentenanta e activa (blocheaza) pana
// e marcata rezolvata; dupa aceea ramane doar in istoric (nu mai apare in calendar si nu mai blocheaza nimic).
// Blocarea pe platforme: intra in disponibilitatea trimisa prin 5starDesk PMS Connect (lib/pms5sd `allocation`), deci
// pleaca automat cand PMS Connect trece din test in activ; pana atunci se blocheaza si manual in 5starDesk.
export type Mentenanta = { id: string; apt: string; de_la: string; pana_la: string; nota: string; creat_la: string; rezolvata_la?: string | null
  // blocare TEMPORARĂ pentru o posibilă rezervare (cerut direct: „blocăm o dată sau mai multe pentru o posibilă rezervare, dar cu
  // timp limitat; imediat ce timpul expiră, locația să devină din nou disponibilă”): aceeași listă, tip „temporar” + expira_la.
  // Nu trebuie șters nimic la expirare - oricine citește blocările (calendar, oferte, 5starDesk) o ignoră după expira_la.
  tip?: 'mentenanta' | 'temporar'; expira_la?: string | null; client?: string; telefon?: string
  // rezervare temporară din Asistent (Update 316): prețul și oaspeții, ca „Fă rezervarea” să le precompleteze
  pret?: number | null; persoane?: number | null; moneda?: string | null }

export const CHEIE_MENTENANTA = 'blocari_mentenanta'

export function parseMentenanta(v: string | null | undefined): Mentenanta[] {
  try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x.filter(m => m && m.id && m.apt && m.de_la && m.pana_la) : [] } catch { return [] }
}
export const eTemporara = (m: Pick<Mentenanta, 'tip'>) => m.tip === 'temporar'
export const mentenantaActiva = (m: Mentenanta, acum: number = Date.now()) => !m.rezolvata_la && (!m.expira_la || Date.parse(m.expira_la) > acum)
export const active = (lista: Mentenanta[], acum: number = Date.now()) => lista.filter(m => mentenantaActiva(m, acum))
export const DURATE_TEMPORARE = [1, 2, 3, 4, 6, 12, 24, 48]   // ore (sau alt număr de ore, scris de mână)
// „2h 15m” / „45m” până la expirare
export function ramas(expira_la: string, acum: number = Date.now()) {
  const min = Math.max(0, Math.round((Date.parse(expira_la) - acum) / 60000)), h = Math.floor(min / 60)
  return h >= 24 ? `${Math.floor(h / 24)}z ${h % 24}h` : h ? `${h}h ${min % 60}m` : `${min}m`
}
// noaptea `zi` e blocata de mentenanta?
export const inMentenanta = (m: Pick<Mentenanta, 'de_la' | 'pana_la'>, zi: string) => m.de_la <= zi && zi <= m.pana_la
// ca blocari (forma folosita de allocation / disponibilitatea ofertelor)
// faraTemporare: ofertele prin link nu se lovesc de zilele ținute temporar (le ținem tocmai pentru o ofertă/un client)
export const caBlocari = (lista: Mentenanta[], o: { faraTemporare?: boolean } = {}) => active(lista).filter(m => !(o.faraTemporare && eTemporara(m)))
  .map(m => ({ apt: m.apt, de_la: m.de_la, pana_la: m.pana_la, motiv: eTemporara(m) ? `⏳ Ținut temporar${m.client ? ` (${m.client})` : ''}` : '🔧 Mentenanță' }))

// blocarile proprietarilor + mentenantele active, citite impreuna din setari (.in('cheie', CHEI_BLOCARE))
export const CHEI_BLOCARE = ['blocari_proprietari', CHEIE_MENTENANTA]
export function blocariDinSetari(rows: { cheie: string; valoare: string | null }[] | null | undefined, o: { faraTemporare?: boolean } = {}): { apt: string; de_la: string; pana_la: string; motiv?: string }[] {
  const prop = (rows || []).find(r => r.cheie === 'blocari_proprietari')?.valoare
  const ment = (rows || []).find(r => r.cheie === CHEIE_MENTENANTA)?.valoare
  let p: any[] = []
  try { const x = JSON.parse(prop || '[]'); p = Array.isArray(x) ? x : [] } catch {}
  return [...p.map(x => ({ ...x, motiv: x.motiv || `🔒 Proprietar${x.nume ? ` (${x.nume})` : ''}` })), ...caBlocari(parseMentenanta(ment), o)]
}

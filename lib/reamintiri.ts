// Reamintiri programate + mesajele care ajung in Asistent (cerut direct: „nu uita de notificările pentru plăți atunci
// când le avem de încasat; pot fi mesaje și în asistentul AI; să putem să-i zicem și lui să ne reamintească și să ne
// trimită un mesaj în ziua plății”).
// - reamintiri (setari „reamintiri”): [{ id, data: 'YYYY-MM-DD', text, rezervare_id?, creat_la, trimis_la? }] - se trimit
//   in ziua lor (cron dimineata ~9-10 si la ~16 odata cu incasarile): push pe telefon + 🔔 clopotel + mesaj in Asistent
// - inbox Asistent (setari „agent_inbox”): ultimele mesaje „din oficiu” (reamintiri, incasarile zilei); Asistentul le
//   afiseaza in conversatie la deschidere, o singura data pe dispozitiv
import { supabase } from '@/lib/supabase'
import { HHMM, ACUM_RO, deAmintit, textAmintire, cheieAvans, type RezAvans } from '@/lib/avansOra'

export const CHEIE_REAMINTIRI = 'reamintiri', CHEIE_INBOX = 'agent_inbox'
// ora (Update 390, opțională, HH:MM): trimisă la ora aceea (prin verificarea la câteva minute); fără oră - ca până acum (dimineața)
export type Reamintire = { id: string; data: string; ora?: string | null; text: string; rezervare_id?: string | null; creat_la: string; trimis_la?: string | null }
export type MesajInbox = { id: string; text: string; la: string; rezervare_id?: string | null }

const parse = <T,>(s: string | null | undefined, d: T): T => { try { const v = JSON.parse(s || ''); return Array.isArray(v) ? v as T : d } catch { return d } }
export const aziRo = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const idNou = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

export async function citesteReamintiri(): Promise<Reamintire[]> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_REAMINTIRI).maybeSingle()
  return parse<Reamintire[]>(data?.valoare, [])
}
async function scrieReamintiri(l: Reamintire[]) {
  // pastram cele netrimise + ultimele 100 trimise
  const net = l.filter(r => !r.trimis_la), trim = l.filter(r => r.trimis_la).sort((a, b) => String(b.trimis_la).localeCompare(String(a.trimis_la))).slice(0, 100)
  const { error } = await supabase.from('setari').upsert({ cheie: CHEIE_REAMINTIRI, valoare: JSON.stringify([...net, ...trim]) }, { onConflict: 'cheie' })
  if (error) throw new Error(error.message)
}

export async function adaugaReamintire(r: { data: string; ora?: string | null; text: string; rezervare_id?: string | null }): Promise<Reamintire> {
  const l = await citesteReamintiri()
  const nou: Reamintire = { id: idNou(), data: r.data, ...(r.ora && HHMM.test(r.ora) ? { ora: r.ora } : {}), text: r.text.trim().slice(0, 500), rezervare_id: r.rezervare_id || null, creat_la: new Date().toISOString() }
  await scrieReamintiri([...l, nou])
  return nou
}
export async function stergeReamintire(id: string): Promise<boolean> {
  const l = await citesteReamintiri()
  if (!l.some(r => r.id === id)) return false
  await scrieReamintiri(l.filter(r => r.id !== id))
  return true
}

export async function citesteInbox(): Promise<MesajInbox[]> {
  const { data } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_INBOX).maybeSingle()
  return parse<MesajInbox[]>(data?.valoare, [])
}
export async function adaugaInbox(mesaje: { text: string; rezervare_id?: string | null }[]) {
  if (!mesaje.length) return
  const l = await citesteInbox(), la = new Date().toISOString()
  const noi = mesaje.map(m => ({ id: idNou(), text: m.text, la, rezervare_id: m.rezervare_id || null }))
  await supabase.from('setari').upsert({ cheie: CHEIE_INBOX, valoare: JSON.stringify([...l, ...noi].slice(-50)) }, { onConflict: 'cheie' })
}

// scadente acum: din zilele trecute oricând; azi - cu oră, după ora lor; fără oră, de la 09:00 (ca înainte: verificarea la
// câteva minute nu le mai trimite noaptea). Pur (testat).
export const scadenteReamintiri = (l: Reamintire[], azi: string, acumOra: string) =>
  l.filter(r => !r.trimis_la && (r.data < azi || (r.data === azi && (r.ora ? r.ora <= acumOra : acumOra >= '09:00'))))

// trimite reamintirile scadente (data <= azi, netrimise): push + clopotel + Asistent; intoarce ce s-a trimis
export async function livreazaReamintiri(origin: string, o: { simulare?: boolean } = {}) {
  const azi = aziRo(), l = await citesteReamintiri(), acumOra = ACUM_RO().ora
  // cu oră: doar după ora lor (ziua lor); fără oră - din dimineața zilei
  const scadente = scadenteReamintiri(l, azi, acumOra)
  if (!scadente.length || o.simulare) return { n: scadente.length, simulare: !!o.simulare, texte: scadente.map(r => r.text) }
  const acum = new Date().toISOString()
  await scrieReamintiri(l.map(r => scadente.some(s => s.id === r.id) ? { ...r, trimis_la: acum } : r))   // intai marcate, ca sa nu plece de doua ori
  const linii = scadente.map(r => `${r.data < azi ? `(din ${r.data.slice(8, 10)}.${r.data.slice(5, 7)}) ` : ''}${r.ora && r.data === azi ? `${r.ora} · ` : ''}${r.text}`)
  await supabase.from('notificari').insert(linii.map(t => ({ mesaj: `⏰ ${t}`, tip: 'reamintire', citit: false, url: '/' })))
  await adaugaInbox(scadente.map((r, i) => ({ text: `⏰ Reamintire: ${linii[i]}`, rezervare_id: r.rezervare_id })))
  let push: any = null
  try {
    const res = await fetch(`${origin}/api/push-send`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: scadente.length === 1 ? '⏰ Reamintire' : `⏰ ${scadente.length} reamintiri`, body: linii.slice(0, 4).join('\n'), url: '/', tag: 'reamintiri-' + azi }) })
    push = await res.json().catch(() => null)
  } catch {}
  return { n: scadente.length, texte: linii, push }
}

// ── Update 390: avansul cu termen azi la o oră -> reamintire cu o oră înainte (lib/avansOra) ──
// trimise ținute în setari „avans_reamintite” (cheile rezervare|termen|oră, ultimele 200), ca să nu plece de două ori
const CHEIE_AVANS_TRIMISE = 'avans_reamintite'
export async function livreazaAvansuriOra(origin: string, o: { simulare?: boolean } = {}) {
  const acum = ACUM_RO()
  const { data, error } = await supabase.from('rezervari').select('id,nume_client,avans,avans_cerut,avans_termen,avans_termen_ora,status_plata,status_rezervare,moneda,data_checkin,apartament:apartamente(nume,nota)')
    .eq('avans_termen', acum.zi).not('avans_termen_ora', 'is', null).gt('avans_cerut', 0).limit(200)
  if (error) return { n: 0, eroare: /avans_termen_ora/.test(error.message) ? 'coloana avans_termen_ora lipsește (migrarea)' : error.message }
  const { data: s } = await supabase.from('setari').select('valoare').eq('cheie', CHEIE_AVANS_TRIMISE).maybeSingle()
  const trimise = parse<string[]>(s?.valoare, [])
  const de = deAmintit((data || []) as unknown as RezAvans[], acum, new Set(trimise))
  if (!de.length || o.simulare) return { n: de.length, simulare: !!o.simulare, texte: de.map(r => textAmintire(r, acum.ora)) }
  await supabase.from('setari').upsert({ cheie: CHEIE_AVANS_TRIMISE, valoare: JSON.stringify([...trimise, ...de.map(cheieAvans)].slice(-200)) }, { onConflict: 'cheie' })   // întâi marcate
  const linii = de.map(r => textAmintire(r, acum.ora))
  await supabase.from('notificari').insert(linii.map(t => ({ mesaj: `⏰ ${t}`, tip: 'reamintire', citit: false, url: '/' })))
  await adaugaInbox(de.map((r, i) => ({ text: `⏰ ${linii[i]}`, rezervare_id: r.id })))
  try {
    await fetch(`${origin}/api/push-send`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '⏰ Avans de primit', body: linii.slice(0, 4).join('\n'), url: '/', tag: 'avans-ora-' + acum.zi }) })
  } catch {}
  return { n: de.length, texte: linii }
}

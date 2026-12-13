import { supabase } from '@/lib/supabase'
import { GHID_BAZA } from '@/lib/gazdeGhid'
import { linkFisa, areDateAct } from '@/lib/fisaCazare'
import { accesBlocat, candText } from '@/lib/accesProgramat'

// Linkul ghidului de check-in in mesajul „Date acces” trimis la sosire (cerut direct: „la locatiile unde avem date de
// check in, informatia in mesajul pe care l trimitem clientilor la sosire - gasiti in acest link, va rog sa urmariti cu
// atentie”). Doar apartamentele care AU ghid salvat (setari ghid_apt_<id>); celelalte primesc mesajul neschimbat.

export const linkGhid = (apt: { id?: string; nota?: string | null } | null | undefined, scurt?: string | null) =>
  `${GHID_BAZA}/${encodeURIComponent(String(scurt || '').trim() || String(apt?.nota || '').trim() || String(apt?.id || ''))}`

// Datele de check-in din ghid, pentru mesajul trimis cand locatia e pregatita (cerut direct: „datele de check-in să apară
// și în mesajul general de acces după ce locația e pregătită”): adresa, codurile / Wi-Fi din „Acces rapid” (doar cele
// completate si neascunse) si orele de check-in / check-out.
export function textDateCheckin(g: any): string {
  if (!g || typeof g !== 'object') return ''
  const r: string[] = []
  const adresa = String(g.sub_ro || '').trim()
  if (adresa) r.push(`📍 ${adresa}`)
  for (const a of Array.isArray(g.acces) ? g.acces : []) {
    const v = String(a?.valoare || '').trim(), et = String(a?.ro || '').trim()
    if (!v || !et || a?.ascuns) continue
    const nota = String(a?.nota_ro || '').trim()
    r.push(`${a.cod ? '🔑' : /wi.?fi|parol/i.test(et) ? '📶' : '▪️'} ${et}: *${v}*${nota ? ` (${nota.replace(/^\(|\)$/g, '')})` : ''}`)
  }
  const ci = String(g.checkin || '').trim(), co = String(g.checkout || '').trim()
  if (ci || co) r.push(`🕒 ${[ci && `Check-in de la ${ci}`, co && `check-out până la ${co}`].filter(Boolean).join(' · ')}`)
  return r.length > 1 || (r.length === 1 && !r[0].startsWith('🕒')) ? `*Datele de check-in:*\n${r.join('\n')}` : ''
}
export type InfoGhid = { scurt: string; date: string }

// apartamentele cu ghid de check-in: id -> linkul scurt + datele de check-in
export async function aptCuGhid(): Promise<Map<string, InfoGhid>> {
  const { data } = await supabase.from('setari').select('cheie,valoare').like('cheie', 'ghid_apt_%')
  return new Map((data || []).map((s: any) => {
    let info: InfoGhid = { scurt: '', date: '' }
    try { const g = JSON.parse(s.valoare); info = { scurt: String(g?.link_scurt || '').trim(), date: textDateCheckin(g) } } catch { /* ignor */ }
    return [String(s.cheie).slice('ghid_apt_'.length), info] as [string, InfoGhid]
  }))
}

// deLa (Update 380): ora programată de la care linkul arată datele de acces
const randOra = (deLa?: string | null) => deLa ? `\n🕒 Detaliile de acces devin vizibile în link de la *${candText(deLa)}*.` : ''
export const textGhid = (url: string, deLa?: string | null) =>
  `📖 *Ghidul de check-in:* toate detaliile de acces (adresa, parcarea, intrarea, codul de acces, Wi-Fi-ul și regulile casei) le găsiți pas cu pas în linkul de mai jos. Vă rugăm să îl parcurgeți cu atenție înainte de sosire.${randOra(deLa)}\n👉 ${url}`

// Fișa de cazare (cerut direct: „pe fiecare rezervare să vină în logica scrisă mai sus” + „regulile la toate locațiile”):
// oaspetele completează fișa în linkul personal, apoi vede datele de acces. Codurile NU mai pleacă direct în WhatsApp
// decât la rezervările directe care au deja datele din buletin (ele sar peste fișă).
// scurta (Update 383): avem deja datele din act -> oaspetele doar verifică, confirmă și alege scopul
export const textFisa = (url: string, cuGhid: boolean, deLa?: string | null, scurta?: boolean) =>
  `📝 *Fișa de cazare (check-in online):* ${scurta ? 'datele dumneavoastră sunt deja completate — vă rugăm doar să le verificați, să confirmați și să alegeți scopul șederii în linkul de mai jos (câteva secunde).' : 'conform legii, vă rugăm să completați fișa de cazare în linkul de mai jos — durează un minut.'}${cuGhid ? (deLa ? ` Detaliile de acces (adresa, intrarea, codul de acces, Wi-Fi-ul și regulile casei) devin vizibile în același link de la *${candText(deLa)}*.` : ' Imediat după, vedeți toate detaliile de acces (adresa, intrarea, codul de acces, Wi-Fi-ul și regulile casei).') : ''}\n👉 ${url}`

// acces_de_la (Update 380): ora programată a datelor de acces; cât e în viitor, codurile nu pleacă direct în mesaj
type RezMsg = { id?: string; canal?: string | null; observatii?: string | null; acces_de_la?: string | null; fisa_scurta?: boolean } | null | undefined
const oraProg = (rez: RezMsg) => accesBlocat(rez?.acces_de_la) ? rez!.acces_de_la! : null

function insereaza(msg: string, ...bucati: string[]): string {
  const par = msg.split(/\n\s*\n/)
  let i = par.findIndex(p => /^\s*(o ședere|o sedere|vă dorim|va dorim|ședere plăcută)/i.test(p))
  if (i < 1) i = par.length > 1 ? par.length - 1 : par.length
  par.splice(i, 0, ...bucati)
  return par.join('\n\n')
}

// Adauga paragraful cu linkul inaintea urarii de final („O ședere plăcută...”), altfel inaintea semnaturii.
// Cu rezervarea (rez) linkul e cel personal: fișa de cazare, apoi ghidul (fără coduri în mesaj dacă trebuie fișa).
export function cuLinkGhid(msg: string, apt: { id?: string; nota?: string | null } | null | undefined, cuGhid: Map<string, InfoGhid> | null | undefined, cuDate = false, rez?: RezMsg): string {
  const areGhid = !!apt?.id && !!cuGhid?.has(apt.id)
  if (rez?.id) {
    const url = linkFisa(rez.id)
    if (msg.includes(url)) return msg
    const deLa = oraProg(rez)
    if (!areDateAct(rez)) return insereaza(msg, textFisa(url, areGhid, deLa, !!rez.fisa_scurta))
    if (!areGhid) return msg
    const info = cuGhid!.get(apt!.id!)
    return insereaza(msg, ...(cuDate && !deLa && info?.date && !msg.includes(info.date) ? [info.date] : []), textGhid(url, deLa))
  }
  if (!areGhid) return msg
  const info = cuGhid!.get(apt!.id!), url = linkGhid(apt, info?.scurt)
  if (msg.includes(url)) return msg
  // mesajul „locatia e pregatita”: datele de check-in inaintea linkului ghidului
  return insereaza(msg, ...(cuDate && info?.date && !msg.includes(info.date) ? [info.date] : []), textGhid(url))
}

// confirmarea / reminderul de sosire: cererea de completare a fișei, din timp (fără coduri)
export function cuLinkFisa(msg: string, rez: RezMsg, areGhid: boolean): string {
  if (!rez?.id || areDateAct(rez)) return msg
  const url = linkFisa(rez.id)
  return msg.includes(url) ? msg : insereaza(msg, textFisa(url, areGhid, oraProg(rez), !!rez.fisa_scurta))
}

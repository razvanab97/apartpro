import { TARI, taraOblio } from '@/lib/tariOrase'
import { JUDETE } from '@/lib/judete'

// Domiciliul din fișa de cazare -> datele de facturare ale rezervării (cerut direct: „acolo unde avem fișa de cazare
// completată, datele de locație să fie puse direct în zona de facturare, împreună cu prețul; rămâne să se verifice /
// posteze”). Pur (testat): țara în numele din lista de facturare (fișa poate fi completată în engleză), județul din actul
// citit sau din localitate (doar dacă e sigur), București -> sectorul (așa îl cere Oblio).

const fd = (x: string) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const EN: Record<string, string> = {
  romania: 'Romania', 'republica moldova': 'Moldova', moldova: 'Moldova', ukraine: 'Ucraina', hungary: 'Ungaria', italy: 'Italia', germany: 'Germania',
  france: 'Franta', 'united kingdom': 'Regatul Unit', uk: 'Regatul Unit', 'great britain': 'Regatul Unit', spain: 'Spania', turkey: 'Turcia', turkiye: 'Turcia',
  'united states': 'Statele Unite ale Americii', usa: 'Statele Unite ale Americii', sua: 'Statele Unite ale Americii', greece: 'Grecia', poland: 'Polonia',
  netherlands: 'Olanda', 'tarile de jos': 'Olanda', belgium: 'Belgia', switzerland: 'Elvetia', portugal: 'Portugalia', 'czech republic': 'Cehia', czechia: 'Cehia',
  slovakia: 'Slovacia', serbia: 'Serbia', croatia: 'Croatia', ireland: 'Irlanda', denmark: 'Danemarca', sweden: 'Suedia', norway: 'Norvegia', finland: 'Finlanda',
  russia: 'Rusia', georgia: 'Georgia', japan: 'Japonia', china: 'China', canada: 'Canada', australia: 'Australia', 'united arab emirates': 'Emiratele Arabe Unite',
}
export function taraFactura(t: string): string {
  const k = fd(t)
  if (!k || k === 'ro' || k === 'rou') return 'Romania'
  return TARI.find(x => fd(x) === k) || EN[k] || taraOblio(String(t).trim())
}
export function judetFactura(j: string): string {
  const k = fd(j).replace(/^(jud|judetul|judet|county)\s+/, '').replace(/^municipiul\s+/, '')
  if (!k) return ''
  if (/^bucuresti|^bucharest/.test(k)) return 'Bucuresti'
  return JUDETE.find(x => fd(x) === k) || ''
}

export type FisaDomiciliu = { tara_domiciliu?: string; localitate?: string; adresa?: string; din_act?: { judet?: string; localitate?: string } | null }
export type ClientDinFisa = { tara: string; judet: string; localitate: string; adresa: string; pj: false; din_fisa: true }
// judetDupaLocalitate: opțional (în aplicație = județele în care apare localitatea în lista noastră) - folosit doar când e unul singur
export function clientDinFisa(f: FisaDomiciliu, judeteLocalitate?: (loc: string) => string[]): ClientDinFisa {
  const tara = taraFactura(f.tara_domiciliu || '')
  let localitate = String(f.localitate || '').replace(/\s+/g, ' ').trim(), judet = ''
  const adresa = String(f.adresa || '').replace(/\s+/g, ' ').trim()
  if (tara === 'Romania') {
    const sector = `${localitate} ${adresa}`.match(/\bsector(?:ul)?\s*([1-6])\b/i)
    if (/^(municipiul\s+)?bucure[sș]ti\b/i.test(localitate) || /^sector/i.test(localitate)) { judet = 'Bucuresti'; if (sector) localitate = `Sector ${sector[1]}` }
    if (!judet) judet = judetFactura(f.din_act?.judet || '')
    if (!judet && judeteLocalitate && localitate) { const l = [...new Set(judeteLocalitate(localitate))]; if (l.length === 1) judet = l[0] }
  }
  return { tara, judet, localitate, adresa, pj: false, din_fisa: true }
}

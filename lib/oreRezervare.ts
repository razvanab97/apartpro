// Rezervare de zi / orele de stat la locație (Update 317, cerut direct: „să putem face rezervare cu check-out în aceeași zi -
// și setăm orele de stat la locație”). Check-in = check-out = aceeași zi, cu ora de sosire și de plecare.
// Orele stau în coloanele rezervari.ora_checkin / ora_checkout (migrare opțională); până la migrare se scriu în observații,
// ca „⏱ Ore la locație: 10:00–18:00”, și se citesc de acolo.
export const HH = /^([01]\d|2[0-3]):[0-5]\d$/
export const eDeZi = (r: any) => !!r?.data_checkin && r.data_checkin === r.data_checkout
const RX = /⏱ Ore la locație: (\d\d:\d\d)\s*[–-]\s*(\d\d:\d\d)/
export const notaOre = (de: string, pana: string) => `⏱ Ore la locație: ${de}–${pana}`
export const faraNotaOre = (obs: any) => String(obs || '').replace(/\s*(·\s*)?⏱ Ore la locație: \d\d:\d\d\s*[–-]\s*\d\d:\d\d/g, '').replace(/^\s*·\s*/, '').trim()
export function oreRezervare(r: any): { de: string; pana: string } | null {
  const de = HH.test(String(r?.ora_checkin || '').slice(0, 5)) ? String(r.ora_checkin).slice(0, 5) : ''
  const pana = HH.test(String(r?.ora_checkout || '').slice(0, 5)) ? String(r.ora_checkout).slice(0, 5) : ''
  if (de || pana) return { de, pana }
  const m = RX.exec(String(r?.observatii || ''))
  return m ? { de: m[1], pana: m[2] } : null
}
// „10:00–18:00” sau null
export const textOre = (r: any) => { const o = oreRezervare(r); return o && o.de && o.pana ? `${o.de}–${o.pana}` : null }

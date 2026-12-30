// Calculator preț → „rezervă pe apartamentul liber” (Update 394, cerut direct: „să putem apăsa pe apartament unde avem
// disponibilitate completă și să facem rezervarea direct de aici — să se deschidă tabul de rezervare pe apartament pentru
// perioada asta”). Calculatorul e global (în Layout); Calendarul preia cererea din sessionStorage (merge și după navigare)
// și deschide panoul „Rezervare nouă” cu apartamentul, datele și prețul total completate.
// Update 396: varianta combinată (mutare în alt apartament) -> „mutari” = din ce zi continuă în ce apartament
export type CerereRezervare = { aptId: string; checkin: string; checkout: string; pret: string; moneda: string; la: number; mutari?: { aptId: string; de: string }[] }
const CHEIE = 'apartpro:rezervare-din-calculator'
export const EVENIMENT = 'calendar:rezervare-noua'
const ISO = /^\d{4}-\d{2}-\d{2}$/

export function trimiteCerere(c: Omit<CerereRezervare, 'la'>) {
  try { sessionStorage.setItem(CHEIE, JSON.stringify({ ...c, la: Date.now() })) } catch { /* fără stocare: se pierde doar precompletarea */ }
  window.dispatchEvent(new CustomEvent(EVENIMENT))
}
// citește și șterge cererea (o singură dată); mai veche de 2 minute = ignorată (ex. un tab redeschis a doua zi)
export function preiaCerere(acum = Date.now()): CerereRezervare | null {
  let t: string | null = null
  try { t = sessionStorage.getItem(CHEIE); sessionStorage.removeItem(CHEIE) } catch { return null }
  return valideaza(t, acum)
}
export function valideaza(t: string | null, acum: number): CerereRezervare | null {
  if (!t) return null
  try {
    const c = JSON.parse(t) as CerereRezervare
    if (!c || typeof c.aptId !== 'string' || !c.aptId || !ISO.test(c.checkin) || !ISO.test(c.checkout) || c.checkout <= c.checkin) return null
    if (!(acum - Number(c.la) < 120000)) return null
    // mutările: în ordine, strict între check-in și check-out, altfel ignorate (rămâne rezervarea simplă)
    let prev = c.checkin
    const mutari = Array.isArray(c.mutari) && c.mutari.every(m => { const ok = m && typeof m.aptId === 'string' && !!m.aptId && ISO.test(m.de) && m.de > prev && m.de < c.checkout; if (ok) prev = m.de; return ok }) ? c.mutari.map(m => ({ aptId: m.aptId, de: m.de })) : undefined
    return { ...c, pret: String(c.pret || ''), moneda: c.moneda || 'RON', mutari }
  } catch { return null }
}
// prețul total pentru câmpul „Preț” din panou: rotunjit la 2 zecimale, gol când e 0
export const pretTotal = (n: number) => n > 0 && isFinite(n) ? String(Math.round(n * 100) / 100) : ''

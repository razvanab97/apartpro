// Datele de acces programate pe linkul rezervării (Update 380, cerut direct: „să putem selecta - nu la majoritate, doar la
// cele pe care le luăm personal - o oră de la care oaspetele are acces în link; înainte de asta, când apasă pe link, să intre
// pe o pagină care să-i scrie: rezervarea dumneavoastră este activă la locația X, din data D până la data D, N persoane,
// datele de acces vi se afișează în 5 ore / 7 ore / 10 ore / dimineața la 7”).
// Ora se ține în setari acces_de_la_<rezervare> (ISO). Fără ea, linkul merge ca până acum. Pur (testat).

export const cheieAcces = (rezId: string) => `acces_de_la_${rezId}`
export const TZ = 'Europe/Bucharest'
// ceasul de acum (separat, ca randarea să nu cheme direct Date.now)
export const acumMs = () => Date.now()

// momentul (UTC) pentru o zi + oră din România (ține cont de ora de vară / iarnă)
export function oraRomania(zi: string, hhmm: string): Date {
  const [y, m, d] = zi.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number)
  const ghici = Date.UTC(y, m - 1, d, h, mi)
  const dif = (t: number) => {   // cât arată ceasul din România față de UTC, la momentul t
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]))
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t
  }
  let t = ghici - dif(ghici)
  t = ghici - dif(t)
  return new Date(t)
}
export const ziRomania = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: TZ })
const plusZi = (zi: string, n: number) => { const d = new Date(zi + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

// accesul e încă blocat? (ora în viitor)
export const accesBlocat = (deLa: string | null | undefined, acum = Date.now()) => !!deLa && !isNaN(Date.parse(deLa)) && Date.parse(deLa) > acum

// butoanele rapide din fila WhatsApp: peste 5 / 7 / 10 ore (rotunjit la 5 minute), dimineața la 07:00
export type Prezet = { k: string; text: string; la: string }
export function prezeturi(acum: Date, checkin?: string | null): Prezet[] {
  const r5 = (t: number) => new Date(Math.ceil(t / 300_000) * 300_000).toISOString()
  const out: Prezet[] = [5, 7, 10].map(h => ({ k: `h${h}`, text: `peste ${h} ore`, la: r5(acum.getTime() + h * 3600_000) }))
  // „dimineața la 7”: următoarea 07:00; dacă check-in-ul e mai târziu, 07:00 în ziua check-in-ului
  const azi = ziRomania(acum)
  let zi = oraRomania(azi, '07:00').getTime() > acum.getTime() ? azi : plusZi(azi, 1)
  if (checkin && checkin > zi) zi = checkin
  out.push({ k: 'dim7', text: zi === plusZi(azi, 1) ? 'mâine la 07:00' : zi === azi ? 'azi la 07:00' : `${zi.slice(8, 10)}.${zi.slice(5, 7)} la 07:00`, la: oraRomania(zi, '07:00').toISOString() })
  return out
}

// „14 dec., 07:00” / „Dec 14, 07:00”
export function candText(la: string, l: 'ro' | 'en' = 'ro') {
  return new Date(la).toLocaleString(l === 'en' ? 'en-GB' : 'ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ })
}
// cât mai e: „4 h 35 min” / „2 zile 3 h”; sub un minut: „câteva secunde”
export function ramas(ms: number, l: 'ro' | 'en' = 'ro'): string {
  if (ms < 60_000) return l === 'en' ? 'a few seconds' : 'câteva secunde'
  const min = Math.ceil(ms / 60_000), z = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60
  if (l === 'en') return [z && `${z} day${z > 1 ? 's' : ''}`, h && `${h} h`, !z && m && `${m} min`].filter(Boolean).join(' ')
  return [z && `${z} ${z > 1 ? 'zile' : 'zi'}`, h && `${h} h`, !z && m && `${m} min`].filter(Boolean).join(' ')
}

// cerut direct: „să scrie: datele devin disponibile mâine sau astăzi sau în 12 ore, în 14 ore”
// ziua: „astăzi, la 18:00” / „mâine, la 07:00” / „pe 16 decembrie, la 07:00”
export function ziText(la: string, acum: number, l: 'ro' | 'en' = 'ro'): string {
  const d = new Date(la), z = ziRomania(d), azi = ziRomania(new Date(acum)), ora = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
  if (z === azi) return l === 'en' ? `today at ${ora}` : `astăzi, la ${ora}`
  if (z === plusZi(azi, 1)) return l === 'en' ? `tomorrow at ${ora}` : `mâine, la ${ora}`
  const zl = d.toLocaleDateString(l === 'en' ? 'en-GB' : 'ro-RO', { day: 'numeric', month: 'long', timeZone: TZ })
  return l === 'en' ? `on ${zl} at ${ora}` : `pe ${zl}, la ${ora}`
}
// cât mai e, rotunjit omenește: „în 12 ore”, „în o oră”, „în 25 de minute”, „în 3 zile”
export function inText(ms: number, l: 'ro' | 'en' = 'ro'): string {
  const min = Math.max(1, Math.ceil(ms / 60_000))
  const de = (n: number) => n % 100 >= 20 || n % 100 === 0 ? 'de ' : ''
  if (min < 60) return l === 'en' ? `in ${min} minute${min > 1 ? 's' : ''}` : min === 1 ? 'într-un minut' : `în ${min} ${de(min)}minute`
  const h = Math.round(min / 60)
  if (h < 48) return l === 'en' ? `in ${h} hour${h > 1 ? 's' : ''}` : h === 1 ? 'într-o oră' : `în ${h} ${de(h)}ore`
  const z = Math.round(h / 24)
  return l === 'en' ? `in ${z} days` : `în ${z} ${de(z)}zile`
}
// adresa locației fără numărul apartamentului (cerut direct: „locația exactă, dar fără numărul apartamentului, doar locația”):
// scoate „ap. 12”, „apartament 3”, „apt 5”, „et. 2”, „etaj 4”, „sc. B”, „interfon 12”, „camera 3”
export function adresaFaraAp(s: string): string {
  return String(s || '')
    .replace(/[,;]?\s*\b(ap(art(ament(ul)?)?)?|apt|et(aj(ul)?)?|sc(ara)?|interfon|cam(era)?|room|flat|floor|unit)\b\.?\s*(nr\.?\s*)?[A-Za-z]?\d*[A-Za-z]?\b/gi, '')
    .replace(/\s*,\s*,+/g, ',').replace(/\s{2,}/g, ' ').replace(/^[\s,;·-]+|[\s,;·-]+$/g, '').trim()
}

// Istoricul linkului de check-in (/c/<rezervare>) - Update 376, cerut direct: „să vedem un istoric pe baza linkului pe care
// îl trimitem oaspeților pentru fișa de cazare și informațiile de acces: când a apăsat prima dată și ultima oară pe link, ca să
// ne dăm seama dacă a ajuns, dacă a completat și în ce stadiu ar putea fi - în principal pentru cei care nu ajung”.
// Deschiderea se notează din pagina oaspetelui (JavaScript), nu la randarea pe server - previzualizarea linkului făcută de
// WhatsApp / Facebook nu rulează JavaScript, deci nu se numără. Pur (testat): tipuri, dispozitivul, stadiul estimat.

export type EtapaVizita = 'fisa' | 'fisa_scurta' | 'acces' | 'mesaj' | 'asteptare'
export type TipVizita = 'deschidere' | 'reincarcare' | 'revenire' | 'dupa_fisa'
export type EvenimentVizita = { la: string; etapa: EtapaVizita | string; disp: string; tip: TipVizita | string }
// wifi_prima_la / wifi_ultima_la: prima / ultima copiere a numelui sau parolei Wi-Fi (Update 379) - lipsesc până la migrare
export type Vizite = { prima_la: string; ultima_la: string; nr: number; acces_prima_la: string | null; acces_ultima_la: string | null; wifi_prima_la?: string | null; wifi_ultima_la?: string | null; evenimente: EvenimentVizita[] }

export const ETAPE: EtapaVizita[] = ['fisa', 'fisa_scurta', 'acces', 'mesaj', 'asteptare']
export const TIPURI: TipVizita[] = ['deschidere', 'reincarcare', 'revenire', 'dupa_fisa']

// Update 379 (cerut direct: „să vedem în istoric momentul în care un oaspete copiază adresa de Wi-Fi și parola - de aici
// rezultă că a ajuns la locație”): ce a copiat de pe pagina cu datele de acces. Copierea NU e o deschidere (nu crește „nr”);
// în istoric e un eveniment cu tip „copiat_<ce>”.
export type CeCopiat = 'wifi' | 'parola_wifi' | 'cod'
export const COPIERI: CeCopiat[] = ['wifi', 'parola_wifi', 'cod']
export const tipCopiere = (ce: CeCopiat) => `copiat_${ce}`
export const eCopiere = (tip: string) => /^copiat_/.test(String(tip || ''))
const fd = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
// rândul din „Acces rapid” -> ce fel de dată e (după etichetă): parola Wi-Fi / numele Wi-Fi / un cod de acces; altceva = null
export function ceCopiatDinAcces(a: { ro?: string; en?: string; cod?: boolean }): CeCopiat | null {
  const et = fd(`${a.ro || ''} ${a.en || ''}`), wifi = /wi[\s-]?fi|wlan|internet|retea|network|ssid/.test(et)
  if (wifi && /parol|password|pass\b|cheie|key/.test(et)) return 'parola_wifi'
  if (wifi) return 'wifi'
  if (/^\s*(parola|password)(\s+(parola|password))?\s*$/.test(et)) return 'parola_wifi'
  if (a.cod || /\bcod|\bcode|\bpin\b|locker|interfon|\busa\b|door|keybox|cutie/.test(et)) return 'cod'
  return null
}

// doar tipul aparatului (fără alte date): „iPhone”, „Android”, „Windows” … - ajută să deosebești, de ex., când ai deschis tu linkul
export function dispozitivDinUA(ua: string): string {
  const u = String(ua || '')
  const sist = /iPad/i.test(u) ? 'iPad' : /iPhone|iPod/i.test(u) ? 'iPhone' : /Android/i.test(u) ? 'Android' : /Windows/i.test(u) ? 'Windows' : /Macintosh|Mac OS X/i.test(u) ? 'Mac' : /Linux/i.test(u) ? 'Linux' : 'alt aparat'
  const app = /WhatsApp/i.test(u) ? ' · WhatsApp' : /FBAN|FBAV|Instagram/i.test(u) ? ' · Facebook' : ''
  return sist + app
}
// roboții care totuși rulează JavaScript (rar) nu se numără
export const eRobot = (ua: string) => !/^Mozilla\//.test(String(ua || '')) || /bot|crawl|spider|slurp|preview|facebookexternalhit|HeadlessChrome|Lighthouse/i.test(String(ua || ''))

export const ETAPA_TEXT: Record<string, string> = { fisa: 'fișa de cazare', fisa_scurta: 'fișa scurtă', acces: 'datele de acces', mesaj: 'mesajul „vi le trimitem pe WhatsApp”', asteptare: 'pagina de așteptare (datele de acces încă neactivate)' }
export const TIP_TEXT: Record<string, string> = { deschidere: 'a deschis linkul', reincarcare: 'a reîncărcat pagina', revenire: 'a revenit pe pagină', dupa_fisa: 'a trimis fișa',
  copiat_wifi: 'a copiat numele rețelei Wi-Fi', copiat_parola_wifi: 'a copiat parola Wi-Fi', copiat_cod: 'a copiat codul de acces' }

// stadiul estimat, pentru panoul rezervării
export type Stadiu = { cod: 'nedeschis' | 'deschis_fara_fisa' | 'fisa_fara_acces' | 'acces' | 'acces_whatsapp' | 'wifi'; text: string; ton: 'rau' | 'atentie' | 'bun' | 'neutru' }
export function stadiu(v: Vizite | null, o: { completata: boolean; faraFisa: boolean; checkin?: string | null; azi: string }): Stadiu {
  const aSosit = !!o.checkin && o.checkin <= o.azi
  if (!v || !v.nr) return { cod: 'nedeschis', text: aSosit ? 'Nu a deschis linkul — și check-in-ul e azi sau a trecut' : 'Nu a deschis linkul încă', ton: aSosit ? 'rau' : 'neutru' }
  // a copiat Wi-Fi-ul: de obicei îl copiază când e deja în apartament
  if (v.wifi_prima_la) return { cod: 'wifi', text: 'Probabil a ajuns — a copiat datele Wi-Fi', ton: 'bun' }
  if (v.acces_prima_la) return { cod: 'acces', text: 'A văzut datele de acces', ton: 'bun' }
  // locația fără ghid online: după fișă pagina îi spune doar că datele de acces vin pe WhatsApp
  if (v.evenimente.some(e => e.etapa === 'mesaj')) return { cod: 'acces_whatsapp', text: o.completata ? 'Fișa e completată — pagina îi spune că datele de acces vin pe WhatsApp (locația nu are ghid online)' : 'A deschis linkul — pagina îi spune că datele de acces vin pe WhatsApp', ton: o.completata ? 'bun' : 'atentie' }
  if (o.completata) return { cod: 'fisa_fara_acces', text: 'Fișa e completată, dar n-a mai deschis pagina cu datele de acces', ton: 'atentie' }
  if (o.faraFisa) return { cod: 'deschis_fara_fisa', text: 'A deschis linkul (acces fără fișă) — încă n-a văzut datele de acces', ton: 'atentie' }
  return { cod: 'deschis_fara_fisa', text: 'A deschis linkul, dar n-a completat fișa', ton: aSosit ? 'rau' : 'atentie' }
}

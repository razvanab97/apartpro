// Luna facturată, ca cheie YYYY-MM (Update 392, raportat direct: o captură Urbica „Cheltuiala august 2026 … Plată cheltuieli
// 14 decembrie 2026” a fost salvată ca factură NOUĂ „Alte”, deși factura din august era deja în sistem, de plată — trebuia
// doar marcată plătită; „NU MAI ÎNCURCA, mai ales dacă scrie și luna în screenshot”). Cu luna: aceeași sumă în altă lună =
// altă factură, aceeași lună + aceeași sumă la același apartament = aceeași factură. Pur (testat).
const LUNI: [RegExp, number][] = [
  [/^ian/, 1], [/^feb/, 2], [/^mar(?!t)|^martie/, 3], [/^apr/, 4], [/^mai/, 5], [/^iun/, 6], [/^iul/, 7], [/^aug/, 8], [/^sep/, 9], [/^oct/, 10], [/^noi|^nov/, 11], [/^dec/, 12],
]
const fara = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// „Cheltuiala august 2026”, „Septembrie 2026”, „aug. 2026”, „luna 08.2026” / „08/2026” → 2026-08; intervale de zile
// („14.10.2026 - 13.11.2026”) → null (nu e o lună clară)
export function lunaDin(text?: string | null): string | null {
  const t = fara(String(text || ''))
  if (!t.trim()) return null
  if (/\d{1,2}[./]\d{1,2}[./]\d{4}\s*[-–]\s*\d{1,2}[./]\d{1,2}[./]\d{4}/.test(t)) return null
  const gasite = new Set<string>()
  for (const m of t.matchAll(/\b([a-z]{3,10})\.?\s+(20\d\d)\b/g)) {
    const l = LUNI.find(([re]) => re.test(m[1]))
    if (l && (m[1].length <= 4 || /^(ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie|january|february|march|april|may|june|july|september|october|november|december)$/.test(m[1])))
      gasite.add(`${m[2]}-${String(l[1]).padStart(2, '0')}`)
  }
  for (const m of t.matchAll(/(?<![\d./])(0?[1-9]|1[0-2])[./](20\d\d)\b/g)) gasite.add(`${m[2]}-${m[1].padStart(2, '0')}`)
  return gasite.size === 1 ? [...gasite][0] : null
}
// luna salvată pe un rând din Cheltuieli: nota „Factură … | August 2026”
export const lunaRand = (r: { nota?: string | null }) => lunaDin(String(r.nota || '').split('|').slice(1).join(' '))
export const numeLuna = (l: string | null) => {
  if (!l) return ''
  const n = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'][Number(l.slice(5, 7)) - 1]
  return n ? `${n} ${l.slice(0, 4)}` : ''
}
// aceeași factură? sumă egală (±0,01) și, dacă ambele au lună, aceeași lună
export const aceeasiSumaSiLuna = (valoare: number, luna: string | null, r: { valoare: number | string; nota?: string | null }) => {
  if (Math.abs(Number(r.valoare) - valoare) >= 0.01) return false
  const lr = lunaRand(r)
  return !(luna && lr && luna !== lr)
}
// furnizorul nu s-a citit („Alte”, „Necunoscut”, gol) → îl luăm din ultima factură a apartamentului din aceeași categorie
export const furnizorNecitit = (f?: string | null) => !String(f || '').trim() || /^(alte?|alta( cheltuiala)?|necunoscut|nespecificat|\?|-)$/i.test(fara(String(f)).trim())
// dovada de plată din rândurile tabelului citite din captură (Update 393: modelul de citire vedea rândul „Plată cheltuieli cu
// CI … 14 decembrie 2026 … 501,78”, dar nu bifa singur „dovadă de plată” - acum decide codul): un rând care începe cu
// Plată / Plata / Achitat / Încasare / Chitanță, cu aceeași valoare (±0,01) → plătită, cu data rândului
export type RandTabel = { descriere?: string | null; data?: string | null; valoare?: number | string | null }
const LUNA_NR: Record<string, number> = { ianuarie: 1, februarie: 2, martie: 3, aprilie: 4, mai: 5, iunie: 6, iulie: 7, august: 8, septembrie: 9, octombrie: 10, noiembrie: 11, decembrie: 12 }
export function dataIso(t?: string | null): string | null {
  const s = fara(String(t || '')).trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d\d)\b/.exec(s)
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = /\b(\d{1,2})\s+([a-z]+)\.?\s+(20\d\d)\b/.exec(s)
  const l = m ? LUNA_NR[m[2]] || Object.entries(LUNA_NR).find(([k]) => m![2].length >= 3 && k.startsWith(m![2]))?.[1] : undefined
  return m && l ? `${m[3]}-${String(l).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}
const sumaNr = (v: unknown) => { if (typeof v === 'number') return v; const t = String(v ?? '').replace(/[^\d.,-]/g, ''); const n = parseFloat(t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')); return isFinite(n) ? n : NaN }
export function dovadaPlata(randuri: unknown, suma: number): { data_plata: string | null } | null {
  if (!Array.isArray(randuri) || !(suma > 0)) return null
  const r = (randuri as RandTabel[]).find(x => x && /^\s*(pl[aă]t[aăi]|achitat|[iî]ncasare|chitan[tț][aă])/i.test(String(x.descriere || '')) && Math.abs(sumaNr(x.valoare) - suma) < 0.01)
  return r ? { data_plata: dataIso(r.data) } : null
}

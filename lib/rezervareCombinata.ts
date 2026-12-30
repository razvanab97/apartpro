// Rezervare combinată (Update 396, cerut direct: „4-7.01 HD02, 7-23.01 NT9, total 2800 RON — sistemul împarte suma pe zile,
// în confirmare apare suma totală și cele 2 apartamente cu cele 2 date, iar în calendar sunt ocupate exact zilele din rezervare”).
// Un client, același sejur, mutat dintr-un apartament în altul: câte o rezervare pe apartament (doar pe nopțile lui),
// suma totală împărțită proporțional cu nopțile, iar legătura dintre ele rămâne în observații:
// „🔗 Combinată CB-ABH-123 · total 2800 RON: HD02 04.01–07.01 + NT9 07.01–23.01”.
export type SegmentC = { aptId: string; checkin: string; checkout: string }
const ISO = /^\d{4}-\d{2}-\d{2}$/
const zi = (iso: string) => Date.parse(iso + 'T12:00:00Z')
export const noptiSeg = (ci: string, co: string) => Math.round((zi(co) - zi(ci)) / 864e5)

// total împărțit pe nopți (același preț pe noapte), în bani, ca suma părților să fie EXACT totalul
export function imparteTotal(total: number, nopti: number[]): number[] {
  const n = nopti.reduce((s, x) => s + x, 0)
  if (!(total > 0) || !n) return nopti.map(() => 0)
  const bani = Math.round(total * 100)
  const brut = nopti.map(x => bani * x / n), jos = brut.map(Math.floor)
  let rest = bani - jos.reduce((s, x) => s + x, 0)
  // restul de bani la segmentele cu cea mai mare parte zecimală (la egalitate: primele)
  const ord = brut.map((b, i) => ({ i, f: b - jos[i] })).sort((a, b) => b.f - a.f || a.i - b.i)
  for (const { i } of ord) { if (rest <= 0) break; jos[i]++; rest-- }
  return jos.map(x => x / 100)
}

// segmentele trebuie să fie lipite (check-out-ul unuia = check-in-ul următorului), cu cel puțin o noapte fiecare
export function verificaSegmente(s: SegmentC[]): string | null {
  if (s.length < 2) return 'O rezervare combinată are cel puțin 2 apartamente'
  for (let i = 0; i < s.length; i++) {
    const x = s[i]
    if (!x.aptId) return `Alege apartamentul pentru partea ${i + 1}`
    if (!ISO.test(x.checkin) || !ISO.test(x.checkout) || isNaN(zi(x.checkin)) || isNaN(zi(x.checkout))) return `Date invalide la partea ${i + 1}`
    if (x.checkout <= x.checkin) return `Partea ${i + 1}: check-out-ul trebuie să fie după check-in`
    if (i && x.checkin !== s[i - 1].checkout) return `Partea ${i + 1} trebuie să înceapă exact în ziua în care se termină partea ${i} (${s[i - 1].checkout})`
    if (i && x.aptId === s[i - 1].aptId) return `Partea ${i + 1} e în același apartament ca partea ${i} — alege alt apartament`
  }
  return null
}

const zz = (iso: string) => iso.split('-').reverse().slice(0, 2).join('.')
const curat = (v: string) => String(v || '').replace(/[:|+]/g, ' ').replace(/\s+/g, ' ').trim()
// eticheta din observații; „cod” = CB-ABH-N (numărul primei rezervări)
export function notaCombinata(cod: string, total: number, moneda: string, parti: { eticheta: string; checkin: string; checkout: string }[]) {
  return `🔗 Combinată ${cod}${total > 0 ? ` · total ${Math.round(total * 100) / 100} ${moneda || 'RON'}` : ''}: ${parti.map(p => `${curat(p.eticheta)} ${zz(p.checkin)}–${zz(p.checkout)}`).join(' + ')}`
}
export function combinataDin(obs?: string | null) {
  const m = /🔗 Combinată (CB-[\w-]+)(?: · total ([\d.]+) ([A-Z]{3}))?:\s*([^|]+)/.exec(obs || '')
  return m ? { cod: m[1], total: m[2] ? Number(m[2]) : 0, moneda: m[3] || 'RON', parti: m[4].trim() } : null
}

// din punctele de mutare (Calendar: „din ziua X în apartamentul Y”) -> segmentele complete
export function segmenteDinMutari(aptId: string, checkin: string, checkout: string, mutari: { aptId: string; de: string }[]): SegmentC[] {
  const pct = [{ aptId, de: checkin }, ...mutari]
  return pct.map((p, i) => ({ aptId: p.aptId, checkin: p.de, checkout: i < pct.length - 1 ? pct[i + 1].de : checkout }))
}

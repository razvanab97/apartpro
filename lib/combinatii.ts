// Variante combinate pentru o perioadă (Update 320, cerut direct: „când selectăm date și avem 2 apartamente care s-ar putea
// combina, ex. 11-18 o locație și 18-30 altă locație, să ne arate și aceste variante”).
// Noapte ocupată: rezervare (check-in <= zi < check-out) sau blocare (de_la <= zi <= pana_la). Nopțile = [checkin, checkout).
export type AptC = { id: string; nota?: string; nume?: string }
export type Segment = { apt: AptC; de: string; pana: string; nopti: number }   // pana = ziua plecării din acel apartament
export type Varianta = { segmente: Segment[]; mutari: number; flexibil?: { de: string; pana: string } }

const plus = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export function nopti(ci: string, co: string) { const out: string[] = []; for (let z = ci; z < co && out.length < 400; z = plus(z, 1)) out.push(z); return out }

export function liberPeNopti(apts: AptC[], rez: { apartament_id: string; data_checkin: string; data_checkout: string }[], blocari: { apt: string; de_la: string; pana_la: string }[], zile: string[]) {
  const m: Record<string, boolean[]> = {}
  for (const a of apts) {
    const r = rez.filter(x => x.apartament_id === a.id), b = blocari.filter(x => x.apt === a.id)
    m[a.id] = zile.map(z => !r.some(x => x.data_checkin <= z && z < x.data_checkout) && !b.some(x => x.de_la <= z && z <= x.pana_la))
  }
  return m
}

// variantele cu 2 apartamente (o singură mutare); dacă nu există, lanțul cu 3 (două mutări), ales lacom (cea mai lungă rămânere)
export function variante(apts: AptC[], liber: Record<string, boolean[]>, zile: string[], max = 6): Varianta[] {
  const n = zile.length
  if (n < 2) return []
  const zi = (i: number) => i < n ? zile[i] : plus(zile[n - 1], 1)
  const intreg = (id: string) => liber[id].every(Boolean)
  // pref[id][i] = câte nopți libere la rând de la început; suf[id][i] = liber de la i până la final
  const pref: Record<string, number> = {}, sufDe: Record<string, number> = {}
  for (const a of apts) { const l = liber[a.id]; let p = 0; while (p < n && l[p]) p++; pref[a.id] = p; let s = n; while (s > 0 && l[s - 1]) s--; sufDe[a.id] = s }
  const doi: Varianta[] = []
  for (const A of apts) for (const B of apts) {
    if (A.id === B.id || intreg(A.id) || intreg(B.id)) continue
    // mutarea se poate face în orice zi s cu sufDe[B] <= s <= pref[A], 1 <= s <= n-1
    const sMin = Math.max(1, sufDe[B.id]), sMax = Math.min(n - 1, pref[A.id])
    if (sMin > sMax) continue
    const s = sMax   // cât mai mult în primul apartament
    doi.push({ mutari: 1, segmente: [{ apt: A, de: zi(0), pana: zi(s), nopti: s }, { apt: B, de: zi(s), pana: zi(n), nopti: n - s }],
      ...(sMin < sMax ? { flexibil: { de: zi(sMin), pana: zi(sMax) } } : {}) })
  }
  // cele mai echilibrate / naturale întâi: segment minim cât mai mare, apoi mutare flexibilă
  doi.sort((x, y) => Math.min(y.segmente[0].nopti, y.segmente[1].nopti) - Math.min(x.segmente[0].nopti, x.segmente[1].nopti) || (y.flexibil ? 1 : 0) - (x.flexibil ? 1 : 0))
  // un singur rând per pereche neordonată + per apartament de start, ca să nu umple lista cu același lucru
  const vazut = new Set<string>(), rez2: Varianta[] = []
  for (const v of doi) { const k = v.segmente.map(s => s.apt.id).join('>'); if (vazut.has(k)) continue; vazut.add(k); rez2.push(v); if (rez2.length >= max) break }
  if (rez2.length) return rez2
  // trei apartamente: lacom - la fiecare pas apartamentul care ține cel mai mult de acolo
  const lant: Segment[] = []
  let i = 0, folosit = ''
  while (i < n && lant.length < 3) {
    let best: AptC | null = null, bestLen = 0
    for (const a of apts) { if (a.id === folosit) continue; let k = i; while (k < n && liber[a.id][k]) k++; if (k - i > bestLen) { bestLen = k - i; best = a } }
    if (!best) break
    lant.push({ apt: best, de: zi(i), pana: zi(i + bestLen), nopti: bestLen }); i += bestLen; folosit = best.id
  }
  return i >= n && lant.length === 3 ? [{ mutari: 2, segmente: lant }] : []
}

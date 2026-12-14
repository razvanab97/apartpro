// Totaluri de plăți în Asistent (Update 391, cerut direct: „am adăugat astăzi mai multe plăți; când îl întreb să-mi dea
// totalul să-mi dea totalul, dacă îi zic per apartament să-mi dea per apartament și așa mai departe”). Înainte, modelul
// căuta după SCADENȚĂ (cauta_facturi, max. 20 de rânduri) și aduna singur — la „ce s-a plătit azi” găsea doar factura cu
// scadența azi. Acum sumele le calculează codul: perioada după ziua plății / scadență / adăugare, grupate cum se cere. Pur (testat).
import { ETICHETA_CATEGORIE, ePlatita } from '@/lib/facturiPlata'

export const UTILITATI = ['asociatie', 'eon_curent', 'eon_gaz', 'eon_duo', 'internet', 'salubris']
export type Grupare = 'total' | 'apartament' | 'categorie' | 'furnizor' | 'zi'
export type Dupa = 'plata' | 'scadenta' | 'adaugare'
export type RandTotal = { id: string; apartament_id: string | null; categorie: string; descriere: string | null; valoare: number | string; status: string
  data: string; data_scadenta?: string | null; data_plata?: string | null; created_at?: string | null; apartament?: Apt | Apt[] | null }
type Apt = { nota?: string | null; nume?: string | null }

const r2 = (n: number) => Math.round(n * 100) / 100
const aziRo = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
const aptDe = (r: RandTotal) => { const a = Array.isArray(r.apartament) ? r.apartament[0] : r.apartament; return a?.nota || a?.nume || '' }
// „Urbica — URBICA” → Urbica; „Diferență Urbica — A1883” → Urbica; fără descriere → eticheta categoriei
export const furnizorDe = (r: RandTotal) => String(r.descriere || '').split('—')[0].replace(/^\s*diferen[țţt][aă]\s+/i, '').trim() || ETICHETA_CATEGORIE[r.categorie] || r.categorie
// ziua după care se filtrează rândul
export function ziua(r: RandTotal, dupa: Dupa): string {
  if (dupa === 'plata') return String(r.data_plata || '').slice(0, 10)
  if (dupa === 'adaugare') return r.created_at ? aziRo(new Date(r.created_at)) : ''
  return String(r.data_scadenta || r.data || '').slice(0, 10)
}

export type Filtru = { dupa: Dupa; de_la: string; pana_la: string; status: 'platite' | 'de_plata' | 'toate'; categorii?: string[] | null; apartament_id?: string | null; text?: string | null }
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export function filtreaza(rows: RandTotal[], f: Filtru): RandTotal[] {
  const t = norm(String(f.text || '').trim())
  return rows.filter(r => {
    const z = ziua(r, f.dupa)
    if (!z || z < f.de_la || z > f.pana_la) return false
    if (f.status === 'platite' && !ePlatita(r.status)) return false
    if (f.status === 'de_plata' && ePlatita(r.status)) return false
    if (f.categorii?.length && !f.categorii.includes(r.categorie)) return false
    if (f.apartament_id && r.apartament_id !== f.apartament_id) return false
    if (t && !norm(`${r.descriere || ''} ${ETICHETA_CATEGORIE[r.categorie] || r.categorie}`).includes(t)) return false
    return Number(r.valoare) > 0
  })
}

const cheie = (r: RandTotal, g: Grupare, dupa: Dupa) => g === 'apartament' ? (aptDe(r) || 'fără apartament') : g === 'categorie' ? (ETICHETA_CATEGORIE[r.categorie] || r.categorie)
  : g === 'furnizor' ? furnizorDe(r) : g === 'zi' ? ziua(r, dupa) : 'Total'
export function grupeaza(rows: RandTotal[], g: Grupare, dupa: Dupa) {
  const m = new Map<string, RandTotal[]>()
  for (const r of rows) { const k = cheie(r, g, dupa); m.set(k, [...(m.get(k) || []), r]) }
  const grupuri = [...m.entries()].map(([k, l]) => ({
    grup: k, numar: l.length, total_lei: r2(l.reduce((s, r) => s + Number(r.valoare), 0)),
    plati: l.map(r => `${aptDe(r) ? aptDe(r) + ' · ' : ''}${furnizorDe(r)} (${ETICHETA_CATEGORIE[r.categorie] || r.categorie}) — ${r2(Number(r.valoare)).toLocaleString('ro-RO')} lei`),
  }))
  grupuri.sort((a, b) => g === 'zi' ? a.grup.localeCompare(b.grup) : b.total_lei - a.total_lei || a.grup.localeCompare(b.grup))
  return { numar: rows.length, total_lei: r2(rows.reduce((s, r) => s + Number(r.valoare), 0)), grupuri }
}

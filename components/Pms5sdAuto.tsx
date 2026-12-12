'use client'
import { useEffect } from 'react'
import { CHEI_BLOCARE } from '@/lib/mentenanta'
import { CHEIE_TARIFE } from '@/lib/tarife'

// 5starDesk PMS Connect - trimiterea AUTOMATĂ spre 5starDesk după o schimbare făcută în apartpro (Update 327): o scriere în
// rezervări / blocări / mentenanțe care schimbă disponibilitatea -> disponibilitatea; în Setare prețuri sau Apartamente -> și
// prețurile + minimul de nopți. Ascultă „observator:scriere” (lib/supabase) și trimite o singură dată după 8 s de liniște, la
// /api/pms-5stardesk/sync (acolo se verifică modul REAL, tokenul și se calculează totul din bază). În modul TEST nu se trimite.
// Optimizare CPU (Update 375): la rezervări contează DOAR câmpurile care schimbă disponibilitatea (o rezervare nouă / ștearsă,
// apartamentul, datele, statusul, „nealocat”) - telefonul, notele, plata, factura nu mai pornesc trimiterea; serverul trimite
// doar diferențele (apartamentele și zilele schimbate, inclusiv apartamentul vechi la mutare - lib/pms5sdDiferente).
export const CAMPURI_DISP = ['apartament_id', 'data_checkin', 'data_checkout', 'status_rezervare', 'camera_semnalata']
type Scriere = { tabel?: string; op?: string; cheie?: string; campuri?: string[]; valori?: Record<string, unknown>; filtru?: Record<string, string> }
// ultima stare de disponibilitate salvată din acest tab, per rezervare (expiră după 2 minute: între timp altcineva o poate schimba)
const ULTIMA_MS = 120000
export function schimbaDisponibilitatea(d: Scriere, ultima: Map<string, { sig: string; la: number }>, acum = Date.now()): boolean {
  if (d.tabel === 'setari') return CHEI_BLOCARE.includes(String(d.cheie))
  if (d.tabel !== 'rezervari') return false
  // ștergerea nu are corp; adăugarea are mereu datele; la modificare / salvare - doar dacă atinge câmpurile de disponibilitate
  if (d.op === 'stergere' || d.op === 'adaugare') return true
  const atinse = (d.campuri || []).filter(c => CAMPURI_DISP.includes(c))
  if (!atinse.length) return false
  // salvarea automată a ferestrei rezervării trimite tot rândul: dacă apartamentul / datele / statusul sunt identice cu ce
  // am salvat adineauri pentru aceeași rezervare, nu s-a schimbat disponibilitatea
  const id = /^eq\.([0-9a-f-]{36})$/i.exec(String(d.filtru?.id || ''))?.[1], v = d.valori || {}
  if (!id || atinse.some(c => !(c in v))) return true
  const sig = JSON.stringify(atinse.sort().map(c => [c, v[c] ?? null])), u = ultima.get(id)
  ultima.set(id, { sig, la: acum })
  for (const [k, x] of ultima) if (acum - x.la > ULTIMA_MS) ultima.delete(k)
  return !(u && u.sig === sig && acum - u.la <= ULTIMA_MS)
}
const PAUZE_REINCERCARE = [30000, 60000, 120000, 240000]   // ocupat / eroare de rețea: max. 4 reîncercări, apoi se oprește

export default function Pms5sdAuto() {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null, preturi = false, complet = false, sursa = new Set<string>(), incercari = 0, inZbor = false
    const ultima = new Map<string, { sig: string; la: number }>()
    const programeaza = (ms: number) => { if (t) clearTimeout(t); t = setTimeout(trimite, ms) }
    const trimite = async () => {
      t = null
      if (inZbor) { programeaza(3000); return }   // fără cereri suprapuse din același tab
      // „complet” doar când serverul o cere (ex. reconcilierea de noapte a găsit lacătul ocupat)
      const corp = { ce: { disp: true, preturi, restrictii: preturi }, sursa: [...sursa].join(', ').slice(0, 60), mod: complet ? 'complet' : 'diferente' }
      preturi = false; complet = false; sursa = new Set()
      const repune = () => { preturi = preturi || corp.ce.preturi; complet = complet || corp.mod === 'complet'; corp.sursa.split(', ').forEach(s => s && sursa.add(s)) }
      const reincearca = () => { repune(); if (incercari < PAUZE_REINCERCARE.length) programeaza(PAUZE_REINCERCARE[incercari++]) }
      inZbor = true
      try {
        const r = await fetch('/api/pms-5stardesk/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corp) }).then(x => x.json())
        // rezultatul, pentru cine vrea să-l arate (Calendar → Prețuri, Update 328)
        window.dispatchEvent(new CustomEvent('pms5sd:rezultat', { detail: r }))
        if (r?.sarit === 'altă trimitere e în curs') reincearca()
        else {
          incercari = 0
          // între timp a apărut altă schimbare (notată de server): încă o rulare, curând
          if (r?.reluare) { preturi = preturi || !!r.reluare.preturi; complet = complet || !!r.reluare.complet; sursa.add('reluare'); if (!t) programeaza(5000) }
        }
      } catch { reincearca() }
      finally { inZbor = false }
    }
    const onScriere = (e: Event) => {
      const d = (e as CustomEvent).detail || {}
      if (!d.ok) return
      const disp = schimbaDisponibilitatea(d, ultima)
      const pr = d.tabel === 'apartamente' || (d.tabel === 'setari' && d.cheie === CHEIE_TARIFE)
      if (!disp && !pr) return
      if (pr) preturi = true
      sursa.add(d.tabel === 'setari' ? d.cheie : d.tabel)
      incercari = 0
      programeaza(8000)
    }
    window.addEventListener('observator:scriere', onScriere)
    return () => { window.removeEventListener('observator:scriere', onScriere); if (t) clearTimeout(t) }
  }, [])
  return null
}

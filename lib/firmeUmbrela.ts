'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

// Rezervările „pe firmă, cu alt oaspete principal” (Update 348): firma stă în setari client_factura_<id> (umbrela: true),
// iar numele rezervării e al oaspetelui. Ca firma să se vadă și în calendar / listă (cerut direct), citim o singură dată
// toate rezervările-umbrelă: { idRezervare: denumireFirmă }. Se reîncarcă la „rezervari:modificate”.
export async function citesteFirmeUmbrela(): Promise<Record<string, string>> {
  const { data, error } = await supabase.from('setari').select('cheie,valoare').like('cheie', 'client_factura_%').like('valoare', '%"umbrela":true%').limit(2000)
  if (error) return {}
  const out: Record<string, string> = {}
  for (const s of data || []) {
    try { const v = JSON.parse(s.valoare || '{}'); const f = String(v?.firma || '').trim(); if (v?.umbrela && f) out[String(s.cheie).slice('client_factura_'.length)] = f } catch {}
  }
  return out
}

// `dep` = orice valoare care se schimbă când pagina își reîncarcă rezervările (ex. lista), ca să recitim și firmele
export function useFirmeUmbrela(dep?: unknown): Record<string, string> {
  const [m, setM] = useState<Record<string, string>>({})
  useEffect(() => {
    let viu = true
    const f = () => { citesteFirmeUmbrela().then(x => { if (viu) setM(x) }) }
    f(); window.addEventListener('rezervari:modificate', f)
    return () => { viu = false; window.removeEventListener('rezervari:modificate', f) }
  }, [dep])
  return m
}

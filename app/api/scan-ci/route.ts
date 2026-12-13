import { NextRequest, NextResponse } from 'next/server'
import { citesteAct } from '@/lib/citireAct'

// Citirea unui act de identitate din poză (Calendar, „Scanează”, fișa oaspetelui). Update 383: totul trece prin
// lib/citireAct (poza îndreptată și clarificată, 2-3 citiri, verificare cu MRZ / cifre de control, fără valori ghicite).
// Răspunsul păstrează câmpurile de până acum; în plus: avertismente (de verificat), necitite, data nașterii.
export const maxDuration = 60

export async function POST(req: NextRequest) {
  try {
    const { base64Data, depanare, model } = await req.json()
    if (!base64Data) return NextResponse.json({ success: false, error: 'No image' }, { status: 400 })
    // depanare: ce a văzut fiecare pas (doar despre poza trimisă în aceeași cerere) - pentru probe
    const a = await citesteAct(String(base64Data), { depanare: depanare === true, model: depanare === true && /^(gpt|o)[\w.-]{1,30}$/.test(String(model || '')) ? String(model) : undefined })
    if (a.eroare) return NextResponse.json({ success: false, error: a.eroare })
    if (!a.este_act) return NextResponse.json({ success: false, error: 'Poza nu pare un act de identitate' })
    return NextResponse.json({
      success: true,
      tip_act: a.tip_act, nume: a.nume, cnp: a.cnp,
      // „verificat” = trece cifra de control (și, când există, zona MRZ) - un CNP nesigur nu se mai trimite deloc
      cnp_verificat: !!a.cnp, serie: a.serie, numar: a.numar, numar_verificat: a.verificat.numar === 'mrz',
      tara: a.tara, judet: a.judet, localitate: a.localitate, strada: a.strada, data_nasterii: a.data_nasterii,
      telefon: '', verificat: a.verificat, avertismente: a.avertismente, necitite: a.necitite, citiri: a.citiri, ...(a.depanare ? { depanare: a.depanare } : {}),
    })
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 200 })
  }
}

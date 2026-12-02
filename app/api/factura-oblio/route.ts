import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { cursServer } from '@/lib/cursBnr'

export const dynamic = 'force-dynamic'

// „Emite factură” din formularul rezervarii: trimite rezervarea la ContaFlow, care emite factura in
// Oblio (AB Textile, seria RH, SPV automat - setarile stau in ContaFlow), apoi salveaza aici seria,
// numarul si linkul PDF si marcheaza rezervarea „Facturată”. Secretul nu ajunge niciodata in browser.
// GET = ultima factura din seria RH, citita din Oblio prin ContaFlow (cerut direct: „să apară care e ultima dată când s-a
// facturat - să nu facturăm înapoi de ultima dată facturată, e interzis”). ContaFlow refuza oricum o data mai veche.
// ?lista=1 = toate facturile RH cu suma reala din Oblio (comparatia cu raportul de castiguri Airbnb)
export async function GET(req: NextRequest) {
  const url = process.env.CONTAFLOW_URL
  const secret = process.env.CONTAFLOW_FACTURARE_SECRET
  if (!url || !secret) return NextResponse.json({ error: 'Facturarea nu e configurată (CONTAFLOW_URL / CONTAFLOW_FACTURARE_SECRET)' }, { status: 500 })
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/api/oblio/factura-cazare${req.nextUrl.searchParams.get('lista') ? '?lista=1' : ''}`, { headers: { 'x-apartpro-secret': secret }, cache: 'no-store' })
    const out = await res.json().catch(() => ({ error: `ContaFlow a răspuns ${res.status}` }))
    return NextResponse.json(out, { status: res.ok ? 200 : (res.status >= 400 ? res.status : 502) })
  } catch (e) {
    return NextResponse.json({ error: 'ContaFlow nu răspunde: ' + (e instanceof Error ? e.message : '') }, { status: 502 })
  }
}

export async function POST(req: NextRequest) {
  const { rezervareId, dataEmitere, client } = await req.json().catch(() => ({}))
  if (!rezervareId) return NextResponse.json({ error: 'Lipsește rezervarea' }, { status: 400 })

  const url = process.env.CONTAFLOW_URL
  const secret = process.env.CONTAFLOW_FACTURARE_SECRET
  if (!url || !secret) return NextResponse.json({ error: 'Facturarea nu e configurată (CONTAFLOW_URL / CONTAFLOW_FACTURARE_SECRET)' }, { status: 500 })

  const { data: r, error } = await supabase.from('rezervari')
    .select('*, apartament:apartamente(nume,nota)').eq('id', rezervareId).single()
  if (error || !r) return NextResponse.json({ error: error?.message || 'Rezervare negăsită' }, { status: 404 })
  if (r.factura_numar) {
    return NextResponse.json({ serie: r.factura_serie, numar: r.factura_numar, link: r.factura_link, dejaEmisa: true })
  }
  if (r.status_rezervare === 'anulata') return NextResponse.json({ error: 'Rezervarea e anulată' }, { status: 400 })
  // factura emisă deja din proformă (Transformă în factură, altă firmă / serie) -> nu emitem și RH (venit dublat)
  const { data: pf } = await supabase.from('setari').select('valoare').eq('cheie', `proforme_${r.id}`).maybeSingle()
  let dinProf: any = null; try { const v = JSON.parse(pf?.valoare || '[]'); if (Array.isArray(v)) dinProf = v.find((x: any) => x?.factura?.numar) } catch {}
  if (dinProf) return NextResponse.json({ error: `Rezervarea are deja factura ${dinProf.factura.serie} ${dinProf.factura.numar}, emisă din proforma ${dinProf.serie} ${dinProf.numar} (${dinProf.firma}). Stornează-o în Oblio dacă vrei alta.` }, { status: 400 })

  // domiciliul real al clientului (cerut pentru SPV) + data emiterii alese in fereastra rezervarii; se pastreaza la
  // rezervare (setari client_factura_<id>), ca sa nu le mai scrii a doua oara
  const cl = { tara: String(client?.tara || '').trim(), judet: String(client?.judet || '').trim(), localitate: String(client?.localitate || '').trim(), adresa: String(client?.adresa || '').trim(), pj: !!client?.pj, cui: String(client?.cui || '').trim(), firma: String(client?.firma || '').trim(), regCom: String(client?.regCom || '').trim(), platitorTva: !!client?.platitorTva }
  const eRo = !cl.tara || /^rom[aâ]nia$/i.test(cl.tara)
  const lipsa = [eRo && !cl.judet && 'județul clientului', !cl.localitate && 'localitatea clientului', !/^\d{4}-\d{2}-\d{2}$/.test(String(dataEmitere || '')) && 'data emiterii', cl.pj && !cl.cui && 'CUI-ul firmei', cl.pj && !cl.firma && 'denumirea firmei'].filter(Boolean)
  if (lipsa.length) return NextResponse.json({ error: `Completează: ${lipsa.join(', ')}` }, { status: 400 })
  await supabase.from('setari').upsert({ cheie: `client_factura_${r.id}`, valoare: JSON.stringify(cl) }, { onConflict: 'cheie' })
  const nopti = Math.max(0, Math.round((new Date(r.data_checkout).getTime() - new Date(r.data_checkin).getTime()) / 86400000))
  // suma de facturat scrisă la rezervare (setari suma_facturare_<id>), altfel totalul rezervării (valoarea brută)
  const { data: sf } = await supabase.from('setari').select('valoare').eq('cheie', `suma_facturare_${r.id}`).maybeSingle()
  const sumaMoneda = Number(sf?.valoare) > 0 ? Number(sf?.valoare) : (Number(r.valoare_bruta) || 0)
  // rezervare in valuta (EUR / USD / GBP): factura se emite in lei, la cursul BNR din data emiterii
  const moneda = String(r.moneda || 'RON').toUpperCase()
  const curs = moneda === 'RON' ? 1 : await cursServer(moneda, String(dataEmitere))
  if (!curs) return NextResponse.json({ error: `Nu am găsit cursul BNR pentru ${moneda} — încearcă din nou` }, { status: 502 })
  const sumaFacturare = Math.round(sumaMoneda * curs * 100) / 100
  // dupa o stornare, factura noua are alta cheie de idempotenta in Oblio (altfel Oblio ar intoarce factura stornata)
  const { data: stD } = await supabase.from('setari').select('valoare').eq('cheie', `stornari_factura_${r.id}`).maybeSingle()
  let reemitere = 0; try { const v = JSON.parse(stD?.valoare || '[]'); if (Array.isArray(v)) reemitere = v.length } catch {}
  let resp: Response
  try {
    resp = await fetch(`${url.replace(/\/$/, '')}/api/oblio/factura-cazare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-apartpro-secret': secret },
      body: JSON.stringify({
        rezervareId: r.id,
        canal: r.canal,
        codRezervare: r.cod_rezervare_platforma,
        numeClient: r.nume_client,
        telefon: r.telefon_client || null,
        email: r.email_client || null,
        apartament: [r.apartament?.nota, r.apartament?.nume].filter(Boolean).join(' '),
        checkin: r.data_checkin,
        checkout: r.data_checkout,
        nopti,
        persoane: r.nr_persoane,
        suma: sumaFacturare,
        dataEmitere,
        reemitere,
        client: { ...cl, tara: eRo ? 'Romania' : cl.tara },
      }),
    })
  } catch (e) {
    return NextResponse.json({ error: 'ContaFlow nu răspunde: ' + (e instanceof Error ? e.message : '') }, { status: 502 })
  }
  const out = await resp.json().catch(() => ({ error: `ContaFlow a răspuns ${resp.status}` }))
  if (!resp.ok || !out.numar) return NextResponse.json({ error: out.error || 'Emiterea a eșuat', ultima: out.ultima || null }, { status: resp.status >= 400 ? resp.status : 502 })

  const { error: errSalv } = await supabase.from('rezervari').update({
    factura_serie: out.serie, factura_numar: out.numar, factura_link: out.link,
    factura_emisa_la: new Date().toISOString(), status_facturare: 'facturata',
  }).eq('id', r.id)
  // Factura e emisa in Oblio chiar daca salvarea aici esueaza - o intoarcem oricum, cu avertisment
  return NextResponse.json({ ...out, avertisment: errSalv ? `Factura s-a emis, dar nu s-a salvat la rezervare: ${errSalv.message}` : null })
}

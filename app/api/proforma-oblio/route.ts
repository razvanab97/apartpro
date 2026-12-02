import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { cursServer } from '@/lib/cursBnr'

export const dynamic = 'force-dynamic'

// Factura PROFORMĂ prin Oblio (cerut direct: „să avem și factura proforma, înainte de factură, acolo unde vrem să facem,
// prin Oblio — să putem selecta firma”). Ca factura: trece prin ContaFlow (acolo e conexiunea Oblio; secretul nu ajunge
// în browser). Firma emitentă se alege (orice firmă din contul Oblio, cu seria ei de proforme); proforma nu e fiscală,
// nu ajunge în SPV și nu schimbă starea de facturare a rezervării. Proformele emise se țin în setari proforme_<id>.
// GET  = firmele din Oblio cu seriile de proformă și cotele de TVA; ?ultima=<CIF> = ultima factură a firmei
// POST = emite proforma pentru rezervare; cu actiune 'platita' / 'factura' + index = pe o proformă deja emisă

const cheie = (id: string) => `proforme_${id}`
function contaflow() {
  const url = process.env.CONTAFLOW_URL, secret = process.env.CONTAFLOW_FACTURARE_SECRET
  return url && secret ? { url: `${url.replace(/\/$/, '')}/api/oblio/proforma-cazare`, secret } : null
}

export async function GET(req: NextRequest) {
  const c = contaflow()
  if (!c) return NextResponse.json({ error: 'Facturarea nu e configurată (CONTAFLOW_URL / CONTAFLOW_FACTURARE_SECRET)' }, { status: 500 })
  // ?ultima=<CIF> = ultima factură a firmei (data minimă la „Transformă în factură”)
  const ultima = String(req.nextUrl.searchParams.get('ultima') || '').replace(/\D/g, '')
  try {
    const res = await fetch(ultima ? `${c.url}?ultima=${ultima}` : c.url, { headers: { 'x-apartpro-secret': c.secret }, cache: 'no-store' })
    const out = await res.json().catch(() => ({ error: `ContaFlow a răspuns ${res.status}` }))
    return NextResponse.json(out, { status: res.ok ? 200 : (res.status >= 400 ? res.status : 502) })
  } catch (e) {
    return NextResponse.json({ error: 'ContaFlow nu răspunde: ' + (e instanceof Error ? e.message : '') }, { status: 502 })
  }
}

async function citesteLista(rezId: string): Promise<any[]> {
  const { data: pr } = await supabase.from('setari').select('valoare').eq('cheie', cheie(rezId)).maybeSingle()
  try { const v = JSON.parse(pr?.valoare || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
const scrieLista = (rezId: string, l: any[]) => supabase.from('setari').upsert({ cheie: cheie(rezId), valoare: JSON.stringify(l) }, { onConflict: 'cheie' })

// pe o proformă deja emisă: „plătită” (doar marcaj la noi) sau „transformă în factură” (factura fiscală prin Oblio, pe baza
// proformei, în seria de facturi aleasă a aceleiași firme; rezervarea devine „Facturată”)
async function peProforma(b: any) {
  const rezId = String(b.rezervareId || ''), i = Number(b.index)
  const lista = await citesteLista(rezId), p = lista[i]
  if (!p) return NextResponse.json({ error: 'Proforma nu mai e în lista rezervării — reîncarcă fereastra' }, { status: 404 })
  if (b.actiune === 'platita') {
    lista[i] = { ...p, platita_la: b.platita ? new Date().toISOString() : null }
    const { error } = await scrieLista(rezId, lista)
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ lista })
  }
  if (p.factura?.numar) return NextResponse.json({ lista, dejaEmisa: true })   // apăsat de două ori: aceeași factură
  const c = contaflow()
  if (!c) return NextResponse.json({ error: 'Facturarea nu e configurată (CONTAFLOW_URL / CONTAFLOW_FACTURARE_SECRET)' }, { status: 500 })
  const { data: r } = await supabase.from('rezervari').select('id,factura_serie,factura_numar,status_rezervare').eq('id', rezId).single()
  if (!r) return NextResponse.json({ error: 'Rezervare negăsită' }, { status: 404 })
  if (r.factura_numar) return NextResponse.json({ error: `Rezervarea are deja factura ${r.factura_serie} ${r.factura_numar} — o a doua factură ar dubla venitul` }, { status: 400 })
  if (lista.some((x, j) => j !== i && x.factura?.numar)) { const x = lista.find((y, j) => j !== i && y.factura?.numar); return NextResponse.json({ error: `Rezervarea are deja factura ${x.factura.serie} ${x.factura.numar} (din proforma ${x.serie} ${x.numar})` }, { status: 400 }) }
  let resp: Response
  try {
    resp = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-apartpro-secret': c.secret },
      body: JSON.stringify({ actiune: 'factura', cif: p.cif, serieFactura: b.serieFactura, dataEmitere: b.dataEmitere, proforma: { serie: p.serie, numar: p.numar } }) })
  } catch (e) { return NextResponse.json({ error: 'ContaFlow nu răspunde: ' + (e instanceof Error ? e.message : '') }, { status: 502 }) }
  const out = await resp.json().catch(() => ({ error: `ContaFlow a răspuns ${resp.status}` }))
  if (!resp.ok || !out.numar) return NextResponse.json({ error: out.error || 'Emiterea facturii a eșuat' }, { status: resp.status >= 400 ? resp.status : 502 })
  lista[i] = { ...p, factura: { serie: out.serie, numar: out.numar, link: out.link || null, data: out.data, la: new Date().toISOString() }, platita_la: p.platita_la || null }
  const { error: e1 } = await scrieLista(rezId, lista)
  const { error: e2 } = await supabase.from('rezervari').update({ status_facturare: 'facturata' }).setHeader('x-sursa', 'proforma').eq('id', rezId)
  const err = e1 || e2
  return NextResponse.json({ lista, factura: lista[i].factura, avertisment: err ? `Factura s-a emis în Oblio, dar nu s-a salvat complet la rezervare: ${err.message}` : null })
}

export async function POST(req: NextRequest) {
  const corp = await req.json().catch(() => ({}))
  if (corp?.actiune === 'platita' || corp?.actiune === 'factura') return peProforma(corp)
  const { rezervareId, cif, serie, tva, dataEmitere, client, suma } = corp
  if (!rezervareId) return NextResponse.json({ error: 'Salvează întâi rezervarea' }, { status: 400 })
  const c = contaflow()
  if (!c) return NextResponse.json({ error: 'Facturarea nu e configurată (CONTAFLOW_URL / CONTAFLOW_FACTURARE_SECRET)' }, { status: 500 })

  const { data: r, error } = await supabase.from('rezervari').select('*, apartament:apartamente(nume,nota)').eq('id', rezervareId).single()
  if (error || !r) return NextResponse.json({ error: error?.message || 'Rezervare negăsită' }, { status: 404 })
  if (r.status_rezervare === 'anulata') return NextResponse.json({ error: 'Rezervarea e anulată' }, { status: 400 })

  const azi = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(dataEmitere || '')) ? String(dataEmitere) : azi
  // suma: cea scrisă în fereastră (Sumă de facturat), altfel cea salvată, altfel totalul rezervării - ca la factură
  const { data: sf } = await supabase.from('setari').select('valoare').eq('cheie', `suma_facturare_${r.id}`).maybeSingle()
  const sumaMoneda = Number(suma) > 0 ? Number(suma) : Number(sf?.valoare) > 0 ? Number(sf?.valoare) : (Number(r.valoare_bruta) || 0)
  const moneda = String(r.moneda || 'RON').toUpperCase()
  // proforma se emite în lei, la cursul BNR (la o dată din viitor - cursul de azi)
  const curs = moneda === 'RON' ? 1 : await cursServer(moneda, data > azi ? azi : data)
  if (!curs) return NextResponse.json({ error: `Nu am găsit cursul BNR pentru ${moneda} — încearcă din nou` }, { status: 502 })
  const sumaLei = Math.round(sumaMoneda * curs * 100) / 100
  if (!(sumaLei > 0)) return NextResponse.json({ error: 'Rezervarea nu are sumă — completează totalul sau „Sumă de facturat”' }, { status: 400 })

  const lista = await citesteLista(r.id)
  const nopti = Math.max(0, Math.round((new Date(r.data_checkout).getTime() - new Date(r.data_checkin).getTime()) / 86400000))
  const cl = client && typeof client === 'object' ? client : {}

  let resp: Response
  try {
    resp = await fetch(c.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-apartpro-secret': c.secret },
      body: JSON.stringify({
        rezervareId: r.id, index: lista.length, cif, serie, tva,
        numeClient: r.nume_client, telefon: r.telefon_client || null, email: r.email_client || null,
        apartament: [r.apartament?.nota, r.apartament?.nume].filter(Boolean).join(' '),
        checkin: r.data_checkin, checkout: r.data_checkout, nopti, persoane: r.nr_persoane,
        canal: r.canal, codRezervare: r.cod_rezervare_platforma || null,
        suma: sumaLei, dataEmitere: data,
        client: { tara: cl.tara, judet: cl.judet, localitate: cl.localitate, adresa: cl.adresa, pj: !!cl.pj, cui: cl.cui, firma: cl.firma, regCom: cl.regCom, platitorTva: !!cl.platitorTva },
      }),
    })
  } catch (e) {
    return NextResponse.json({ error: 'ContaFlow nu răspunde: ' + (e instanceof Error ? e.message : '') }, { status: 502 })
  }
  const out = await resp.json().catch(() => ({ error: `ContaFlow a răspuns ${resp.status}` }))
  if (!resp.ok || !out.numar) return NextResponse.json({ error: out.error || 'Emiterea proformei a eșuat' }, { status: resp.status >= 400 ? resp.status : 502 })

  const nou = { serie: out.serie, numar: out.numar, link: out.link || null, firma: out.firma, cif: out.cif, tva: out.tva, data, suma: sumaLei, client: cl.pj && cl.firma ? cl.firma : r.nume_client, la: new Date().toISOString() }
  const { error: errS } = await supabase.from('setari').upsert({ cheie: cheie(r.id), valoare: JSON.stringify([...lista, nou]) }, { onConflict: 'cheie' })
  // proforma e emisă în Oblio chiar dacă salvarea aici eșuează - o întoarcem oricum, cu avertisment
  return NextResponse.json({ ...nou, avertisment: errS ? `Proforma s-a emis, dar nu s-a salvat la rezervare: ${errS.message}` : null })
}

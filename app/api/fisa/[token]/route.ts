import { NextRequest, NextResponse } from 'next/server'
import { curataFisa, valideazaFisa } from '@/lib/fisaCazare'
import { rezervareDinToken, salveazaFisa, salveazaFacturaPJ, salveazaFacturaPF, completeazaScurt, noteazaVizita, noteazaCopiere } from '@/lib/fisaCazareServer'
import { ETAPE, TIPURI, COPIERI, eRobot, dispozitivDinUA } from '@/lib/fisaVizite'
import { GET as firmaAnaf } from '@/app/api/firma/route'
import { POST as scanCi } from '@/app/api/scan-ci/route'

// Fișa de cazare de pe linkul personal al rezervării (/c/<token>): salvarea fișei și scanarea actului.
// Scanarea trece prin linkul rezervării (nu direct prin /api/scan-ci), ca pe adresa oaspeților să nu fie deschisă
// citirea AI pentru oricine.

export const dynamic = 'force-dynamic'
export const maxDuration = 60   // scanarea actului (lib/citireAct): 2-3 citiri AI
const fara = { 'Cache-Control': 'no-store' }
const incercari = new Map<string, number[]>()
function prea(token: string) {   // anti-abuz: 12 cereri / 10 min pe link
  const t = Date.now(), l = (incercari.get(token) || []).filter(x => t - x < 600_000)
  l.push(t); incercari.set(token, l); return l.length > 12
}
const vizite = new Map<string, number[]>()
function preaVizite(token: string) {   // deschiderile: max. 30 / 10 min pe link (reîncărcări în buclă nu umplu istoricul)
  const t = Date.now(), l = (vizite.get(token) || []).filter(x => t - x < 600_000)
  l.push(t); vizite.set(token, l); return l.length > 30
}

const copieri = new Map<string, number[]>()
function preaCopieri(token: string) {
  const t = Date.now(), l = (copieri.get(token) || []).filter(x => t - x < 600_000)
  l.push(t); copieri.set(token, l); return l.length > 20
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const rez = await rezervareDinToken(token)
  if (!rez) return NextResponse.json({ ok: false, eroare: 'Link invalid sau expirat' }, { status: 404, headers: fara })
  const corp = await req.json().catch(() => ({}))
  // Update 376: o deschidere a linkului (din pagină, cu JavaScript) - limita ei separată, ca să nu consume încercările fișei
  if (corp?.vizita && typeof corp.vizita === 'object') {
    const ua = req.headers.get('user-agent') || ''
    const etapa = ETAPE.includes(corp.vizita.etapa) ? corp.vizita.etapa : null, tip = TIPURI.includes(corp.vizita.tip) ? corp.vizita.tip : 'deschidere'
    if (!etapa || eRobot(ua) || preaVizite(token)) return NextResponse.json({ ok: true, notat: false }, { headers: fara })
    const e = await noteazaVizita(rez.id, etapa, tip, dispozitivDinUA(ua))
    return NextResponse.json({ ok: true, notat: !e }, { headers: fara })
  }
  // Update 379: oaspetele a copiat Wi-Fi-ul / parola / codul de pe pagina cu datele de acces - limita ei separată (20 / 10 min)
  if (corp?.copiere && typeof corp.copiere === 'object') {
    const ua = req.headers.get('user-agent') || ''
    const ce = COPIERI.includes(corp.copiere.ce) ? corp.copiere.ce : null
    if (!ce || eRobot(ua) || preaCopieri(token)) return NextResponse.json({ ok: true, notat: false }, { headers: fara })
    const e = await noteazaCopiere(rez.id, ce, dispozitivDinUA(ua))
    return NextResponse.json({ ok: true, notat: !e }, { headers: fara })
  }
  if (prea(token)) return NextResponse.json({ ok: false, eroare: 'Prea multe încercări — reîncercați în câteva minute' }, { status: 429, headers: fara })

  if (corp?.scan?.base64Data) {
    if (String(corp.scan.base64Data).length > 9_000_000) return NextResponse.json({ ok: false, eroare: 'Poza e prea mare' }, { headers: fara })
    const r = await scanCi(new NextRequest(req.url, { method: 'POST', body: JSON.stringify({ base64Data: corp.scan.base64Data, mimeType: corp.scan.mimeType }) }))
    const d = await r.json().catch(() => ({}))
    if (!d?.success) return NextResponse.json({ ok: false, eroare: 'Nu am putut citi actul — completați manual' }, { headers: fara })
    const { raw, telefon, ...rest } = d
    return NextResponse.json({ ok: true, act: rest }, { headers: fara })
  }

  // factură pe firmă: datele firmei după CUI (ANAF), prin linkul rezervării (/api/firma nu e deschis pe adresa oaspeților)
  if (typeof corp?.cui === 'string') {
    const u = new URL('/api/firma', req.url); u.searchParams.set('cui', corp.cui.slice(0, 20))
    const r = await firmaAnaf(new NextRequest(u))
    const d = await r.json().catch(() => ({}))
    if (!r.ok) return NextResponse.json({ ok: false, eroare: d?.error || 'Căutarea a eșuat' }, { headers: fara })
    return NextResponse.json({ ok: true, firma: d }, { headers: fara })
  }

  // fișa scurtă (datele din buletin le avem deja, Update 371): doar scopul, ce mai trebuie și acordul
  if (corp?.scurt && typeof corp.scurt === 'object') {
    const r = await completeazaScurt(rez.id, corp.scurt)
    return NextResponse.json(r, { status: r.ok ? 200 : r.campuri ? 400 : 409, headers: fara })
  }

  const f = curataFisa(corp?.fisa)
  const e = valideazaFisa(f)
  if (Object.keys(e).length) return NextResponse.json({ ok: false, eroare: 'Fișa nu e completă', campuri: Object.keys(e) }, { status: 400, headers: fara })
  const err = await salveazaFisa(rez.id, f)
  if (err) return NextResponse.json({ ok: false, eroare: 'Nu am putut salva fișa — scrieți-ne pe WhatsApp' }, { status: 500, headers: fara })
  if (f.pj) await salveazaFacturaPJ(rez.id, f).catch(() => null)
  else await salveazaFacturaPF(rez.id, f).catch(() => null)
  return NextResponse.json({ ok: true }, { headers: fara })
}

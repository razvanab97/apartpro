'use client'
import { useEffect, useState } from 'react'
import { ziText, inText } from '@/lib/accesProgramat'

// Pagina oaspetelui înainte de ora la care se activează datele de acces (Update 380, lib/accesProgramat): rezervarea
// (locația, perioada, persoanele) + în cât timp apar datele de acces. Codurile NU sunt pe pagină - serverul trimite
// ghidul abia după ora setată; la ora respectivă pagina se reîncarcă singură.
const CSS = `
.aa{--ink:#D1D0CB;--dim:#a9a89f;--faint:#7d7a70;--acc:#ff6600;--panel:rgba(20,16,12,.62);--panel2:rgba(28,22,16,.82);--line:rgba(209,208,203,.16);--line2:rgba(209,208,203,.24);
  --disp:"Anton",Impact,"Arial Narrow",sans-serif;--body:"Quicksand","Nunito","Segoe UI",system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace;
  position:fixed;inset:0;overflow-y:auto;-webkit-overflow-scrolling:touch;isolation:isolate;color:var(--ink);font-family:var(--body);font-size:16px;line-height:1.6;background:#120d0a;color-scheme:dark;-webkit-font-smoothing:antialiased}
.aa *{box-sizing:border-box}
.aa-bg{position:fixed;inset:-24px;z-index:-2;background:#120d0a center/cover no-repeat;filter:blur(20px) brightness(.45) saturate(1.1);transform:scale(1.1)}
.aa-veil{position:fixed;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(10,8,6,.5) 0%,rgba(10,8,6,.86) 40%,rgba(10,8,6,.94) 100%)}
.aa-wrap{max-width:560px;margin:0 auto;padding:28px 18px calc(48px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:22px}
.aa-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.aa-brand{font-weight:700;font-size:13px;letter-spacing:.22em;text-transform:uppercase;color:var(--dim)}
.aa-brand b{color:var(--acc)}
.aa-lang{display:inline-flex;padding:3px;border-radius:50px;border:1px solid var(--line);background:var(--panel)}
.aa-lang button{border:0;background:transparent;color:var(--dim);font:700 12px/1 var(--body);letter-spacing:.08em;padding:7px 12px;border-radius:50px;cursor:pointer}
.aa-lang button[aria-pressed="true"]{background:var(--acc);color:#fff}
.aa-ok{display:inline-flex;align-self:center;align-items:center;gap:8px;padding:7px 14px;border-radius:50px;background:rgba(30,190,87,.14);border:1px solid rgba(30,190,87,.4);color:#5fe08f;font-weight:700;font-size:13px;letter-spacing:.06em;text-transform:uppercase}
.aa h1{margin:0;text-align:center;font-family:var(--disp);font-weight:400;font-size:clamp(36px,10vw,60px);line-height:1;letter-spacing:.01em;text-wrap:balance}
.aa-hi{margin:-8px 0 0;text-align:center;color:var(--dim);font-weight:600}
.aa-card{border:1px solid var(--line2);background:var(--panel2);border-radius:22px;padding:6px 18px;backdrop-filter:blur(8px)}
.aa-row{display:grid;grid-template-columns:96px minmax(0,1fr);gap:4px 14px;padding:12px 0;border-top:1px solid var(--line)}
.aa-row:first-child{border-top:0}
.aa-k{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);padding-top:2px}
.aa-v{font-weight:700;overflow-wrap:anywhere}
.aa-v small{display:block;font-weight:600;color:var(--dim);font-size:13.5px}
.aa-time{text-align:center;border:1px solid rgba(255,102,0,.45);background:linear-gradient(180deg,rgba(255,102,0,.16),rgba(255,102,0,.06));border-radius:22px;padding:20px 18px}
.aa-time p{margin:0;color:var(--dim);font-weight:600}
.aa-cnt{margin:8px 0 6px;font-family:var(--disp);font-size:clamp(40px,12vw,64px);line-height:1;color:#fff;letter-spacing:.02em;font-variant-numeric:tabular-nums}
.aa-zi{font-weight:700;font-size:18px;color:var(--acc)}
.aa-loc{display:flex;gap:12px;align-items:flex-start;border:1px solid var(--line2);background:var(--panel);border-radius:22px;padding:16px 18px}
.aa-loc .pin{font-size:20px;line-height:1.3}
.aa-loc b{display:block;font-size:17px;color:var(--ink)}
.aa-loc span{display:block;color:var(--dim);font-weight:600;overflow-wrap:anywhere}
.aa-note{margin:0;text-align:center;color:var(--faint);font-size:14px;text-wrap:pretty}
.aa-wa{align-self:center;display:inline-flex;align-items:center;gap:8px;padding:11px 20px;border-radius:50px;background:#1ebe57;color:#fff;font-weight:700;text-decoration:none}
`
type P = { acumServer: number; deLa: string; locatie: string; adresa: string; prenume: string; checkin: string; checkout: string; ore: [string, string]; persoane: number | null; telefon: string; fundal: string }
const zi = (d: string, l: 'ro' | 'en') => new Date(d + 'T12:00:00Z').toLocaleDateString(l === 'en' ? 'en-GB' : 'ro-RO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

export default function AccesAsteptare({ acumServer, deLa, locatie, adresa, prenume, checkin, checkout, ore, persoane, telefon, fundal }: P) {
  const [l, setL] = useState<'ro' | 'en'>('ro')
  // ora serverului la randare: textul („în 12 ore”, „mâine, la 07:00”) e pe pagină și înainte de JavaScript
  const [acum, setAcum] = useState<number>(acumServer)
  // limba aleasă în ghid (după hidratare, ca HTML-ul serverului să rămână în română)
  useEffect(() => { const id = setTimeout(() => { try { if (localStorage.getItem('ghid-limba') === 'en') setL('en') } catch {} }, 0); return () => clearTimeout(id) }, [])
  useEffect(() => {
    const t = () => { const n = Date.now(); setAcum(n); if (n >= Date.parse(deLa)) location.reload() }
    const t0 = setTimeout(t, 0), id = setInterval(t, 15_000)
    // înapoi pe tab după mult timp: verifică imediat
    const v = () => { if (document.visibilityState === 'visible') t() }
    document.addEventListener('visibilitychange', v)
    return () => { clearTimeout(t0); clearInterval(id); document.removeEventListener('visibilitychange', v) }
  }, [deLa])
  const alege = (x: 'ro' | 'en') => { setL(x); try { localStorage.setItem('ghid-limba', x) } catch {} }
  const T = (ro: string, en: string) => l === 'en' ? en : ro
  const tel = telefon.replace(/[^0-9]/g, ''), n = Number(persoane) || 0
  return (
    <div className="aa" lang={l} data-acces-asteptare>
      <style>{CSS}</style>
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Quicksand:wght@500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap" />
      <div className="aa-bg" style={{ backgroundImage: fundal ? `url("${fundal}")` : undefined }} />
      <div className="aa-veil" />
      <div className="aa-wrap">
        <div className="aa-top">
          <span className="aa-brand"><b>AB</b> HOMES · IAȘI</span>
          <div className="aa-lang" role="group" aria-label="Limba / Language">
            <button type="button" aria-pressed={l === 'ro'} onClick={() => alege('ro')}>RO</button>
            <button type="button" aria-pressed={l === 'en'} onClick={() => alege('en')}>EN</button>
          </div>
        </div>
        <span className="aa-ok">✓ {T('Rezervare activă', 'Booking confirmed')}</span>
        <h1>{T('Rezervarea dumneavoastră este activă', 'Your booking is active')}</h1>
        {prenume && <p className="aa-hi">{T(`Bun venit, ${prenume}!`, `Welcome, ${prenume}!`)}</p>}
        <div className="aa-time" data-aa-timp>
          <p>{T('Datele de acces (intrarea, codul, Wi-Fi-ul) devin disponibile în acest link', 'Your access details (entry, code, Wi-Fi) become available on this link')}</p>
          <div className="aa-cnt" data-aa-ramas>{inText(Date.parse(deLa) - acum, l)}</div>
          <div className="aa-zi" data-aa-zi>{ziText(deLa, acum, l)}</div>
        </div>
        <div className="aa-card">
          <div className="aa-row"><span className="aa-k">Check-in</span><span className="aa-v">{zi(checkin, l)}<small>{T(`de la ${ore[0]}`, `from ${ore[0]}`)}</small></span></div>
          <div className="aa-row"><span className="aa-k">Check-out</span><span className="aa-v">{zi(checkout, l)}<small>{T(`până la ${ore[1]}`, `until ${ore[1]}`)}</small></span></div>
          {n > 0 && <div className="aa-row"><span className="aa-k">{T('Oaspeți', 'Guests')}</span><span className="aa-v">{n} {T(n === 1 ? 'persoană' : 'persoane', n === 1 ? 'guest' : 'guests')}</span></div>}
        </div>
        <p className="aa-note">{T('Reveniți pe acest link atunci — pagina se actualizează singură. Pentru orice întrebare, scrieți-ne pe WhatsApp.', 'Come back to this link then — the page updates by itself. For any question, message us on WhatsApp.')}</p>
        {tel && <a className="aa-wa" href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer">WhatsApp · {telefon}</a>}
        {/* jos: apartamentul și locația (fără numărul apartamentului - cerut direct) */}
        <div className="aa-loc" data-aa-locatie>
          <span className="pin" aria-hidden>📍</span>
          <div><b>{locatie}</b>{adresa && <span data-aa-adresa>{adresa}</span>}</div>
        </div>
      </div>
    </div>
  )
}

// Verificări periodice (polling) mai ieftine (optimizare CPU, Update 375): fiecare citire din browser trece prin domeniul
// aplicației (/api/supa), deci și tabul uitat deschis în fundal consuma cereri. Aici:
//  - cât tabul e ascuns NU se verifică nimic; la revenire (sau focus) se verifică IMEDIAT, apoi se reia ritmul;
//  - fără cereri suprapuse (o verificare lentă nu pornește alta peste ea);
//  - opțional, ritmul se rărește (×2, până la `maxMs`) cât timp `fn` întoarce `false` (= nimic nou) și revine la `ms` la
//    prima schimbare (orice altă valoare decât `false`).
// Întoarce funcția de oprire (pentru cleanup-ul din useEffect). Fără ferestre (SSR / teste) nu face nimic.
export function verificaPeriodic(fn: () => unknown, ms: number, o: { maxMs?: number; laPornire?: boolean } = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let t: ReturnType<typeof setTimeout> | null = null, oprit = false, inZbor = false, ritm = ms, ultima = 0
  const maxMs = Math.max(ms, o.maxMs || ms)
  const ascuns = () => document.visibilityState === 'hidden'
  const programeaza = () => { if (t) clearTimeout(t); t = oprit || ascuns() ? null : setTimeout(ruleaza, ritm) }
  async function ruleaza() {
    t = null
    if (oprit || ascuns()) return
    if (inZbor) { programeaza(); return }
    inZbor = true; ultima = Date.now()
    try { const r = await fn(); ritm = r === false ? Math.min(maxMs, ritm * 2) : ms } catch { /* următoarea verificare reîncearcă */ }
    finally { inZbor = false; programeaza() }
  }
  // tab redevenit vizibil: imediat, la ritmul de bază. Focus pe fereastră (fără să fi fost ascunsă): doar dacă verificarea
  // a rămas în urmă (timerele din fundal sunt încetinite de browser), ca un clic între ferestre să nu ceară date de fiecare dată
  const laRevenire = (e: Event) => {
    if (ascuns()) { if (t) { clearTimeout(t); t = null }; return }
    if (e.type === 'focus' && Date.now() - ultima < ritm) return
    ritm = ms
    if (Date.now() - ultima > 1500) void ruleaza(); else programeaza()
  }
  document.addEventListener('visibilitychange', laRevenire)
  window.addEventListener('focus', laRevenire)
  if (o.laPornire) void ruleaza(); else programeaza()
  return () => { oprit = true; if (t) clearTimeout(t); document.removeEventListener('visibilitychange', laRevenire); window.removeEventListener('focus', laRevenire) }
}

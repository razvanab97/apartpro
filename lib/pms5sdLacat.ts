import { supabase } from '@/lib/supabase'

// Lacătul trimiterii automate spre 5starDesk (cron, browser, mai multe dispozitive pot porni simultan).
// Înainte: citire + scriere separate (două cereri pornite în aceeași secundă treceau amândouă). Acum: o SINGURĂ instrucțiune
// UPDATE … WHERE cheie = lacăt AND (liber OR expirat) - Postgres o face atomic (al doilea UPDATE reevaluează condiția după
// primul), deci un singur câștigător. Valoarea = „<ISO>|<id>”, eliberarea doar dacă e încă a noastră; o execuție întreruptă
// (funcția oprită la maxDuration = 60 s) lasă lacătul, care expiră singur după EXPIRA_MS.
// Schimbările care găsesc lacătul ocupat nu se pierd: se notează în „pms5sd_auto_rest”; cine ține lacătul vede la final
// nota mai nouă decât pornirea lui și cere o rulare în plus (o singură dată), iar browserul care a fost refuzat reîncearcă
// oricum de câteva ori, cu pauze tot mai mari. Fiind pe diferențe (lib/pms5sdDiferente), orice rulare ulterioară prinde
// toate schimbările de până atunci, indiferent cine le-a făcut.

export const LACAT = 'pms5sd_auto_lacat'
export const REST = 'pms5sd_auto_rest'
export const EXPIRA_MS = 90000   // > maxDuration (60 s) al rutei: lacătul unei execuții moarte e recuperat după 90 s

export type Rest = { la: string; preturi: boolean; complet?: boolean; sursa: string; brut?: string }
export type Stocare = {
  ia(valoare: string, expiratInainte: string): Promise<boolean>
  elibereaza(valoare: string): Promise<void>
  citesteRest(): Promise<Rest | null>
  scrieRest(r: Rest): Promise<void>
  stergeRest(daca: string): Promise<void>
}

const parseRest = (v: string | null | undefined): Rest | null => { try { const o = JSON.parse(v || 'null'); return o && o.la ? { la: String(o.la), preturi: !!o.preturi, complet: !!o.complet, sursa: String(o.sursa || ''), brut: String(v) } : null } catch { return null } }

export const stocareSupabase: Stocare = {
  async ia(valoare, expiratInainte) {
    // rândul trebuie să existe (prima rulare): inserare fără suprascriere
    await supabase.from('setari').upsert({ cheie: LACAT, valoare: '' }, { onConflict: 'cheie', ignoreDuplicates: true })
    const { data, error } = await supabase.from('setari').update({ valoare }).eq('cheie', LACAT)
      .or(`valoare.is.null,valoare.eq."",valoare.lt."${expiratInainte}"`).select('cheie')
    return !error && (data || []).length === 1
  },
  async elibereaza(valoare) { await supabase.from('setari').update({ valoare: '' }).eq('cheie', LACAT).eq('valoare', valoare) },
  async citesteRest() { const { data } = await supabase.from('setari').select('valoare').eq('cheie', REST).maybeSingle(); return parseRest(data?.valoare) },
  async scrieRest(r) { const o = { la: r.la, preturi: r.preturi, complet: !!r.complet, sursa: r.sursa }; await supabase.from('setari').upsert({ cheie: REST, valoare: JSON.stringify(o) }, { onConflict: 'cheie' }) },
  async stergeRest(daca) { await supabase.from('setari').update({ valoare: '' }).eq('cheie', REST).eq('valoare', daca) },
}

// în memorie: testele locale (PMS_TEST_FARA_JURNAL=1) - aceeași logică, fără scrieri în baza reală
export function stocareMemorie(): Stocare & { stare: { lacat: string; rest: string } } {
  const stare = { lacat: '', rest: '' }
  return {
    stare,
    async ia(valoare, expiratInainte) { if (!stare.lacat || stare.lacat < expiratInainte) { stare.lacat = valoare; return true } return false },
    async elibereaza(valoare) { if (stare.lacat === valoare) stare.lacat = '' },
    async citesteRest() { return parseRest(stare.rest) },
    async scrieRest(r) { const o = { la: r.la, preturi: r.preturi, complet: !!r.complet, sursa: r.sursa }; stare.rest = JSON.stringify(o) },
    async stergeRest(daca) { if (stare.rest === daca) stare.rest = '' },
  }
}

// rulează `fn` sub lacăt; ocupat -> nota de „rest” + { ocupat: true }; la final, o notă apărută între timp -> reluare
export type Reluare = { preturi: boolean; complet: boolean; sursa: string }
export async function subLacat<T>(st: Stocare, ce: { preturi: boolean; complet?: boolean; sursa: string }, fn: () => Promise<T>, acum: () => number = Date.now):
  Promise<{ ocupat: true } | { ocupat: false; r: T; reluare: Reluare | null }> {
  const start = new Date(acum()).toISOString(), eu = `${start}|${Math.random().toString(36).slice(2, 10)}`
  if (!(await st.ia(eu, new Date(acum() - EXPIRA_MS).toISOString()))) {
    // combinăm cu o notă existentă (prețurile cerute de oricare rămân cerute)
    const vechi = await st.citesteRest().catch(() => null)
    await st.scrieRest({ la: new Date(acum()).toISOString(), preturi: ce.preturi || !!vechi?.preturi, complet: !!ce.complet || !!vechi?.complet, sursa: [vechi?.sursa, ce.sursa].filter(Boolean).join(', ').slice(-120) }).catch(() => {})
    return { ocupat: true }
  }
  try {
    const r = await fn()
    const rest = await st.citesteRest().catch(() => null)
    let reluare: Reluare | null = null
    // o notă mai veche decât pornirea e deja acoperită de rularea asta (a citit baza după ea) - în afară de prețurile / trimiterea
    // completă cerute acolo (ex. cron-ul de noapte refuzat), dacă rularea asta nu le-a făcut; o notă mai nouă -> încă o rulare
    if (rest) {
      await st.stergeRest(rest.brut || '').catch(() => {})
      if (rest.la >= start || (rest.preturi && !ce.preturi) || (rest.complet && !ce.complet)) reluare = { preturi: rest.preturi, complet: !!rest.complet && !ce.complet, sursa: rest.sursa }
    }
    return { ocupat: false, r, reluare }
  } finally { await st.elibereaza(eu).catch(() => {}) }
}

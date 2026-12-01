// Adresa arătată oaspeților în confirmări (poză, text copiat, documentul de confirmare) - FĂRĂ numărul apartamentului
// (Update 329, cerut direct: „scoate din confirmare numărul apartamentului și dacă mai este în altă parte”). Numărul
// rămâne în fișa apartamentului și ajunge la oaspete doar prin detaliile de acces din ziua sosirii.
// „Str. Vamasoaia 3, Bl. A-43, Et. 2, Ap. 8” -> „Str. Vamasoaia 3, Bl. A-43, Et. 2”
export function faraNrApartament(adresa: string | null | undefined): string {
  return String(adresa || '')
    .replace(/[\s,;·-]*\b(?:(?:ap|apt|apart|apartament(?:ul)?)\s*\.?\s*)+(?:nr\.?\s*)?\d[\w-]*/gi, '')
    .replace(/\s{2,}/g, ' ').replace(/[\s,;·-]+$/, '').trim()
}

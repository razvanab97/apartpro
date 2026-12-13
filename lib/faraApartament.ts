// Rezervări fără apartament (Update 389, raportat direct: „două rezervări pierdute - una era la N32, mutată la VM07, apoi
// scoasă de pe toate locațiile și a rămas în aer, și încă una pe 31/12; fă o secțiune în calendar unde se vor găsi”).
// Calendarul are câte un rând pe apartament, deci o rezervare neanulată cu apartament_id gol nu apărea nicăieri. Pur (testat).

export type IstoricRand = { la: string; modificari?: Record<string, unknown> | null }
// ultimul apartament pe care a stat rezervarea și când a fost scoasă de pe el (din rezervari_istoric: modificari.apartament_id = [vechi, nou])
export function ultimulApartament(ist: IstoricRand[]): { aptId: string; scoasaLa: string } | null {
  const rand = [...ist].sort((a, b) => Date.parse(b.la) - Date.parse(a.la))
  for (const x of rand) {
    const m = x.modificari?.apartament_id
    if (Array.isArray(m) && m.length === 2 && m[0] && !m[1]) return { aptId: String(m[0]), scoasaLa: x.la }
  }
  return null
}

type R = { id?: string; apartament_id?: string | null; data_checkin: string; data_checkout: string; status_rezervare?: string | null; camera_semnalata?: string | null }
const ziUrm = (d: string) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10) }
// sfârșitul ocupării: rezervarea de zi (check-out = check-in) ocupă ziua ei
const sfarsit = (r: R) => r.data_checkout > r.data_checkin ? r.data_checkout : ziUrm(r.data_checkin)
// apartamentul e liber pe perioada rezervării (fără anulate / NEALOCAT; check-out-ul unuia = check-in-ul altuia nu se suprapune)
export function eLiber(aptId: string, r: R, toate: R[]): boolean {
  const f = sfarsit(r)
  return !toate.some(x => x.id !== r.id && x.apartament_id === aptId && x.status_rezervare !== 'anulata' && x.camera_semnalata !== 'NEALOCAT'
    && x.data_checkin < f && sfarsit(x) > r.data_checkin)
}

/**
 * Storage locations, by the number stored in `entries.entrepot`: the four
 * entrepôts, then the two abris (5 = ABRI 1, 6 = ABRI 2).
 */
export const ENTREPOTS = [1, 2, 3, 4, 5, 6] as const

const FIRST_ABRI = 5

function abriNumber(entrepot: number) {
  return entrepot >= FIRST_ABRI ? entrepot - FIRST_ABRI + 1 : null
}

/**
 * "Entrepôt 3", "ABRI 1": form, filters and Excel column headers.
 */
export function entrepotLabel(entrepot: number) {
  const abri = abriNumber(entrepot)
  return abri ? `ABRI ${abri}` : `Entrepôt ${entrepot}`
}

/**
 * "E3", "ABRI 1": badges and narrow Excel columns.
 */
export function entrepotCode(entrepot: number) {
  const abri = abriNumber(entrepot)
  return abri ? `ABRI ${abri}` : `E${entrepot}`
}

/**
 * "ENTREPOT 3", "ABRI 1": Excel sheet names and block titles.
 */
export function entrepotTitle(entrepot: number) {
  const abri = abriNumber(entrepot)
  return abri ? `ABRI ${abri}` : `ENTREPOT ${entrepot}`
}

/**
 * The location a sheet named like `entrepotTitle` stands for:
 * "ENTREPOT 3" → 3, "ABRI 1" → 5. Null for any other sheet.
 */
export function entrepotFromTitle(title: string) {
  const match = title.match(/(entrepot|abri)\s*(\d+)/i)
  if (!match) return null
  const n = Number(match[2])
  return match[1].toLowerCase() === 'abri' ? FIRST_ABRI + n - 1 : n
}

/**
 * The locations as the pages need them, so labels are written in one place.
 */
export const ENTREPOT_OPTIONS = ENTREPOTS.map((value) => ({
  value,
  label: entrepotLabel(value),
  code: entrepotCode(value),
}))

/**
 * Serial numbers are typed one per unit received: beyond this many units
 * the form does not offer them.
 */
export const MAX_NUMEROS_SERIE = 200

export const STATUTS = ['RÉCEPTIONNÉ', 'ENTRÉE MARCHANDISE', 'RANGÉE'] as const

export const QUAIS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'] as const

export const DEFAULT_DESTINATION = 'Marrakech'

/**
 * Contrôleurs listed in the original Excel validation list, offered as
 * suggestions alongside every value already typed in the app.
 */
export const CONTROLEURS_INITIAUX = [
  'ALOUI',
  'LAHMER',
  'EL AOUZI',
  'KARFAL',
  'BOUDHIR',
  'EL MQADEM',
  'ERACHKLOU',
  'BOUALAM',
  'NASSER',
  'BENAZUN',
  'EL MAOUASY',
  'KEDDAR',
  'BAKKALI',
  'AALIOUATE',
  'SAY',
  'EL BOUKHARI',
  'EREGAL',
  'JBILOU',
  'BENAYAD',
  'EL KHO',
  'BEN DAOUD',
  'ROUEJEL',
  'KOURCHI',
  'MARHOUM',
]

/**
 * Pure-number N° ordre values, as a number. Anything else is NULL, so
 * "2" sorts before "10" even though the column is free text.
 */
export const NUMERO_ORDRE_NUMERIC_SQL =
  "(CASE WHEN numero_ordre ~ '^\\s*[0-9]{1,15}\\s*$' THEN trim(numero_ordre)::bigint END)"

/**
 * Columns the list can be sorted by, mapped to their SQL expressions.
 */
export const SORTABLE_COLUMNS = {
  dateReception: ['date_reception'],
  entrepot: ['entrepot'],
  numeroOrdre: [NUMERO_ORDRE_NUMERIC_SQL, 'numero_ordre'],
  codeArticle: ['code_article'],
  fournisseur: ['fournisseur'],
  numeroMarche: ['numero_marche'],
  qteRecue: ['qte_recue'],
  statut: ['statut'],
  quai: ['quai'],
} as const

export type SortableColumn = keyof typeof SORTABLE_COLUMNS

/**
 * Text columns covered by the list's search box.
 */
export const SEARCH_COLUMNS = [
  'numero_bl',
  'numero_marche',
  'matricule',
  'chauffeur',
  'cne',
  'telephone',
  'code_article',
  'designation',
  'numero_ordre_affectation',
  'numero_livraison_entrante',
  'numero_serie',
] as const

/**
 * Text columns whose past values are offered as suggestions in the form.
 */
export const SUGGESTION_COLUMNS = {
  codeArticle: 'code_article',
  designation: 'designation',
  fournisseur: 'fournisseur',
  numeroMarche: 'numero_marche',
  zoneDest: 'zone_dest',
  controleur: 'controleur',
  depart: 'depart',
  destination: 'destination',
  transporteur: 'transporteur',
} as const

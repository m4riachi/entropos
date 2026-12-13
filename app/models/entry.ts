import { EntrySchema } from '#database/schema'

export default class Entry extends EntrySchema {
  /**
   * Écart réception = Qté reçue − Qté BL. Only meaningful
   * when both quantities are known.
   */
  get ecart(): number | null {
    if (this.qteRecue === null || this.qteBl === null) return null
    return this.qteRecue - this.qteBl
  }

  /**
   * Serial numbers of the units received, at most one per unit. Stored
   * one per line in `numero_serie`.
   */
  get numerosSerie(): string[] {
    return (this.numeroSerie ?? '')
      .split('\n')
      .map((serie) => serie.trim())
      .filter(Boolean)
  }
}

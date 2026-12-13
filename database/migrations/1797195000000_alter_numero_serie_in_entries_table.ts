import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'entries'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      /**
       * Holds one serial number per unit received, one per line, so it
       * can no longer be capped at 255 characters.
       */
      table.text('numero_serie').nullable().alter()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.string('numero_serie', 255).nullable().alter()
    })
  }
}

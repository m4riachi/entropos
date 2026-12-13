import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'entries'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      /**
       * Serial number of the unit received (generators and other
       * equipment tracked one by one).
       */
      table.string('numero_serie', 255).nullable()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('numero_serie')
    })
  }
}

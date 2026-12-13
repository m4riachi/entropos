import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import type { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import Entry from '#models/entry'
import {
  CONTROLEURS_INITIAUX,
  ENTREPOTS,
  NUMERO_ORDRE_NUMERIC_SQL,
  QUAIS,
  STATUTS,
  entrepotCode,
  entrepotLabel,
  entrepotTitle,
} from '#constants/entries'

const NAVY = 'FF1F3864'
const PALE_BLUE = 'FFD9E1F2'
const FICHE_BLUE = 'FF8EA9DB'
const WHITE = 'FFFFFFFF'
const BLACK = 'FF000000'

const thin: Partial<ExcelJS.Border> = { style: 'thin' }
const medium: Partial<ExcelJS.Border> = { style: 'medium' }
const allThin: Partial<ExcelJS.Borders> = { top: thin, left: thin, bottom: thin, right: thin }

function fill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

/**
 * Excel stores dates as local wall-clock values: build a Date whose UTC
 * parts are the calendar day, so it never shifts by a day.
 */
function excelDate(date: DateTime) {
  return new Date(Date.UTC(date.year, date.month - 1, date.day))
}

/**
 * Codes like "200001" are written as numbers, like in the original sheets.
 */
function codeValue(code: string | null) {
  if (!code) return null
  return /^\d{1,15}$/.test(code) ? Number(code) : code
}

/**
 * Official letterhead (from ENTITE.pdf) on top of every sheet: the French
 * block on the left, the emblem in the middle and the Arabic / Tifinagh
 * block on the right. Kept as images so the scripts print exactly as in
 * the PDF whatever fonts the computer has.
 */
const LETTERHEAD_ROWS = 2
/**
 * In the PDF the three blocks span 2127 px for 427 px of height (300 dpi
 * crops). The letterhead keeps that shape and covers 92% of the sheet's
 * width, so it prints at the same relative size on narrow and wide sheets.
 */
const LETTERHEAD_SOURCE = { width: 2127, height: 427 }
const LETTERHEAD_SPAN = 0.92
const LETTERHEAD_PARTS = ['left', 'emblem', 'right'] as const

type LetterheadPart = (typeof LETTERHEAD_PARTS)[number]
type LetterheadFile = { buffer: Buffer; width: number; height: number }
let letterheadFiles: Promise<Record<LetterheadPart, LetterheadFile>> | undefined

function loadLetterhead() {
  letterheadFiles ??= Promise.all(
    LETTERHEAD_PARTS.map(async (part) => {
      const buffer = await readFile(app.makePath('resources/letterhead', `${part}.png`))
      // PNG header: width and height are the big-endian ints at bytes 16 and 20.
      const file = { buffer, width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
      return [part, file] as const
    })
  ).then((parts) => Object.fromEntries(parts) as Record<LetterheadPart, LetterheadFile>)
  return letterheadFiles
}

const letterheadIds = new WeakMap<ExcelJS.Workbook, Record<LetterheadPart, number>>()

/**
 * Draws the letterhead over the first LETTERHEAD_ROWS rows of `ws`,
 * spread across columns `firstCol`–`lastCol` (1-based). Sheet content
 * starts at row LETTERHEAD_ROWS + 1.
 */
async function addLetterhead(
  workbook: ExcelJS.Workbook,
  ws: ExcelJS.Worksheet,
  firstCol: number,
  lastCol: number
) {
  const files = await loadLetterhead()
  let ids = letterheadIds.get(workbook)
  if (!ids) {
    const added = {} as Record<LetterheadPart, number>
    for (const part of LETTERHEAD_PARTS) {
      // exceljs types expect the older global Buffer type.
      const buffer = files[part].buffer as unknown as ExcelJS.Buffer
      added[part] = workbook.addImage({ buffer, extension: 'png' })
    }
    ids = added
    letterheadIds.set(workbook, ids)
  }

  // Column widths in pixels (≈ 7 px per character at Calibri 11).
  const widths: number[] = []
  for (let c = firstCol; c <= lastCol; c++) widths.push((ws.getColumn(c).width ?? 9) * 7)
  const total = widths.reduce((a, b) => a + b, 0)

  /** Fractional, 0-based column position `x` pixels right of firstCol. */
  const colAt = (x: number) => {
    let left = 0
    for (const [i, w] of widths.entries()) {
      if (x < left + w) return firstCol - 1 + i + (x - left) / w
      left += w
    }
    return lastCol
  }

  const span = total * LETTERHEAD_SPAN
  const height = Math.round((span * LETTERHEAD_SOURCE.height) / LETTERHEAD_SOURCE.width)
  const size = (part: LetterheadPart) => ({
    width: Math.round((files[part].width * height) / files[part].height),
    height,
  })
  const start = (total - span) / 2
  const positions: Record<LetterheadPart, number> = {
    left: start,
    emblem: (total - size('emblem').width) / 2,
    right: start + span - size('right').width,
  }

  // Row 1 holds the images (px → pt is ×0.75), row 2 is a small gap.
  ws.getRow(1).height = Math.ceil(height * 0.75) + 4
  ws.getRow(2).height = 8

  for (const part of LETTERHEAD_PARTS) {
    ws.addImage(ids[part], {
      tl: { col: colAt(positions[part]), row: 0 },
      ext: size(part),
      editAs: 'oneCell',
    })
  }
}

/**
 * Signature boxes: a labelled header on `row`, then a box of `lines` rows
 * to sign in. Each box spans the columns `from`–`to`. Returns the first
 * row below the boxes.
 */
function signatureBoxes(
  ws: ExcelJS.Worksheet,
  row: number,
  boxes: [from: string, to: string, label: string][],
  { size = 13, lines = 3 } = {}
) {
  for (const [from, to, label] of boxes) {
    ws.mergeCells(`${from}${row}:${to}${row}`)
    const head = ws.getCell(`${from}${row}`)
    head.value = label
    head.font = { name: 'Calibri', size, bold: true }
    head.fill = fill(PALE_BLUE)
    head.alignment = { horizontal: 'center', vertical: 'middle' }
    head.border = allThin

    ws.mergeCells(`${from}${row + 1}:${to}${row + lines}`)
    ws.getCell(`${from}${row + 1}`).border = allThin
  }
  ws.getRow(row).height = Math.round(size * 13.4) / 10
  return row + lines + 1
}

/**
 * Who signs the sheets of the daily report, a pair per row of boxes.
 */
const REPORT_SIGNATURES = [
  ['Gestionnaire de flux', 'Gestionnaire de stock'],
  ['Adjoint Responsable Plateforme', 'Responsable Plateforme'],
] as const

type StockLine = {
  code: string | null
  designation: string | null
  total: number
  /** Day (ISO) and id of the article's first entry in this entrepôt. */
  firstDate: string | null
  firstId: number
}

/**
 * Quantities received per entrepôt and article: everything up to `date`
 * (entries without a date included), or only that day when `onlyThatDay`.
 * Within an entrepôt, articles come in the order they first entered it:
 * oldest first, undated ones last.
 */
async function stockLines(date: DateTime, onlyThatDay = false) {
  const result = await db.rawQuery<{
    rows: {
      entrepot: number
      code: string | null
      designation: string | null
      total: string
      first_date: string | null
      first_id: number
    }[]
  }>(
    `SELECT entrepot,
            NULLIF(trim(code_article), '') AS code,
            (array_agg(designation ORDER BY id DESC)
               FILTER (WHERE designation IS NOT NULL AND trim(designation) <> ''))[1] AS designation,
            COALESCE(SUM(qte_recue), 0) AS total,
            to_char(MIN(date_reception), 'YYYY-MM-DD') AS first_date,
            MIN(id) AS first_id
       FROM entries
      WHERE entrepot IS NOT NULL
        AND ${onlyThatDay ? 'date_reception = ?' : '(date_reception IS NULL OR date_reception <= ?)'}
      GROUP BY entrepot,
               NULLIF(trim(code_article), ''),
               CASE WHEN NULLIF(trim(code_article), '') IS NULL THEN upper(trim(designation)) END
      ORDER BY entrepot, MIN(date_reception) NULLS LAST, MIN(id)`,
    [date.toISODate()]
  )

  const byEntrepot = new Map<number, StockLine[]>()
  for (const e of ENTREPOTS) byEntrepot.set(e, [])
  for (const row of result.rows) {
    byEntrepot.get(row.entrepot)?.push({
      code: row.code,
      designation: row.designation,
      total: Number(row.total),
      firstDate: row.first_date,
      firstId: row.first_id,
    })
  }
  return byEntrepot
}

/**
 * Export A: "SITUATION DU STOCK", laid out like Classeur1.xlsx.
 * Two warehouse blocks side by side (columns A–C and E–G), three rows of
 * blocks, then the signature boxes.
 */
export async function buildStockWorkbook(asOf: DateTime) {
  const lines = await stockLines(asOf)

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Entropos'
  const ws = workbook.addWorksheet('SITUATION STOCK', {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  })

  ws.columns = [
    { width: 14 },
    { width: 30 },
    { width: 16 },
    { width: 3 },
    { width: 14 },
    { width: 30 },
    { width: 16 },
  ]
  await addLetterhead(workbook, ws, 1, 7)
  const font = (size = 11, bold = false, color?: string): Partial<ExcelJS.Font> => ({
    name: 'Calibri',
    size,
    bold,
    ...(color ? { color: { argb: color } } : {}),
  })

  const titleRow = LETTERHEAD_ROWS + 1
  const dateRow = titleRow + 1
  ws.getCell(`A${titleRow}`).value = 'SITUATION DU STOCK'
  ws.getCell(`A${titleRow}`).font = font(16, true)
  ws.getRow(titleRow).height = 21

  ws.getCell(`A${dateRow}`).value = 'Situation au :'
  ws.getCell(`A${dateRow}`).font = font(10)
  ws.getCell(`B${dateRow}`).value = excelDate(asOf)
  ws.getCell(`B${dateRow}`).numFmt = 'dd/mm/yyyy'
  ws.getCell(`B${dateRow}`).font = font(10, true)
  ws.getCell(`B${dateRow}`).alignment = { horizontal: 'left' }

  /**
   * Writes one warehouse block starting at `startCol` (1 = A, 5 = E) and
   * returns nothing; rows are reserved by the caller so both blocks of a
   * pair line up.
   */
  function writeBlock(entrepot: number, startCol: number, top: number, dataRows: number) {
    const col = (offset: number) => ws.getColumn(startCol + offset).letter
    const items = lines.get(entrepot) ?? []

    ws.mergeCells(`${col(0)}${top}:${col(2)}${top}`)
    const title = ws.getCell(`${col(0)}${top}`)
    title.value = entrepotTitle(entrepot)
    title.font = font(13, true, WHITE)
    title.fill = fill(NAVY)
    title.alignment = { horizontal: 'center', vertical: 'middle' }

    const headers = ['Code Article', 'Désignation', 'Quantité totale']
    headers.forEach((label, i) => {
      const cell = ws.getCell(`${col(i)}${top + 1}`)
      cell.value = label
      cell.font = font(11, true, WHITE)
      cell.fill = fill(NAVY)
      cell.border = allThin
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    })

    const firstData = top + 2
    for (let i = 0; i < dataRows; i++) {
      const r = firstData + i
      const item = items[i]
      const code = ws.getCell(`${col(0)}${r}`)
      const designation = ws.getCell(`${col(1)}${r}`)
      const total = ws.getCell(`${col(2)}${r}`)
      code.value = item ? codeValue(item.code) : null
      designation.value = item?.designation ?? null
      total.value = item ? item.total : null
      code.alignment = { horizontal: 'center' }
      total.numFmt = '#,##0'
      total.font = font(11, true)
      for (const cell of [code, designation, total]) cell.border = allThin
    }

    const totalRow = firstData + dataRows
    const sum = items.reduce((acc, item) => acc + item.total, 0)
    for (let i = 0; i < 3; i++) {
      const cell = ws.getCell(`${col(i)}${totalRow}`)
      cell.fill = fill(PALE_BLUE)
      cell.font = font(12, true)
      cell.border = allThin
    }
    ws.getCell(`${col(0)}${totalRow}`).value = 'TOTAL'
    const totalCell = ws.getCell(`${col(2)}${totalRow}`)
    totalCell.value = {
      formula: `SUM(${col(2)}${firstData}:${col(2)}${totalRow - 1})`,
      result: sum,
    }
    totalCell.numFmt = '#,##0'
  }

  let top = titleRow + 3
  for (const [left, right] of [
    [1, 2],
    [3, 4],
    [5, 6],
  ]) {
    const dataRows = Math.max(lines.get(left)!.length, lines.get(right)!.length, 1)
    writeBlock(left, 1, top, dataRows)
    writeBlock(right, 5, top, dataRows)
    ws.getRow(top).height = 17.4
    ws.getRow(top + 2 + dataRows).height = 15.6
    top += 2 + dataRows + 3
  }

  signatureBoxes(ws, top, [
    ['A', 'B', 'Coordinateur WMS'],
    ['C', 'E', 'Gestionnaire de flux'],
    ['F', 'G', 'Gestionnaire de stock'],
  ])
  signatureBoxes(ws, top + 4, [
    ['A', 'B', 'Adjoint Responsable Plateforme'],
    ['C', 'E', 'Responsable Plateforme'],
  ])

  ws.pageSetup.printArea = `A1:G${top + 7}`

  await addTotalsByArticleSheet(workbook, lines, {
    sheetName: 'TOTAL PAR ARTICLE',
    title: 'SITUATION DU STOCK — TOTAL PAR ARTICLE',
    dateLabel: 'Situation au :',
    date: asOf,
  })

  return workbook
}

/**
 * Export D: "ENTRÉES DU JOUR", what was received on one day, per article
 * and entrepôt, with totals.
 */
export async function buildDailyWorkbook(day: DateTime) {
  const lines = await stockLines(day, true)
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Entropos'
  await addTotalsByArticleSheet(workbook, lines, {
    sheetName: 'ENTREES DU JOUR',
    title: 'ENTRÉES DU JOUR PAR ARTICLE ET PAR ENTREPÔT',
    dateLabel: 'Date :',
    date: day,
  })
  return workbook
}

/**
 * Export E: the daily report, laid out like the platform's own
 * "Situation_stock" workbook. One file for `day` with the stock per
 * entrepôt, the total per article (both up to that day, to be signed),
 * what came in that day, and the day's fiche d'entrée.
 */
export async function buildDailyReportWorkbook(day: DateTime) {
  const [stock, received] = await Promise.all([stockLines(day), stockLines(day, true)])

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Entropos'
  await addStockByEntrepotSheet(workbook, stock, day)
  await addTotalsByArticleSheet(workbook, stock, {
    sheetName: 'TOTAL PAR ARTICLE',
    title: 'SITUATION DU STOCK — TOTAL PAR ARTICLE',
    dateLabel: 'Situation au :',
    date: day,
    quantityHeader: 'Quantité',
    signed: true,
  })
  await addTotalsByArticleSheet(workbook, received, {
    sheetName: 'ENTREES DU JOUR',
    title: 'ENTRÉES DU JOUR PAR ARTICLE ET PAR ENTREPÔT',
    dateLabel: 'Date :',
    date: day,
    quantityHeader: 'Quantité',
  })
  await addFicheSheet(workbook, day)
  return workbook
}

/**
 * Blocks of the daily report's stock sheet, a pair per row of blocks:
 * entrepôts 1, 2 and ABRI 1 down the left, 3, 4 and ABRI 2 down the right.
 */
const REPORT_STOCK_PAIRS = [
  [1, 3],
  [2, 4],
  [5, 6],
] as const

/**
 * "SITUATION STOCK" sheet of the daily report: a portrait page in 14 pt,
 * one block per entrepôt (code, désignation, quantity) in two columns of
 * blocks, then the signature boxes.
 */
async function addStockByEntrepotSheet(
  workbook: ExcelJS.Workbook,
  lines: Map<number, StockLine[]>,
  asOf: DateTime
) {
  const ws = workbook.addWorksheet('SITUATION STOCK', {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: 'portrait',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  })

  const designationWidth = 49
  ws.columns = [14, designationWidth, 16, 3, 14, designationWidth, 16].map((width) => ({ width }))
  await addLetterhead(workbook, ws, 1, 7)
  const font = (size = 14, bold = false, color?: string): Partial<ExcelJS.Font> => ({
    name: 'Calibri',
    size,
    bold,
    ...(color ? { color: { argb: color } } : {}),
  })

  const titleRow = LETTERHEAD_ROWS + 1
  const dateRow = titleRow + 1
  ws.getCell(`A${titleRow}`).value = 'SITUATION DU STOCK PAR CHAQUE ENTREPOT'
  ws.getCell(`A${titleRow}`).font = font(16, true)
  ws.getRow(titleRow).height = 21

  ws.getCell(`A${dateRow}`).value = 'Situation au :'
  ws.getCell(`A${dateRow}`).font = font(10)
  ws.getCell(`B${dateRow}`).value = excelDate(asOf)
  ws.getCell(`B${dateRow}`).numFmt = 'dd/mm/yyyy'
  ws.getCell(`B${dateRow}`).font = font(10, true)
  ws.getCell(`B${dateRow}`).alignment = { horizontal: 'left' }

  const lineHeight = 18.75
  /**
   * Lines a désignation takes once wrapped: at 14 pt a line holds about
   * three quarters of the column width in characters.
   */
  const wrappedLines = (designation: string | null | undefined) =>
    Math.max(1, Math.ceil((designation?.length ?? 0) / (designationWidth * 0.75)))

  /**
   * Writes one block at `startCol` (1 = A, 5 = E). Rows are reserved by
   * the caller so both blocks of a pair line up; the spare rows of the
   * shorter block stay as empty bordered cells.
   */
  function writeBlock(entrepot: number, startCol: number, top: number, dataRows: number) {
    const items = lines.get(entrepot) ?? []

    ws.mergeCells(top, startCol, top, startCol + 2)
    const title = ws.getCell(top, startCol)
    title.value = entrepotTitle(entrepot)
    title.font = font(14, true, WHITE)
    title.fill = fill(NAVY)
    title.alignment = { horizontal: 'center', vertical: 'middle' }

    const headers = ['Code Article', 'Désignation', 'Quantité']
    headers.forEach((label, i) => {
      const cell = ws.getCell(top + 1, startCol + i)
      cell.value = label
      cell.font = font(14, true, WHITE)
      cell.fill = fill(NAVY)
      cell.border = allThin
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    })

    for (let i = 0; i < dataRows; i++) {
      const r = top + 2 + i
      const item = items[i]
      const code = ws.getCell(r, startCol)
      const designation = ws.getCell(r, startCol + 1)
      const quantity = ws.getCell(r, startCol + 2)
      code.value = item ? codeValue(item.code) : null
      code.font = font()
      code.alignment = { horizontal: 'center', vertical: 'middle' }
      designation.value = item?.designation ?? null
      designation.font = font()
      designation.alignment = { vertical: 'middle', wrapText: true }
      quantity.value = item ? item.total : null
      quantity.numFmt = '#,##0'
      quantity.font = font(14, true)
      quantity.alignment = { vertical: 'middle' }
      for (const cell of [code, designation, quantity]) cell.border = allThin
    }
  }

  let top = titleRow + 3
  for (const [left, right] of REPORT_STOCK_PAIRS) {
    const leftItems = lines.get(left) ?? []
    const rightItems = lines.get(right) ?? []
    const dataRows = Math.max(leftItems.length, rightItems.length, 1)
    writeBlock(left, 1, top, dataRows)
    writeBlock(right, 5, top, dataRows)
    ws.getRow(top).height = lineHeight
    ws.getRow(top + 1).height = lineHeight * 2
    for (let i = 0; i < dataRows; i++) {
      const wrapped = Math.max(
        wrappedLines(leftItems[i]?.designation),
        wrappedLines(rightItems[i]?.designation)
      )
      ws.getRow(top + 2 + i).height = lineHeight * wrapped
    }
    // Title, headers, data, then two blank rows before the next pair.
    top += 2 + dataRows + 2
  }

  // One blank row is left between the last blocks and the signatures.
  let row = top - 1
  for (const [left, right] of REPORT_SIGNATURES) {
    row = signatureBoxes(
      ws,
      row,
      [
        ['A', 'C', left],
        ['E', 'G', right],
      ],
      { size: 14, lines: 4 }
    )
  }

  ws.pageSetup.printArea = `A1:G${row - 1}`
}

/**
 * One row per article with its quantity in each entrepôt and the grand
 * total across all of them. Articles are matched by code, or by
 * designation when they have no code, and listed in the order they
 * first came into stock. Used as the second sheet of the
 * stock export, as the daily export and in the daily report.
 */
async function addTotalsByArticleSheet(
  workbook: ExcelJS.Workbook,
  lines: Map<number, StockLine[]>,
  sheet: {
    sheetName: string
    title: string
    dateLabel: string
    date: DateTime
    /** Header of the last column. */
    quantityHeader?: string
    /**
     * Layout signed by the platform: a leading N° ORDRE column, and
     * signature boxes in place of the TOTAL row.
     */
    signed?: boolean
  }
) {
  type Article = {
    code: string | null
    designation: string | null
    qty: Map<number, number>
    firstDate: string | null
    firstId: number
  }
  const articles = new Map<string, Article>()
  const normalised = (designation: string | null) => (designation ?? '').trim().toUpperCase()
  /**
   * Coded lines first, so a line typed without a code joins the coded
   * article with the same designation (e.g. "LIT DE CAMPS" with and
   * without 100123) instead of becoming a separate row.
   */
  const byDesignation = new Map<string, string>()
  const all = [...lines].flatMap(([entrepot, items]) => items.map((item) => ({ entrepot, item })))
  all.sort((a, b) => Number(!a.item.code) - Number(!b.item.code))
  for (const { entrepot, item } of all) {
    const name = normalised(item.designation)
    const key = item.code ?? byDesignation.get(name) ?? `designation:${name}`
    let article = articles.get(key)
    if (!article) {
      article = {
        code: item.code,
        designation: item.designation,
        qty: new Map(),
        firstDate: item.firstDate,
        firstId: item.firstId,
      }
      articles.set(key, article)
      if (name && !byDesignation.has(name)) byDesignation.set(name, key)
    }
    article.designation ??= item.designation
    article.qty.set(entrepot, (article.qty.get(entrepot) ?? 0) + item.total)
    if (item.firstDate && (!article.firstDate || item.firstDate < article.firstDate)) {
      article.firstDate = item.firstDate
    }
    article.firstId = Math.min(article.firstId, item.firstId)
  }
  /**
   * Oldest first: by the day of the article's first entry (undated ones
   * last), then in the order the entries were recorded.
   */
  const undated = '9999-12-31'
  const rows = [...articles.values()].sort(
    (a, b) =>
      (a.firstDate ?? undated).localeCompare(b.firstDate ?? undated) || a.firstId - b.firstId
  )

  const ws = workbook.addWorksheet(sheet.sheetName, {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  })
  // Columns: [N° ordre,] code, désignation, one per entrepôt, total.
  const lead = sheet.signed ? 1 : 0
  const codeCol = lead + 1
  const firstQtyCol = lead + 3
  const totalCol = firstQtyCol + ENTREPOTS.length
  ws.columns = [
    ...(sheet.signed ? [{ width: 9 }] : []),
    { width: 14 },
    { width: 34 },
    ...ENTREPOTS.map(() => ({ width: 14 })),
    { width: 18 },
  ]
  await addLetterhead(workbook, ws, 1, totalCol)

  const font = (size = 11, bold = false, color?: string): Partial<ExcelJS.Font> => ({
    name: 'Calibri',
    size,
    bold,
    ...(color ? { color: { argb: color } } : {}),
  })
  // Zeros show as a dash so the article's warehouses stand out.
  const qtyFormat = '#,##0;-#,##0;"–"'

  const titleRow = LETTERHEAD_ROWS + 1
  const dateRow = titleRow + 1
  // Title and date start at the code column: N° ORDRE is too narrow for them.
  ws.getCell(titleRow, codeCol).value = sheet.title
  ws.getCell(titleRow, codeCol).font = font(16, true)
  ws.getRow(titleRow).height = 21
  ws.getCell(dateRow, codeCol).value = sheet.dateLabel
  ws.getCell(dateRow, codeCol).font = font(10)
  const dateCell = ws.getCell(dateRow, codeCol + 1)
  dateCell.value = excelDate(sheet.date)
  dateCell.numFmt = 'dd/mm/yyyy'
  dateCell.font = font(10, true)
  dateCell.alignment = { horizontal: 'left' }

  const headerRow = titleRow + 3
  const headers = [
    ...(sheet.signed ? ['N° ORDRE'] : []),
    'Code Article',
    'Désignation',
    ...ENTREPOTS.map((e) => entrepotLabel(e)),
    sheet.quantityHeader ?? 'Quantité totale',
  ]
  headers.forEach((label, i) => {
    const cell = ws.getCell(headerRow, i + 1)
    cell.value = label
    cell.font = font(11, true, WHITE)
    cell.fill = fill(NAVY)
    cell.border = allThin
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  })
  ws.getRow(headerRow).height = 30

  const firstData = headerRow + 1
  rows.forEach((article, index) => {
    const r = firstData + index
    if (sheet.signed) {
      ws.getCell(r, 1).value = index + 1
      ws.getCell(r, 1).alignment = { horizontal: 'center' }
    }
    const code = ws.getCell(r, codeCol)
    code.value = codeValue(article.code)
    code.alignment = { horizontal: 'center' }
    ws.getCell(r, codeCol + 1).value = article.designation
    ENTREPOTS.forEach((e, i) => {
      const cell = ws.getCell(r, firstQtyCol + i)
      cell.value = article.qty.get(e) ?? 0
      cell.numFmt = qtyFormat
      cell.alignment = { horizontal: 'center' }
    })
    const first = ws.getColumn(firstQtyCol).letter
    const lastQty = ws.getColumn(totalCol - 1).letter
    const total = ws.getCell(r, totalCol)
    total.value = {
      formula: `SUM(${first}${r}:${lastQty}${r})`,
      result: [...article.qty.values()].reduce((acc, n) => acc + n, 0),
    }
    total.numFmt = '#,##0'
    total.font = font(11, true)
    total.fill = fill(PALE_BLUE)
    total.alignment = { horizontal: 'center' }
    for (let c = 1; c <= totalCol; c++) ws.getCell(r, c).border = allThin
  })

  const lastLetter = ws.getColumn(totalCol).letter

  if (sheet.signed) {
    // Two boxes per row, each over half of the columns, one blank row below the table.
    const half = Math.floor(totalCol / 2)
    let row = firstData + rows.length + 1
    for (const [left, right] of REPORT_SIGNATURES) {
      row = signatureBoxes(
        ws,
        row,
        [
          ['A', ws.getColumn(half).letter, left],
          [ws.getColumn(half + 1).letter, lastLetter, right],
        ],
        { lines: 4 }
      )
    }
    ws.pageSetup.printArea = `A1:${lastLetter}${row - 1}`
    return
  }

  const totalRow = firstData + rows.length
  ws.getCell(totalRow, 1).value = 'TOTAL'
  for (let c = 1; c <= totalCol; c++) {
    const cell = ws.getCell(totalRow, c)
    cell.fill = fill(PALE_BLUE)
    cell.font = font(12, true)
    cell.border = allThin
    if (c < firstQtyCol) continue
    const letter = ws.getColumn(c).letter
    const result = rows.reduce(
      (acc, a) =>
        acc +
        (c === totalCol
          ? [...a.qty.values()].reduce((s, n) => s + n, 0)
          : (a.qty.get(ENTREPOTS[c - firstQtyCol]) ?? 0)),
      0
    )
    cell.value = rows.length
      ? { formula: `SUM(${letter}${firstData}:${letter}${totalRow - 1})`, result }
      : 0
    cell.numFmt = '#,##0'
    cell.alignment = { horizontal: 'center' }
  }
  ws.getRow(totalRow).height = 18

  ws.pageSetup.printArea = `A1:${lastLetter}${totalRow}`
}

/**
 * Export B: "FICHE D'ENTRÉE" for one day, laid out like
 * "FICHE D'entree 12-11-2026.xlsx".
 */
export async function buildFicheWorkbook(day: DateTime, entrepot?: number) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Entropos'
  await addFicheSheet(workbook, day, entrepot)
  return workbook
}

/**
 * How an entry's quantity splits over the lines of the fiche: one unit
 * per serial number, then whatever was received without one. The
 * quantities always add up to the entry's Qté reçue.
 */
function ficheUnits(entry: Entry): { nbr: number | null; serie: string | null }[] {
  const series = entry.numerosSerie
  if (!series.length) return [{ nbr: entry.qteRecue, serie: null }]
  // More serial numbers than units (the quantity was lowered since): keep one line.
  if (entry.qteRecue === null || series.length > entry.qteRecue) {
    return [{ nbr: entry.qteRecue, serie: series.join('\n') }]
  }
  const units: { nbr: number | null; serie: string | null }[] = series.map((serie) => ({
    nbr: 1,
    serie,
  }))
  const rest = entry.qteRecue - series.length
  if (rest > 0) units.push({ nbr: rest, serie: null })
  return units
}

/**
 * The "FICHE ENTREE" sheet: every unloading of `day`, for one entrepôt
 * or all of them.
 */
async function addFicheSheet(workbook: ExcelJS.Workbook, day: DateTime, entrepot?: number) {
  const query = Entry.query().where('date_reception', day.toISODate()!)
  if (entrepot) query.where('entrepot', entrepot)
  const entries = await query
    .orderByRaw('entrepot ASC NULLS LAST')
    .orderByRaw(`${NUMERO_ORDRE_NUMERIC_SQL} ASC NULLS LAST`)
    .orderBy('id', 'asc')

  const ws = workbook.addWorksheet('FICHE ENTREE', {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  })

  const widths = [
    3, 16.1, 21.6, 18.9, 21.1, 20.9, 22.1, 19.3, 20.7, 21.7, 21.3, 18.3, 14.7, 15.7, 22.3,
  ]
  ws.columns = widths.map((width) => ({ width }))
  await addLetterhead(workbook, ws, 2, widths.length)

  const font = (size = 11, bold = false): Partial<ExcelJS.Font> => ({
    name: 'Calibri',
    size,
    bold,
    color: { argb: BLACK },
  })

  const titleRow = LETTERHEAD_ROWS + 2
  ws.getCell(`B${titleRow}`).value = "FICHE D'ENTRÉE"
  ws.getCell(`B${titleRow}`).font = font(16, true)
  ws.getCell(`B${titleRow + 1}`).value =
    `Date : ${day.toFormat('dd/MM/yyyy')}${entrepot ? ` — ${entrepotLabel(entrepot)}` : ''}`
  ws.getCell(`B${titleRow + 1}`).font = font(11, true)

  const headerRow = titleRow + 3
  const headers = [
    '',
    'DATE DECHARGEMENT',
    'FOURNISSEUR',
    'DEPART',
    'DESTINATION',
    'TRANSPORTEUR',
    'ENTREPOT',
    'MATRICULE',
    'NOM CONDUCTEUR',
    'N° TEL',
    'TYPE MARCHANDISE',
    'NBR',
    'LOT',
    'N° SERIE',
  ]
  const firstCol = 2 // column B
  const lastCol = firstCol + headers.length - 1 // column O
  const nbrCol = firstCol + headers.indexOf('NBR')

  headers.forEach((label, i) => {
    const cell = ws.getCell(headerRow, firstCol + i)
    cell.value = label || null
    cell.font = font(12, true)
    cell.fill = fill(FICHE_BLUE)
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = {
      top: medium,
      bottom: medium,
      left: i === 0 ? medium : thin,
      right: i === headers.length - 1 ? medium : thin,
    }
  })
  ws.getRow(headerRow).height = 45

  /**
   * One line per entry, or one per serial number when the entry has
   * them. Only the quantity and the serial number change from line to
   * line: every other column is merged over the entry's lines.
   */
  const perUnit = new Set([headers.indexOf('NBR'), headers.indexOf('N° SERIE')])
  const units = entries.map((entry) => ficheUnits(entry))
  const lineCount = units.reduce((count, entryUnits) => count + entryUnits.length, 0)

  let r = headerRow + 1
  entries.forEach((entry, index) => {
    const first = r
    const last = first + units[index].length - 1
    for (const [unit, { nbr, serie }] of units[index].entries()) {
      const values = [
        index + 1,
        entry.dateReception ? excelDate(entry.dateReception) : null,
        entry.fournisseur,
        entry.depart,
        entry.destination,
        entry.transporteur,
        entry.entrepot ? entrepotCode(entry.entrepot) : null,
        entry.matricule,
        entry.chauffeur,
        entry.telephone,
        entry.designation,
        nbr,
        entry.numeroMarche,
        serie,
      ]
      values.forEach((value, i) => {
        const cell = ws.getCell(r, firstCol + i)
        cell.value = unit === 0 || perUnit.has(i) ? value : null
        cell.font = font(11, i === 0)
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        // A merged cell is drawn with its first line's borders: give it its last line's bottom.
        const bottomLine = perUnit.has(i) ? r : last
        cell.border = {
          top: thin,
          bottom: bottomLine === headerRow + lineCount ? medium : thin,
          left: i === 0 ? medium : thin,
          right: i === values.length - 1 || i === 0 ? medium : thin,
        }
        if (i === 0) cell.fill = fill(FICHE_BLUE)
      })
      ws.getCell(r, firstCol + 1).numFmt = 'dd/mm/yyyy'
      ws.getRow(r).height = 35.1
      r++
    }
    if (last > first) {
      headers.forEach((_, i) => {
        if (!perUnit.has(i)) ws.mergeCells(first, firstCol + i, last, firstCol + i)
      })
    }
  })

  const totalRow = headerRow + 1 + lineCount
  const nbrLetter = ws.getColumn(nbrCol).letter
  const total = entries.reduce((acc, e) => acc + (e.qteRecue ?? 0), 0)
  const label = ws.getCell(totalRow, nbrCol - 1)
  label.value = 'TOTAL'
  label.font = font(11, true)
  label.alignment = { horizontal: 'center', vertical: 'middle' }
  const sum = ws.getCell(totalRow, nbrCol)
  sum.value = entries.length
    ? { formula: `SUM(${nbrLetter}${headerRow + 1}:${nbrLetter}${totalRow - 1})`, result: total }
    : 0
  sum.font = font(11, true)
  sum.alignment = { horizontal: 'center', vertical: 'middle' }

  ws.pageSetup.printArea = `B1:${ws.getColumn(lastCol).letter}${totalRow}`
}

const GREEN = 'FF00B050'
const DARK_BLUE = 'FF1F497D'
const OLIVE = 'FF4F6228'
const RED = 'FFFF0000'
const LIGHT_GREY = 'FFF2F2F2'

type RegistreColumn = {
  header: string
  width: number
  value: (entry: Entry) => ExcelJS.CellValue
  font?: { size: number; bold?: boolean; color?: string }
  numFmt?: string
  fill?: string
}

/**
 * Columns A–S of the "ENTREPOT n" sheets, in the order, widths and fonts
 * of "FICHE D'ENTRE 13-11-2026 ORIGINE.xlsx". Headers are kept verbatim
 * so the file can be imported back with `import:excel`.
 */
const REGISTRE_COLUMNS: RegistreColumn[] = [
  { header: 'N° ORDRE', width: 11.4, value: (e) => codeValue(e.numeroOrdre) },
  {
    header: 'Date Réception',
    width: 15.6,
    value: (e) => (e.dateReception ? excelDate(e.dateReception) : null),
    font: { size: 12 },
    numFmt: 'dd/mm/yyyy',
  },
  {
    header: 'Code Article',
    width: 14,
    value: (e) => codeValue(e.codeArticle),
    font: { size: 13, color: DARK_BLUE },
  },
  { header: 'Désignation (auto)', width: 24.6, value: (e) => e.designation, font: { size: 12 } },
  { header: 'Fournisseur', width: 19.7, value: (e) => e.fournisseur, font: { size: 12 } },
  {
    header: 'N° BL ',
    width: 26,
    value: (e) => e.numeroBl,
    font: { size: 13, color: DARK_BLUE },
  },
  { header: 'N° MARCHE', width: 13.3, value: (e) => e.numeroMarche, font: { size: 12 } },
  {
    header: 'N° Order Affectation',
    width: 13.6,
    value: (e) => codeValue(e.numeroOrdreAffectation),
  },
  {
    header: ' N° de livraison entrante',
    width: 16.7,
    value: (e) => codeValue(e.numeroLivraisonEntrante),
  },
  {
    header: 'Qté Recus',
    width: 13.1,
    value: (e) => e.qteRecue,
    font: { size: 12 },
    numFmt: '#,##0',
  },
  {
    header: 'Zone Dest',
    width: 10.9,
    value: (e) => e.zoneDest,
    font: { size: 13 },
    fill: LIGHT_GREY,
  },
  { header: 'Quai Attribué', width: 16.6, value: (e) => e.quai },
  {
    header: 'Statut Commande',
    width: 24,
    value: (e) => e.statut,
    font: { size: 13, bold: true, color: OLIVE },
  },
  {
    header: 'Écart Réception (auto)',
    width: 13.3,
    value: (e) => e.ecart,
    // Shortages read "MOINS 5" like in the original, but stay numbers.
    numFmt: '#,##0;"MOINS "#,##0;0',
  },
  { header: 'Contrôleur', width: 13.7, value: (e) => e.controleur },
  { header: 'Matricule', width: 18.6, value: (e) => e.matricule, font: { size: 12 } },
  { header: 'Nom du Chauffeur', width: 25.6, value: (e) => e.chauffeur, font: { size: 12 } },
  { header: 'CNE', width: 13.9, value: (e) => e.cne },
  {
    header: 'N° TELE',
    width: 13.9,
    value: (e) => e.telephone,
    font: { size: 12 },
    numFmt: '@',
  },
]

/**
 * Export C: the entry register, laid out like
 * "FICHE D'ENTRE 13-11-2026 ORIGINE.xlsx": one "ENTREPOT n" or "ABRI n"
 * sheet per warehouse, every entry received between `from` and `to` (both
 * optional, inclusive), then a totals row.
 */
export async function buildRegistreWorkbook(range: { from?: DateTime; to?: DateTime }) {
  const query = Entry.query()
  if (range.from) query.where('date_reception', '>=', range.from.toISODate()!)
  if (range.to) query.where('date_reception', '<=', range.to.toISODate()!)
  const entries = await query
    .orderByRaw('date_reception ASC NULLS LAST')
    .orderByRaw(`${NUMERO_ORDRE_NUMERIC_SQL} ASC NULLS LAST`)
    .orderBy('id', 'asc')

  const sheets: { name: string; entries: Entry[] }[] = ENTREPOTS.map((e) => ({
    name: entrepotTitle(e),
    entries: entries.filter((entry) => entry.entrepot === e),
  }))
  const unassigned = entries.filter((entry) => !entry.entrepot)
  if (unassigned.length) sheets.push({ name: 'SANS ENTREPOT', entries: unassigned })

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Entropos'

  const font = (size: number, bold = false, color = BLACK): Partial<ExcelJS.Font> => ({
    name: 'Calibri',
    size,
    bold,
    color: { argb: color },
  })
  const position = (header: string) => REGISTRE_COLUMNS.findIndex((c) => c.header === header) + 1
  const col = (header: string) => columnLetter(position(header))
  const last = columnLetter(REGISTRE_COLUMNS.length)

  for (const sheet of sheets) {
    const ws = workbook.addWorksheet(sheet.name, {
      views: [{ zoomScale: 90 }],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    })
    ws.columns = REGISTRE_COLUMNS.map((c) => ({ width: c.width }))
    await addLetterhead(workbook, ws, 1, REGISTRE_COLUMNS.length)

    const headerNumber = LETTERHEAD_ROWS + 1
    const headerRow = ws.getRow(headerNumber)
    headerRow.height = 60
    REGISTRE_COLUMNS.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1)
      cell.value = c.header
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.border = allThin
      // N° ORDRE has no fill in the original; Statut is written in red.
      if (i === 0) {
        cell.font = font(14)
      } else {
        cell.font = font(14, true, c.header === 'Statut Commande' ? RED : DARK_BLUE)
        cell.fill = fill(GREEN)
      }
    })

    sheet.entries.forEach((entry, index) => {
      const row = ws.getRow(headerNumber + 1 + index)
      row.height = 36
      REGISTRE_COLUMNS.forEach((c, i) => {
        const cell = row.getCell(i + 1)
        cell.value = c.value(entry) ?? null
        cell.font = font(c.font?.size ?? 11, c.font?.bold, c.font?.color)
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        cell.border = allThin
        if (c.numFmt) cell.numFmt = c.numFmt
        if (c.fill) cell.fill = fill(c.fill)
      })
    })

    const firstData = headerNumber + 1
    const lastData = Math.max(firstData, headerNumber + sheet.entries.length)

    /**
     * Totals row, as in the original. Only written when there are entries:
     * its SUM formulas are what makes `import:excel` skip it.
     */
    let lastRow = lastData
    if (sheet.entries.length) {
      const totalRow = lastData + 1
      lastRow = totalRow
      // "TOTAL" sits just left of the Qté column.
      const label = ws.getCell(totalRow, position('Qté Recus') - 1)
      label.value = 'TOTAL'
      label.font = font(12, true)
      label.alignment = { horizontal: 'center', vertical: 'middle' }
      for (const [name, result] of [
        ['Qté Recus', sheet.entries.reduce((acc, e) => acc + (e.qteRecue ?? 0), 0)],
        ['Écart Réception (auto)', sheet.entries.reduce((acc, e) => acc + (e.ecart ?? 0), 0)],
      ] as const) {
        const letter = col(name)
        const cell = ws.getCell(`${letter}${totalRow}`)
        cell.value = { formula: `SUM(${letter}${firstData}:${letter}${lastData})`, result }
        cell.font = font(12, true)
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.numFmt = REGISTRE_COLUMNS[position(name) - 1].numFmt!
      }
    }

    /**
     * Drop-down lists like the original's, on the data rows plus some
     * room below for rows typed by hand.
     */
    const list = (name: string, values: readonly string[], strict: boolean) => {
      const column = ws.getColumn(position(name))
      for (let r = firstData; r <= lastData + 200; r++) {
        ws.getCell(r, column.number).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [`"${values.join(',')}"`],
          showErrorMessage: strict,
        }
      }
    }
    list('Quai Attribué', QUAIS, true)
    list('Statut Commande', STATUTS, true)
    list('Contrôleur', CONTROLEURS_INITIAUX, false)

    ws.autoFilter = `A${headerNumber}:${last}${lastData}`
    ws.pageSetup.printArea = `A1:${last}${lastRow}`
    // The column headers repeat on every printed page.
    ws.pageSetup.printTitlesRow = `${headerNumber}:${headerNumber}`
  }

  return workbook
}

/**
 * 1 → A, 19 → S, 27 → AA.
 */
function columnLetter(index: number) {
  let n = index
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

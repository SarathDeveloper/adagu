import Database from 'better-sqlite3'
import { maskedValue } from '../lib/kycCrypto'
import { sqliteNativeOptions } from '../lib/sqliteNative'
import { writeXlsxFile, type ExcelSheet } from '../lib/xlsxWorkbook'

export function excelPathFor(dbPath: string): string {
  return dbPath.replace(/\.db$/i, '.xlsx')
}

export function listUserTables(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'kyc_key_wraps'
       ORDER BY name`,
    )
    .all() as { name: string }[]
  return rows.map((row) => row.name)
}

const REDACTED_COLUMNS = new Set(['password_hash', 'password_salt'])

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

export function readTableSheet(db: Database.Database, table: string): ExcelSheet {
  const info = db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as { name: string }[]
  const columns = info.map((col) => col.name)
  const rawRows = db.prepare(`SELECT * FROM ${quoteIdent(table)}`).raw(true).all() as unknown[][]
  const rows = rawRows.map((row) =>
    row.map((value, index) => {
      const column = columns[index] ?? ''
      if (REDACTED_COLUMNS.has(column)) return ''
      // The workbook is never encrypted (it has to open in Excel), so it only
      // carries the last four characters of Aadhaar and PAN.
      if (table === 'customers' && (column === 'aadhaar' || column === 'pan')) {
        return value ? maskedValue(String(value), column) : ''
      }
      return value
    }),
  )
  return { name: table, columns, rows }
}

export function buildExcelSheets(db: Database.Database): ExcelSheet[] {
  const tables = listUserTables(db)
  const sheets: ExcelSheet[] = [
    {
      name: '_tables',
      columns: ['table', 'rows'],
      rows: tables.map((table) => {
        const count = db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).get() as { n: number }
        return [table, count.n]
      }),
    },
  ]
  for (const table of tables) {
    sheets.push(readTableSheet(db, table))
  }
  return sheets
}

export function writeExcelBackupFromDatabase(db: Database.Database, destinationPath: string): void {
  writeXlsxFile(destinationPath, buildExcelSheets(db))
}

const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/**
 * Same sheets as {@link buildExcelSheets}, but yields to the event loop between
 * tables. Reading every table is CPU work in the same process that serves the
 * UI, so on a large database the plain version can freeze the window.
 */
export async function buildExcelSheetsYielding(db: Database.Database): Promise<ExcelSheet[]> {
  const tables = listUserTables(db)
  const sheets: ExcelSheet[] = [
    {
      name: '_tables',
      columns: ['table', 'rows'],
      rows: tables.map((table) => {
        const count = db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).get() as { n: number }
        return [table, count.n]
      }),
    },
  ]
  for (const table of tables) {
    sheets.push(readTableSheet(db, table))
    await yieldToEventLoop()
  }
  return sheets
}

export async function writeExcelBackupFromDatabaseYielding(
  db: Database.Database,
  destinationPath: string,
): Promise<void> {
  writeXlsxFile(destinationPath, await buildExcelSheetsYielding(db))
}

export async function writeExcelBackupFromSqliteFile(
  dbPath: string,
  destinationPath = excelPathFor(dbPath),
): Promise<string> {
  const db = new Database(dbPath, sqliteNativeOptions({ readonly: true, fileMustExist: true }))
  try {
    await writeExcelBackupFromDatabaseYielding(db, destinationPath)
  } finally {
    db.close()
  }
  return destinationPath
}

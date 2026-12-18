// @vitest-environment node
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCHEMA_PATH = path.join(ROOT, 'supabase', 'schema.sql')
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations')

const CREATE_TABLE_RE = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi
const DROP_TABLE_RE = /\bdrop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi
const ENABLE_RLS_RE =
  /\balter\s+table\s+(?:only\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s+enable\s+row\s+level\s+security\b/gi
const CREATE_FN_RE = /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi
const DROP_FN_RE = /\bdrop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi

function stripSqlComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
}

function extractNames(sql, regex) {
  const names = new Set()
  for (const m of sql.matchAll(regex)) {
    names.add(m[1].toLowerCase())
  }
  return names
}

const schemaRaw = fs.readFileSync(SCHEMA_PATH, 'utf8')
const schemaSql = stripSqlComments(schemaRaw)
const migrationFiles = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
const migrations = migrationFiles.map((file) => ({
  file,
  sql: stripSqlComments(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')),
}))

describe('supabase/schema.sql vs supabase/migrations drift', () => {
  it('names every migration with a unique 14-digit UTC timestamp prefix', () => {
    const timestamps = []
    for (const file of migrationFiles) {
      expect(file, `Invalid migration filename: ${file}`).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/)
      timestamps.push(file.slice(0, 14))
    }
    expect(new Set(timestamps).size).toBe(timestamps.length)
  })

  it('enables Row Level Security on every table in schema.sql', () => {
    const tables = extractNames(schemaSql, CREATE_TABLE_RE)
    const rlsEnabled = extractNames(schemaSql, ENABLE_RLS_RE)
    expect(tables.size).toBeGreaterThan(0)
    const missingRls = [...tables].filter((t) => !rlsEnabled.has(t))
    expect(missingRls, `Tables missing RLS in schema.sql: ${missingRls.join(', ')}`).toEqual([])
  })

  it('enables Row Level Security in migrations for every table created by a migration', () => {
    const createdInMigrations = new Set()
    const rlsInMigrations = new Set()
    for (const { sql } of migrations) {
      for (const t of extractNames(sql, CREATE_TABLE_RE)) createdInMigrations.add(t)
      for (const t of extractNames(sql, DROP_TABLE_RE)) createdInMigrations.delete(t)
      for (const t of extractNames(sql, ENABLE_RLS_RE)) rlsInMigrations.add(t)
    }
    const missingRls = [...createdInMigrations].filter((t) => !rlsInMigrations.has(t))
    expect(missingRls, `Tables created in migrations without RLS enabled in any migration: ${missingRls.join(', ')}`).toEqual([])
  })

  it('keeps tables created or dropped by migrations in sync with schema.sql', () => {
    const schemaTables = extractNames(schemaSql, CREATE_TABLE_RE)
    const migratedTables = new Set()
    const droppedTables = new Set()
    for (const { sql } of migrations) {
      const createdHere = extractNames(sql, CREATE_TABLE_RE)
      const droppedHere = extractNames(sql, DROP_TABLE_RE)
      for (const t of droppedHere) {
        if (!createdHere.has(t)) {
          migratedTables.delete(t)
          droppedTables.add(t)
        }
      }
      for (const t of createdHere) {
        migratedTables.add(t)
        droppedTables.delete(t)
      }
    }
    const missingFromSchema = [...migratedTables].filter((t) => !schemaTables.has(t))
    expect(missingFromSchema, `Tables in migrations missing from schema.sql: ${missingFromSchema.join(', ')}`).toEqual([])

    const staleInSchema = [...droppedTables].filter((t) => schemaTables.has(t))
    expect(staleInSchema, `Tables dropped in migrations still present in schema.sql: ${staleInSchema.join(', ')}`).toEqual([])
  })

  it('keeps every public function created by migrations present in schema.sql', () => {
    const schemaFns = extractNames(schemaSql, CREATE_FN_RE)
    const migratedFns = new Set()
    for (const { sql } of migrations) {
      const createdHere = extractNames(sql, CREATE_FN_RE)
      for (const fn of createdHere) migratedFns.add(fn)
      for (const fn of extractNames(sql, DROP_FN_RE)) {
        if (!createdHere.has(fn)) migratedFns.delete(fn)
      }
    }
    const missing = [...migratedFns].filter((fn) => !schemaFns.has(fn))
    expect(missing, `Functions in migrations missing from schema.sql: ${missing.join(', ')}`).toEqual([])
  })
})

// @vitest-environment node
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCHEMA_PATH = path.join(ROOT, 'supabase', 'schema.sql')
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations')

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
    const tables = extractNames(schemaSql, /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi)
    const rlsEnabled = extractNames(
      schemaSql,
      /\balter\s+table\s+(?:only\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s+enable\s+row\s+level\s+security\b/gi
    )
    expect(tables.size).toBeGreaterThan(0)
    const missingRls = [...tables].filter((t) => !rlsEnabled.has(t))
    expect(missingRls, `Tables missing RLS in schema.sql: ${missingRls.join(', ')}`).toEqual([])
  })

  it('keeps every table created by migrations present in schema.sql', () => {
    const schemaTables = extractNames(
      schemaSql,
      /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi
    )
    const migratedTables = new Set()
    for (const file of migrationFiles) {
      const sql = stripSqlComments(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))
      for (const t of extractNames(sql, /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi)) {
        migratedTables.add(t)
      }
      for (const t of extractNames(sql, /\bdrop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b/gi)) {
        migratedTables.delete(t)
      }
    }
    const missing = [...migratedTables].filter((t) => !schemaTables.has(t))
    expect(missing, `Tables in migrations missing from schema.sql: ${missing.join(', ')}`).toEqual([])
  })

  it('keeps every public function created by migrations present in schema.sql', () => {
    const schemaFns = extractNames(
      schemaSql,
      /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi
    )
    const migratedFns = new Set()
    for (const file of migrationFiles) {
      const sql = stripSqlComments(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))
      for (const fn of extractNames(
        sql,
        /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi
      )) {
        migratedFns.add(fn)
      }
      for (const fn of extractNames(sql, /\bdrop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) {
        // Only treat as removed if not recreated in the same migration
        if (!extractNames(sql, /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi).has(fn)) {
          migratedFns.delete(fn)
        }
      }
    }
    const missing = [...migratedFns].filter((fn) => !schemaFns.has(fn))
    expect(missing, `Functions in migrations missing from schema.sql: ${missing.join(', ')}`).toEqual([])
  })
})

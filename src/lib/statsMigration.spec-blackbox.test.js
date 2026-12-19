// @vitest-environment node
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations')
const SCHEMA_PATH = path.join(ROOT, 'supabase', 'schema.sql')
const FIXTURE_PATH = path.join(ROOT, 'supabase', 'db-checks', 'fixtures', 'stats-parity.json')
const EXPECTED_PATH = path.join(ROOT, 'supabase', 'db-checks', 'fixtures', 'stats-parity.expected.json')

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
}

function findStatsMigrationFile() {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{14}_stats_rpcs\.sql$/.test(f))
  return files
}

function extractFunctionBlock(sql, fnName) {
  const re = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${fnName}\\s*\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$[^;]*;`,
    'i'
  )
  const match = sql.match(re)
  return match ? match[0] : null
}

function assertAllMoneyValuesAreIntegers(payload, label) {
  if (payload === null) return
  expect(payload.version, `${label}: version`).toBe(1)
  expect(typeof payload.time_zone, `${label}: time_zone`).toBe('string')

  // Group stats shape
  if (Array.isArray(payload.days) && !Array.isArray(payload.groups)) {
    for (const d of payload.days) {
      expect(Number.isInteger(d.bill_count), `${label} day ${d.day} bill_count`).toBe(true)
      expect(Number.isInteger(d.total), `${label} day ${d.day} total`).toBe(true)
      for (const [k, v] of Object.entries(d.categories || {})) {
        expect(Number.isInteger(v), `${label} day ${d.day} cat ${k}`).toBe(true)
      }
      for (const [mId, m] of Object.entries(d.members || {})) {
        expect(Number.isInteger(m.paid), `${label} day ${d.day} member ${mId} paid`).toBe(true)
        expect(Number.isInteger(m.consumed), `${label} day ${d.day} member ${mId} consumed`).toBe(true)
      }
      for (const b of d.top_bills || []) {
        expect(Number.isInteger(b.total), `${label} day ${d.day} bill ${b.id} total`).toBe(true)
      }
    }
    return
  }

  // Account stats shape
  for (const g of payload.groups || []) {
    expect(Number.isInteger(g.balance), `${label} group ${g.id} balance`).toBe(true)
  }
  for (const d of payload.days || []) {
    expect(Number.isInteger(d.paid), `${label} day ${d.day} paid`).toBe(true)
    expect(Number.isInteger(d.consumed), `${label} day ${d.day} consumed`).toBe(true)
    for (const [k, v] of Object.entries(d.categories || {})) {
      expect(Number.isInteger(v), `${label} day ${d.day} cat ${k}`).toBe(true)
    }
  }
  for (const dep of payload.departed || []) {
    expect(Number.isInteger(dep.balance), `${label} departed ${dep.snapshot_id} balance`).toBe(true)
    for (const d of dep.days || []) {
      expect(Number.isInteger(d.paid), `${label} departed day ${d.day} paid`).toBe(true)
      expect(Number.isInteger(d.consumed), `${label} departed day ${d.day} consumed`).toBe(true)
      for (const [k, v] of Object.entries(d.categories || {})) {
        expect(Number.isInteger(v), `${label} departed day ${d.day} cat ${k}`).toBe(true)
      }
    }
  }
}

describe('Stats RPC migration and schema contract', () => {
  it('adds a single *_stats_rpcs.sql migration with timestamp > 20261218170500', () => {
    const matches = findStatsMigrationFile()
    expect(matches).toHaveLength(1)
    const timestamp = matches[0].slice(0, 14)
    expect(timestamp > '20261218170500').toBe(true)
  })

  it('migration is purely additive (no DROP, CREATE TABLE, ALTER TABLE, CREATE POLICY, CREATE INDEX)', () => {
    const [file] = findStatsMigrationFile()
    const raw = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    const sql = stripSqlComments(raw)

    expect(sql).not.toMatch(/\bdrop\b/i)
    expect(sql).not.toMatch(/\bcreate\s+table\b/i)
    expect(sql).not.toMatch(/\balter\s+table\b/i)
    expect(sql).not.toMatch(/\bcreate\s+policy\b/i)
    expect(sql).not.toMatch(/\bcreate\s+(?:unique\s+)?index\b/i)
  })

  it.each(['migration', 'schema.sql'])(
    '%s defines get_group_stats and get_account_stats with required security attributes and guards',
    (source) => {
      const sqlPath =
        source === 'migration'
          ? path.join(MIGRATIONS_DIR, findStatsMigrationFile()[0])
          : SCHEMA_PATH
      const sql = stripSqlComments(readFileSync(sqlPath, 'utf8'))

      const groupFn = extractFunctionBlock(sql, 'get_group_stats')
      expect(groupFn, `${source}: get_group_stats missing`).not.toBeNull()
      expect(groupFn).toMatch(/get_group_stats\s*\(\s*target_group_id\s+uuid\s*,\s*time_zone\s+text\s*\)/i)
      expect(groupFn).toMatch(/\breturns\s+jsonb\b/i)
      expect(groupFn).toMatch(/\blanguage\s+plpgsql\b/i)
      expect(groupFn).toMatch(/\bstable\b/i)
      expect(groupFn).toMatch(/\bsecurity\s+definer\b/i)
      expect(groupFn).toMatch(/\bset\s+search_path\s*=\s*'?public'?\b/i)
      expect(groupFn).toMatch(/is_group_member\s*\(\s*target_group_id\s*\)/i)
      expect(groupFn).toMatch(/\breturn\s+null\b/i)
      expect(groupFn).toMatch(/22023/)

      const accountFn = extractFunctionBlock(sql, 'get_account_stats')
      expect(accountFn, `${source}: get_account_stats missing`).not.toBeNull()
      expect(accountFn).toMatch(/get_account_stats\s*\(\s*time_zone\s+text\s*\)/i)
      expect(accountFn).toMatch(/\breturns\s+jsonb\b/i)
      expect(accountFn).toMatch(/\blanguage\s+plpgsql\b/i)
      expect(accountFn).toMatch(/\bstable\b/i)
      expect(accountFn).toMatch(/\bsecurity\s+definer\b/i)
      expect(accountFn).toMatch(/\bset\s+search_path\s*=\s*'?public'?\b/i)
      expect(accountFn).toMatch(/auth\.uid\s*\(\s*\)/i)
      expect(accountFn).toMatch(/42501/)
      expect(accountFn).toMatch(/22023/)
    }
  )

  it('migration explicitly revokes execute from public & anon and grants execute to authenticated on both RPCs', () => {
    const [file] = findStatsMigrationFile()
    const sql = stripSqlComments(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'))

    for (const fnSig of [
      /public\.get_group_stats\s*\(\s*uuid\s*,\s*text\s*\)/i,
      /public\.get_account_stats\s*\(\s*text\s*\)/i,
    ]) {
      const revokeRegex = new RegExp(
        `revoke\\s+(?:all|execute)\\s+on\\s+function\\s+${fnSig.source}\\s+from\\s+[^;]*;`,
        'gi'
      )
      const revokeStatements = sql.match(revokeRegex) || []
      const revokeText = revokeStatements.join(' ')
      expect(revokeText).toMatch(/\bpublic\b/i)
      expect(revokeText).toMatch(/\banon\b/i)

      const grantRegex = new RegExp(
        `grant\\s+execute\\s+on\\s+function\\s+${fnSig.source}\\s+to\\s+[^;]*\\bauthenticated\\b[^;]*;`,
        'i'
      )
      expect(sql).toMatch(grantRegex)
    }
  })
})

describe('Stats parity fixtures and golden output contract', () => {
  it('fixture and golden files exist, parse as valid JSON, and align case-for-case', () => {
    expect(existsSync(FIXTURE_PATH)).toBe(true)
    expect(existsSync(EXPECTED_PATH)).toBe(true)

    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))
    const expected = JSON.parse(readFileSync(EXPECTED_PATH, 'utf8'))

    expect(Array.isArray(fixture.cases)).toBe(true)
    expect(fixture.cases.length).toBeGreaterThan(0)

    const requiredTables = [
      'users',
      'groups',
      'group_members',
      'categories',
      'bills',
      'items',
      'item_shares',
      'bill_payers',
      'payments',
      'departure_snapshots',
    ]
    for (const tbl of requiredTables) {
      expect(Array.isArray(fixture[tbl]), `fixture.${tbl} should be an array`).toBe(true)
    }

    const fnsSeen = new Set()
    const tzSeen = new Set()

    for (const c of fixture.cases) {
      expect(Object.prototype.hasOwnProperty.call(expected, c.name), `missing golden for case "${c.name}"`).toBe(true)
      fnsSeen.add(c.fn)
      if (c.args && c.args.time_zone) tzSeen.add(c.args.time_zone)
      assertAllMoneyValuesAreIntegers(expected[c.name], c.name)
    }

    expect(fnsSeen.has('get_group_stats')).toBe(true)
    expect(fnsSeen.has('get_account_stats')).toBe(true)
    expect(tzSeen.has('Europe/Rome')).toBe(true)
    expect(tzSeen.has('America/Los_Angeles')).toBe(true)
    expect(tzSeen.has('UTC')).toBe(true)
  })
})

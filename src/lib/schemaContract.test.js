// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const MIGRATION_PATH = path.join(ROOT, 'supabase', 'migrations', '20261218170500_audit_bugfixes_and_indexes.sql')
const SCHEMA_PATH = path.join(ROOT, 'supabase', 'schema.sql')

function stripSqlComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
}

function extractFunctionBody(sql, fnName) {
  const re = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+(?:(?:public|private)\\.)?${fnName}\\s*\\([^)]*\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`,
    'i'
  )
  const match = sql.match(re)
  return match ? match[1] : null
}

describe('member/subscription hardening migration & schema.sql', () => {
  const migrationRaw = fs.readFileSync(MIGRATION_PATH, 'utf8')
  const schemaRaw = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const migrationCode = stripSqlComments(migrationRaw)
  const schemaCode = stripSqlComments(schemaRaw)

  it('migration is purely additive and contains no DROP statements', () => {
    expect(migrationCode.trim().length).toBeGreaterThan(0)
    expect(migrationCode).not.toMatch(/\bdrop\s+(?:table|index|trigger|function|policy|column|view|schema|constraint)\b/i)
  })

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    describe(`${label}: self-deactivation trigger guard`, () => {
      it('installs a BEFORE UPDATE OF active trigger on group_members', () => {
        expect(sql).toMatch(
          /create\s+(?:or\s+replace\s+)?trigger\s+\w+\s+before\s+update\s+of\s+active\s+on\s+(?:public\.)?group_members\s+for\s+each\s+row\s+execute\s+(?:function|procedure)\s+(?:(?:public|private)\.)?(\w+)\s*\(\s*\)/i
        )
      })

      it('blocks authenticated/anon from changing active in either direction for real accounts while allowing guests and SECURITY DEFINER', () => {
        const triggerMatch = sql.match(
          /before\s+update\s+of\s+active\s+on\s+(?:public\.)?group_members\s+for\s+each\s+row\s+execute\s+(?:function|procedure)\s+(?:(?:public|private)\.)?(\w+)\s*\(\s*\)/i
        )
        expect(triggerMatch).not.toBeNull()
        const fnName = triggerMatch[1]
        const body = extractFunctionBody(sql, fnName)
        expect(body).not.toBeNull()

        // Checks active actually changed (both directions, not only deactivation)
        expect(body).toMatch(
          /(?:old\.active\s+is\s+distinct\s+from\s+new\.active|new\.active\s+is\s+distinct\s+from\s+old\.active|new\.active\s*(?:<>|!=)\s*old\.active|old\.active\s*(?:<>|!=)\s*new\.active)/i
        )
        // Applies only to real accounts (user_id is not null), leaving guests archivable
        expect(body).toMatch(/(?:old|new)\.user_id\s+is\s+not\s+null/i)
        // Blocks API roles (authenticated and anon) while letting SECURITY DEFINER functions pass
        expect(body).toMatch(/['"]authenticated['"]/i)
        expect(body).toMatch(/['"]anon['"]/i)
        expect(body).toMatch(/raise\s+exception/i)
      })
    })

    describe(`${label}: generate_due_recurring_bills() active-member filtering`, () => {
      it('filters split_member_ids against active group_members in the same group and skips unshared bills while advancing next_due_date', () => {
        const body = extractFunctionBody(sql, 'generate_due_recurring_bills')
        expect(body).not.toBeNull()

        // Filters split_member_ids against active rows in group_members for that group
        expect(body).toMatch(/from\s+(?:public\.)?group_members\b/i)
        expect(body).toMatch(/group_id\s*=\s*\w+\.group_id/i)
        expect(body).toMatch(/(?:\w+\.)?active\s*=\s*true\b|\band\s+(?:\w+\.)?active\b/i)
        expect(body).toMatch(/split_member_ids/i)

        // Handles empty filtered split list (skips inserting unshared bill)
        expect(body).toMatch(/array_length|cardinality/i)
        // Still advances next_due_date on recurring_bills
        expect(body).toMatch(/update\s+(?:public\.)?recurring_bills\s+set\s+next_due_date\b/i)
      })

      it('pauses a subscription whose payer is no longer an active member of the group, instead of generating it', () => {
        const body = extractFunctionBody(sql, 'generate_due_recurring_bills')
        // Checks paid_by against an active member of the template's own group
        expect(body).toMatch(/gm\.id\s*=\s*t\.paid_by[\s\S]*?gm\.group_id\s*=\s*t\.group_id[\s\S]*?gm\.active/i)
        // ...and if not, switches the subscription off and skips it, before any bill is inserted
        const pause = body.search(/update\s+recurring_bills\s+set\s+active\s*=\s*false\s+where\s+id\s*=\s*t\.id;\s*continue;/i)
        expect(pause).toBeGreaterThan(-1)
        expect(pause).toBeLessThan(body.search(/insert\s+into\s+bills/i))
      })
    })

    describe(`${label}: 5 required indexes`, () => {
      const ifNotExists = label === 'migration' ? 'if\\s+not\\s+exists\\s+' : '(?:if\\s+not\\s+exists\\s+)?'

      it('creates bills(recurring_bill_id) partial index', () => {
        expect(sql).toMatch(
          new RegExp(
            `create\\s+index\\s+${ifNotExists}\\w+\\s+on\\s+(?:public\\.)?bills\\s*\\(\\s*recurring_bill_id\\s*\\)\\s+where\\s+recurring_bill_id\\s+is\\s+not\\s+null\\b`,
            'i'
          )
        )
      })

      it('creates recurring_bills(category_id) partial index', () => {
        expect(sql).toMatch(
          new RegExp(
            `create\\s+index\\s+${ifNotExists}\\w+\\s+on\\s+(?:public\\.)?recurring_bills\\s*\\(\\s*category_id\\s*\\)\\s+where\\s+category_id\\s+is\\s+not\\s+null\\b`,
            'i'
          )
        )
      })

      it('creates recurring_bills(paid_by) index', () => {
        expect(sql).toMatch(
          new RegExp(
            `create\\s+index\\s+${ifNotExists}\\w+\\s+on\\s+(?:public\\.)?recurring_bills\\s*\\(\\s*paid_by\\s*\\)\\s*;`,
            'i'
          )
        )
      })

      it('creates recurring_bills(next_due_date) partial index where active', () => {
        expect(sql).toMatch(
          new RegExp(
            `create\\s+index\\s+${ifNotExists}\\w+\\s+on\\s+(?:public\\.)?recurring_bills\\s*\\(\\s*next_due_date\\s*\\)\\s+where\\s+active(?:\\s*=\\s*true)?\\s*;`,
            'i'
          )
        )
      })

      it('creates group_members(claim_token) partial index', () => {
        expect(sql).toMatch(
          new RegExp(
            `create\\s+(?:unique\\s+)?index\\s+${ifNotExists}\\w+\\s+on\\s+(?:public\\.)?group_members\\s*\\(\\s*claim_token\\s*\\)\\s+where\\s+claim_token\\s+is\\s+not\\s+null\\b`,
            'i'
          )
        )
      })
    })
  }

  describe('schema.sql comment drift fixes', () => {
    it('no longer claims there are no scheduled jobs', () => {
      expect(schemaRaw).not.toMatch(/no\s+scheduled\s+jobs/i)
    })

    it('no longer references the stale bare add_indexes.sql filename', () => {
      expect(schemaRaw).not.toMatch(/(?<![0-9_])add_indexes\.sql\b/i)
    })
  })
})

describe('db hardening batch 1 migration & schema.sql', () => {
  const batch1Path = path.join(ROOT, 'supabase', 'migrations', '20261218193500_db_hardening_batch_1.sql')
  const migrationCode = stripSqlComments(fs.readFileSync(batch1Path, 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  it('scopes every CREATE POLICY in schema.sql explicitly to authenticated', () => {
    const policies = [...schemaCode.matchAll(/create\s+policy\s+"([^"]+)"\s+on\s+([a-z_]+)[\s\S]*?;/gi)]
    expect(policies.length).toBeGreaterThanOrEqual(26)
    const unscoped = policies.filter((m) => !/\bto\s+authenticated\b/i.test(m[0])).map((m) => `${m[2]}:${m[1]}`)
    expect(unscoped).toEqual([])
  })

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    describe(`${label}: privileges, uniqueness, CHECKs, and FK ON DELETE rules`, () => {
      it('revokes public table privileges from anon', () => {
        expect(sql).toMatch(/revoke\s+all\s+on\s+all\s+tables\s+in\s+schema\s+public\s+from\s+anon\s*;/i)
        expect(sql).toMatch(/alter\s+default\s+privileges\s+in\s+schema\s+public\s+revoke\s+all\s+on\s+tables\s+from\s+anon\s*;/i)
      })

      it('enforces unique personal group per user and unique guest claim tokens', () => {
        expect(sql).toMatch(
          /create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?groups_one_personal_per_user_idx\s+on\s+(?:public\.)?groups\s*\(\s*created_by\s*\)\s+where\s+is_personal/i
        )
        expect(sql).toMatch(
          /create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?group_members_claim_token_idx\s+on\s+(?:public\.)?group_members\s*\(\s*claim_token\s*\)\s+where\s+claim_token\s+is\s+not\s+null/i
        )
        expect(sql).toMatch(
          /create\s+index\s+(?:if\s+not\s+exists\s+)?groups_admin_id_idx\s+on\s+(?:public\.)?groups\s*\(\s*admin_id\s*\)/i
        )
      })

      it('guards user-acting SECURITY DEFINER RPCs against null auth.uid() and locks claim rows FOR UPDATE', () => {
        for (const fn of ['create_group', 'get_or_create_personal_group', 'join_group_by_code', 'claim_guest_profile']) {
          const body = extractFunctionBody(sql, fn)
          expect(body, `${fn} missing in ${label}`).not.toBeNull()
          expect(body, `${fn} missing null auth.uid() guard`).toMatch(/if\s+\w+\s+is\s+null\s+then\s+raise\s+exception/i)
        }
        const claimBody = extractFunctionBody(sql, 'claim_guest_profile')
        expect(claimBody).toMatch(/\bfor\s+update\b/i)
        const personalBody = extractFunctionBody(sql, 'get_or_create_personal_group')
        expect(personalBody).toMatch(/exception\s+when\s+unique_violation\s+then/i)
      })

      it('defines all core CHECK constraints without restricting negative item/bill_payer amounts', () => {
        for (const name of [
          'payments_amount_positive',
          'payments_distinct_members',
          'item_shares_shares_positive',
          'recurring_bills_amount_positive',
          'recurring_bills_day_of_month_valid',
          'profiles_display_name_not_blank',
          'groups_name_not_blank',
          'categories_name_not_blank',
          'group_members_display_name_not_blank',
        ]) {
          expect(sql, `${name} missing in ${label}`).toMatch(new RegExp(`\\b${name}\\b`, 'i'))
        }
        expect(sql).not.toMatch(/unit_price\s*>=\s*0|total_price\s*>=\s*0/i)
        expect(sql).not.toMatch(/bill_payers_amount_positive/i)
      })

      it('uses ON DELETE NO ACTION on item_shares.member_id', () => {
        const itemShares = sql.match(/create table item_shares \([\s\S]*?\n\);/i)?.[0] ?? sql
        expect(itemShares).not.toMatch(/member_id\s+uuid\s+not\s+null\s+references\s+(?:public\.)?group_members\s*\(\s*id\s*\)\s+on\s+delete\s+cascade/i)
        expect(sql).toMatch(/on\s+delete\s+no\s+action/i)
      })

      it('uses IS DISTINCT FROM in every admin-gated RPC so NULL admin_id rejects non-admins', () => {
        for (const fn of [
          'remove_group_member',
          'transfer_admin',
          'delete_guest_permanently',
          'delete_all_group_bills',
          'delete_group',
        ]) {
          const body = extractFunctionBody(sql, fn)
          expect(body, `${fn} missing in ${label}`).not.toBeNull()
          expect(body, `${fn} uses <> against current_admin_id`).not.toMatch(/caller_participant_id\s*<>\s*current_admin_id/i)
          expect(body, `${fn} missing IS DISTINCT FROM current_admin_id`).toMatch(
            /caller_participant_id\s+is\s+distinct\s+from\s+current_admin_id/i
          )
        }
      })
    })
  }
})

describe('stats RPCs migration & schema.sql', () => {
  const migrationsDir = path.join(ROOT, 'supabase', 'migrations')
  const statsFiles = fs.readdirSync(migrationsDir).filter((f) => /^\d{14}_stats_rpcs\.sql$/.test(f))
  const fixtureDir = path.join(ROOT, 'supabase', 'db-checks', 'fixtures')

  // The whole statement (signature, attributes and body), unlike extractFunctionBody.
  function extractFunctionBlock(sql, fnName) {
    const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${fnName}\\s*\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$[^;]*;`, 'i')
    const match = sql.match(re)
    return match ? match[0] : null
  }

  it('adds exactly one *_stats_rpcs.sql migration, newer than the audit migration', () => {
    expect(statsFiles).toHaveLength(1)
    expect(statsFiles[0].slice(0, 14) > '20261218170500').toBe(true)
  })

  const migrationCode = stripSqlComments(fs.readFileSync(path.join(migrationsDir, statsFiles[0]), 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  it('is purely additive: no DROP, CREATE TABLE, ALTER TABLE, CREATE POLICY or CREATE INDEX', () => {
    expect(migrationCode).not.toMatch(/\bdrop\b/i)
    expect(migrationCode).not.toMatch(/\bcreate\s+table\b/i)
    expect(migrationCode).not.toMatch(/\balter\s+table\b/i)
    expect(migrationCode).not.toMatch(/\bcreate\s+policy\b/i)
    expect(migrationCode).not.toMatch(/\bcreate\s+(?:unique\s+)?index\b/i)
  })

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    it(`${label} defines get_group_stats and get_account_stats with the security attributes and guards`, () => {
      const common = [/\breturns\s+jsonb\b/i, /\blanguage\s+plpgsql\b/i, /\bstable\b/i, /\bsecurity\s+definer\b/i, /\bset\s+search_path\s*=\s*'?public'?\b/i, /22023/]

      const groupFn = extractFunctionBlock(sql, 'get_group_stats')
      expect(groupFn, `${label}: get_group_stats missing`).not.toBeNull()
      expect(groupFn).toMatch(/get_group_stats\s*\(\s*target_group_id\s+uuid\s*,\s*time_zone\s+text\s*\)/i)
      expect(groupFn).toMatch(/is_group_member\s*\(\s*target_group_id\s*\)/i)
      expect(groupFn).toMatch(/\breturn\s+null\b/i)
      for (const re of common) expect(groupFn).toMatch(re)

      const accountFn = extractFunctionBlock(sql, 'get_account_stats')
      expect(accountFn, `${label}: get_account_stats missing`).not.toBeNull()
      expect(accountFn).toMatch(/get_account_stats\s*\(\s*time_zone\s+text\s*\)/i)
      expect(accountFn).toMatch(/auth\.uid\s*\(\s*\)/i)
      expect(accountFn).toMatch(/42501/)
      for (const re of common) expect(accountFn).toMatch(re)
    })
  }

  it('revokes execute from public and anon and grants it to authenticated on both RPCs', () => {
    for (const sig of ['public\\.get_group_stats\\s*\\(\\s*uuid\\s*,\\s*text\\s*\\)', 'public\\.get_account_stats\\s*\\(\\s*text\\s*\\)']) {
      const revoked = (migrationCode.match(new RegExp(`revoke\\s+(?:all|execute)\\s+on\\s+function\\s+${sig}\\s+from\\s+[^;]*;`, 'gi')) || []).join(' ')
      expect(revoked).toMatch(/\bpublic\b/i)
      expect(revoked).toMatch(/\banon\b/i)
      expect(migrationCode).toMatch(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+${sig}\\s+to\\s+[^;]*\\bauthenticated\\b[^;]*;`, 'i'))
    }
  })

  it('has parity fixtures covering both RPCs and three zones, with whole-cent golden payloads', () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'stats-parity.json'), 'utf8'))
    const golden = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'stats-parity.expected.json'), 'utf8'))
    for (const table of ['users', 'groups', 'group_members', 'categories', 'bills', 'items', 'item_shares', 'bill_payers', 'payments', 'departure_snapshots']) {
      expect(Array.isArray(fixture[table]), `fixture.${table}`).toBe(true)
    }
    const cents = []
    const collect = (payload) => {
      for (const d of payload.days ?? []) {
        cents.push(d.total, d.bill_count, d.paid, d.consumed, ...Object.values(d.categories ?? {}))
        for (const m of Object.values(d.members ?? {})) cents.push(m.paid, m.consumed)
        for (const b of d.top_bills ?? []) cents.push(b.total)
      }
      for (const g of payload.groups ?? []) cents.push(g.balance)
      for (const dep of payload.departed ?? []) {
        cents.push(dep.balance)
        collect(dep)
      }
    }
    const fns = new Set()
    const zones = new Set()
    for (const c of fixture.cases) {
      fns.add(c.fn)
      if (c.args?.time_zone) zones.add(c.args.time_zone)
      if (golden[c.name]) collect(golden[c.name])
    }
    expect([...fns].sort()).toEqual(['get_account_stats', 'get_group_stats'])
    for (const zone of ['Europe/Rome', 'America/Los_Angeles', 'UTC']) expect(zones.has(zone)).toBe(true)
    expect(cents.filter((v) => v !== undefined).every(Number.isInteger)).toBe(true)
  })
})

describe('shared group budgets migration & schema.sql', () => {
  const migrationsDir = path.join(ROOT, 'supabase', 'migrations')
  const files = fs.readdirSync(migrationsDir).filter((f) => /^\d{14}_shared_group_budgets\.sql$/.test(f))

  it('adds exactly one *_shared_group_budgets.sql migration newer than stats_rpcs and purely additive', () => {
    expect(files).toHaveLength(1)
    expect(files[0].slice(0, 14) > '20261219120000').toBe(true)
    const migrationCode = stripSqlComments(fs.readFileSync(path.join(migrationsDir, files[0]), 'utf8'))
    expect(migrationCode).not.toMatch(/\bdrop\b/i)
    expect(migrationCode).not.toMatch(/\btruncate\b/i)
  })

  const migrationCode = stripSqlComments(fs.readFileSync(path.join(migrationsDir, files[0]), 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    it(`${label} defines group_budgets_enabled, group_budgets table with RLS, is_group_admin, and set_group_budgets_enabled`, () => {
      expect(sql).toMatch(/\bgroup_budgets_enabled\s+boolean\s+not\s+null\s+default\s+false\b/i)
      expect(sql).toMatch(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?group_budgets\b/i)
      expect(sql).toMatch(/alter\s+table\s+(?:public\.)?group_budgets\s+enable\s+row\s+level\s+security/i)
      expect(sql).toMatch(/create\s+(?:or\s+replace\s+)?function\s+public\.is_group_admin\s*\(\s*target_group_id\s+uuid\s*\)/i)
      expect(sql).toMatch(/create\s+(?:or\s+replace\s+)?function\s+public\.set_group_budgets_enabled\s*\(\s*target_group_id\s+uuid\s*,\s*enabled\s+boolean\s*\)/i)
      const toggleBody = extractFunctionBody(sql, 'set_group_budgets_enabled')
      expect(toggleBody).toMatch(/auth\.uid\s*\(\s*\)\s+is\s+null/i)
      expect(toggleBody).toMatch(/caller_participant_id\s+is\s+distinct\s+from\s+current_admin_id/i)
    })
  }

  it('revokes anon table/function privileges and keeps groups UPDATE restricted to name', () => {
    expect(migrationCode).toMatch(/revoke\s+all\s+on\s+table\s+public\.group_budgets\s+from\s+anon/i)
    expect(migrationCode).toMatch(/revoke\s+execute\s+on\s+function\s+public\.is_group_admin\s*\(\s*uuid\s*\)\s+from\s+public\s*,\s*anon/i)
    expect(migrationCode).toMatch(/revoke\s+execute\s+on\s+function\s+public\.set_group_budgets_enabled\s*\(\s*uuid\s*,\s*boolean\s*\)\s+from\s+public\s*,\s*anon/i)
    expect(schemaCode).toMatch(/grant\s+update\s*\(\s*name\s*\)\s+on\s+groups\s+to\s+authenticated/i)
  })
})

describe('db hardening batch 2 migration & schema.sql', () => {
  const batch2Path = path.join(ROOT, 'supabase', 'migrations', '20261220180000_db_hardening_batch_2.sql')
  const migrationCode = stripSqlComments(fs.readFileSync(batch2Path, 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    describe(`${label}: private schema, composite FKs, claim tokens & atomic RPCs`, () => {
      it('isolates internal helpers inside the non-exposed private schema', () => {
        expect(sql).toMatch(/create\s+schema\s+if\s+not\s+exists\s+private\s*;/i)
        expect(sql).toMatch(/revoke\s+all\s+on\s+schema\s+private\s+from\s+public\s*,\s*anon\s*;/i)
        for (const fn of [
          'is_group_member',
          'handle_new_user',
          'guard_member_active_change',
          'prevent_group_id_change',
          'recurring_next_due',
          'generate_due_recurring_bills',
        ]) {
          expect(sql, `private.${fn} missing in ${label}`).toMatch(
            new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+private\\.${fn}\\s*\\(`, 'i')
          )
        }
      })

      it('enforces same-group composite FKs with column-specific ON DELETE SET NULL (category_id)', () => {
        for (const name of [
          'group_members_group_id_id_key',
          'categories_group_id_id_key',
          'bills_paid_by_same_group_fkey',
          'bills_category_same_group_fkey',
          'payments_from_member_same_group_fkey',
          'payments_to_member_same_group_fkey',
          'recurring_bills_paid_by_same_group_fkey',
          'recurring_bills_category_same_group_fkey',
          'group_budgets_category_same_group_fkey',
        ]) {
          expect(sql, `${name} missing in ${label}`).toMatch(new RegExp(`\\b${name}\\b`, 'i'))
        }
        expect(sql).toMatch(/on\s+delete\s+set\s+null\s*\(\s*category_id\s*\)/i)
      })

      it('attaches immutable group_id triggers on all six group-scoped tables', () => {
        for (const table of ['bills', 'payments', 'categories', 'group_members', 'recurring_bills', 'group_budgets']) {
          expect(sql, `group_id trigger missing on ${table} in ${label}`).toMatch(
            new RegExp(`before\\s+update\\s+of\\s+group_id\\s+on\\s+(?:public\\.)?${table}\\b`, 'i')
          )
        }
      })

      it('defines server-side claim token, atomic bill payers, and recurring delete RPCs with auth guards and grants', () => {
        for (const fn of ['get_or_create_guest_claim_token', 'set_bill_payers', 'delete_recurring_bill']) {
          const body = extractFunctionBody(sql, fn)
          expect(body, `${fn} missing in ${label}`).not.toBeNull()
          expect(body, `${fn} missing null auth.uid() guard`).toMatch(/if\s+\w+\s+is\s+null\s+then\s+raise\s+exception/i)
          expect(sql, `${fn} missing revoke from public, anon`).toMatch(
            new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+from\\s+public\\s*,\\s*anon\\s*;`, 'i')
          )
          expect(sql, `${fn} missing grant to authenticated`).toMatch(
            new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+to\\s+authenticated\\s*;`, 'i')
          )
        }
      })

      it('removes claim_token from direct group_members UPDATE grants and widens invite_code default to 16 hex chars', () => {
        expect(sql).toMatch(
          /grant\s+update\s*\(\s*display_name\s*,\s*active\s*,\s*avatar_icon\s*\)\s+on\s+(?:public\.)?group_members\s+to\s+authenticated\s*;/i
        )
        expect(sql).not.toMatch(/grant\s+update\s*\([^)]*claim_token[^)]*\)\s+on\s+(?:public\.)?group_members/i)
        expect(sql).toMatch(/substr\(\s*replace\(\s*gen_random_uuid\(\)::text\s*,\s*'-'\s*,\s*''\s*\)\s*,\s*1\s*,\s*16\s*\)/i)
      })
    })
  }
})

describe('multi-currency and user time zones migration & schema.sql', () => {
  const migPath = path.join(ROOT, 'supabase', 'migrations', '20261220190000_multi_currency_and_timezones.sql')
  const migrationCode = stripSqlComments(fs.readFileSync(migPath, 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  it('migration is strictly additive and contains no DROP statements', () => {
    expect(migrationCode.trim().length).toBeGreaterThan(0)
    expect(migrationCode).not.toMatch(/\bdrop\s+(?:table|index|trigger|function|policy|column|view|schema|constraint)\b/i)
  })

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    describe(`${label}: currency_code, time_zone & RPC guards`, () => {
      it('adds ISO 4217 currency_code checks on groups and departure_snapshots plus profiles.time_zone validation', () => {
        expect(sql).toMatch(/\bgroups_currency_code_iso\b/i)
        expect(sql).toMatch(/\bdeparture_snapshots_currency_code_iso\b/i)
        expect(sql).toMatch(/\bvalidate_profile_time_zone\b/i)
        expect(sql).toMatch(/\bpg_timezone_names\b/i)
      })

      it('gates set_group_currency to group admin using IS DISTINCT FROM and locks down RPC grants', () => {
        const setCurBody = extractFunctionBody(sql, 'set_group_currency')
        expect(setCurBody).not.toBeNull()
        expect(setCurBody).toMatch(/caller_participant_id\s+is\s+distinct\s+from\s+current_admin_id/i)
        expect(setCurBody).not.toMatch(/caller_participant_id\s*<>\s*current_admin_id/i)

        for (const fn of [
          'set_group_currency',
          'get_or_create_personal_group_with_currency',
          'set_profile_time_zone',
          'get_my_time_zone',
        ]) {
          const body = extractFunctionBody(sql, fn)
          expect(body, `${fn} missing in ${label}`).not.toBeNull()
          expect(body, `${fn} missing null auth.uid() guard`).toMatch(/if\s+\w+\s+is\s+null\s+then\s+raise\s+exception/i)
          expect(sql, `${fn} missing revoke from public, anon`).toMatch(
            new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+from\\s+public\\s*,\\s*anon\\s*;`, 'i')
          )
          expect(sql, `${fn} missing grant to authenticated`).toMatch(
            new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+to\\s+authenticated\\s*;`, 'i')
          )
        }
      })
    })
  }
})

describe('offline draft RPCs migration & schema.sql', () => {
  const migPath = path.join(ROOT, 'supabase', 'migrations', '20261221010000_offline_draft_rpcs.sql')
  const migrationCode = stripSqlComments(fs.readFileSync(migPath, 'utf8'))
  const schemaCode = stripSqlComments(fs.readFileSync(SCHEMA_PATH, 'utf8'))

  it('migration is purely additive and contains no DROP statements', () => {
    expect(migrationCode.trim().length).toBeGreaterThan(0)
    expect(migrationCode).not.toMatch(/\bdrop\s+(?:table|index|trigger|function|policy|column|view|schema|constraint)\b/i)
  })

  for (const [label, sql] of [
    ['migration', migrationCode],
    ['schema.sql', schemaCode],
  ]) {
    it(`${label} defines create_bill_draft and create_payment_draft with auth/membership guards, idempotency, and locked-down grants`, () => {
      for (const fn of ['create_bill_draft', 'create_payment_draft']) {
        const body = extractFunctionBody(sql, fn)
        expect(body, `${fn} missing in ${label}`).not.toBeNull()
        expect(body, `${fn} missing null auth.uid() guard`).toMatch(/if\s+\w+\s+is\s+null\s+then\s+raise\s+exception/i)
        expect(body, `${fn} missing is_group_member check`).toMatch(/private\.is_group_member\s*\(\s*p_group_id\s*\)/i)
        expect(body, `${fn} missing advisory lock`).toMatch(/pg_advisory_xact_lock/i)
        expect(body, `${fn} missing cross-group conflict guard`).toMatch(/existing_group_id\s*<>\s*p_group_id/i)
        expect(sql, `${fn} missing revoke from public, anon`).toMatch(
          new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+from\\s+public\\s*,\\s*anon\\s*;`, 'i')
        )
        expect(sql, `${fn} missing grant to authenticated`).toMatch(
          new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${fn}\\s*\\([^)]*\\)\\s+to\\s+authenticated\\s*;`, 'i')
        )
      }
    })
  }
})

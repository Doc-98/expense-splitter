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
    `create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${fnName}\\s*\\([^)]*\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`,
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
          /create\s+(?:or\s+replace\s+)?trigger\s+\w+\s+before\s+update\s+of\s+active\s+on\s+(?:public\.)?group_members\s+for\s+each\s+row\s+execute\s+(?:function|procedure)\s+(?:public\.)?(\w+)\s*\(\s*\)/i
        )
      })

      it('blocks authenticated/anon from changing active in either direction for real accounts while allowing guests and SECURITY DEFINER', () => {
        const triggerMatch = sql.match(
          /before\s+update\s+of\s+active\s+on\s+(?:public\.)?group_members\s+for\s+each\s+row\s+execute\s+(?:function|procedure)\s+(?:public\.)?(\w+)\s*\(\s*\)/i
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
        expect(sql).not.toMatch(/member_id\s+uuid\s+not\s+null\s+references\s+(?:public\.)?group_members\s*\(\s*id\s*\)\s+on\s+delete\s+cascade/i)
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

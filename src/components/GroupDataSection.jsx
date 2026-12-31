import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fetchDraft } from '../lib/bankImportDrafts'
import { useOnlineStatus } from '../lib/onlineStatus'
import { uncategorizedHint, useUncategorizedCount } from '../lib/useUncategorizedCount'
import { Card, Leads, Note } from './SettingsParts'
import { ImportIcon, ReceiptIcon, TagIcon } from './icons'

// Group settings > Import and tidy up. A bank statement only goes into your
// Personal space: it says nothing about who else a bill was for.
export default function GroupDataSection({ isPersonal }) {
  const { groupId } = useParams()
  const { isOnline } = useOnlineStatus()

  // { reviewedCount, totalReviewable } for an unfinished bank statement
  // import, or null — see bank_import_drafts in schema.sql. Only fetched
  // for a personal space (the only place the feature's offered).
  const [bankImportDraft, setBankImportDraft] = useState(null)

  const loadBankImportDraft = useCallback(async () => {
    const draft = await fetchDraft(groupId)
    if (!draft) {
      setBankImportDraft(null)
      return
    }
    const totalReviewable = draft.transactions.filter((t) => t.direction === 'debit').length
    const reviewedCount = draft.review.filter((r, i) => draft.transactions[i].direction === 'debit' && r.reviewed).length
    setBankImportDraft({ reviewedCount, totalReviewable })
  }, [groupId])

  useEffect(() => {
    if (isPersonal && isOnline) loadBankImportDraft()
  }, [isPersonal, isOnline, loadBankImportDraft])

  const uncategorized = useUncategorizedCount(groupId)
  const left = bankImportDraft && bankImportDraft.totalReviewable - bankImportDraft.reviewedCount

  return (
    <>
      <Card>
        {isPersonal && (
          <Leads
            Icon={ReceiptIcon}
            label={bankImportDraft ? 'Resume your bank statement' : 'Import a bank statement'}
            hint={
              bankImportDraft
                ? `${left} of ${bankImportDraft.totalReviewable} transactions left to review`
                : 'CSV, Excel or PDF, reviewed before anything is added'
            }
            to={`/groups/${groupId}/import-bank-statement`}
            disabled={!isOnline}
          />
        )}
        <Leads
          Icon={ImportIcon}
          label="Bring in bills from Splitwise"
          hint="Checked before anything is added, and easy to take back"
          to={`/groups/${groupId}/import`}
          disabled={!isOnline}
        />
        <Leads
          Icon={TagIcon}
          label="Categorize older bills"
          hint={uncategorizedHint(uncategorized)}
          to={`/groups/${groupId}/categorize`}
          disabled={!isOnline}
        />
      </Card>
      {!isOnline && <Note>These need a connection.</Note>}
    </>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { fetchDraft } from '../lib/bankImportDrafts'
import { groupViewCache } from '../lib/groupViewCache'
import { moneyBills } from '../lib/handedMoney'
import { useOnlineStatus } from '../lib/onlineStatus'
import { uncategorizedHint, useUncategorizedCount } from '../lib/useUncategorizedCount'
import { Card, Leads, Note } from './SettingsParts'
import { ImportIcon, ReceiptIcon, SettleIcon, TagIcon } from './icons'

// Group settings > Import and tidy up. A bank statement only goes into your
// Personal space: it says nothing about who else a bill was for. There,
// nobody hands anybody money either.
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
  // As far as the group's own list knows; the page itself looks again.
  const [listed] = useState(() => groupViewCache.get(groupId)?.bills)
  const money = listed && moneyBills(listed).length
  const moneyHint = money ? `${money} ${money === 1 ? 'looks' : 'look'} like money handed over` : 'Money handed over that counts as spending'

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
        {!isPersonal && (
          <Leads
            Icon={SettleIcon}
            label="Payments among your bills"
            hint={moneyHint}
            to={`/groups/${groupId}/payments-among-bills`}
            disabled={!isOnline}
          />
        )}
        <Leads
          Icon={TagIcon}
          label="Sort bills into categories"
          hint={uncategorizedHint(uncategorized)}
          to={`/groups/${groupId}/categorize`}
          disabled={!isOnline}
        />
      </Card>
      {!isOnline && <Note>These need a connection.</Note>}
    </>
  )
}

import { Link } from 'react-router-dom'
import { lastMonthKey, monthName } from '../lib/monthStory'
import { lastStorySeen } from '../lib/storySeen'
import { ArrowRightIcon } from './icons'

// How far into a new month the last one is still news.
const LAST_DAY = 10

// "Your November is ready" on the home page: for the first days of a month,
// until it's been opened once. The story stays on Your stats after that.
// `months`: the months with any spending ("2026-11").
export default function MonthStoryInvite({ months = [], now = new Date() }) {
  const month = lastMonthKey(now)
  if (now.getDate() > LAST_DAY || !months.includes(month) || lastStorySeen() >= month) return null
  return (
    <Link to={`/stats/month?m=${month}`} className="story-invite">
      <span>
        <strong>Your {monthName(month, now)} is ready</strong>
        <span className="story-invite-note">A minute's look back at it</span>
      </span>
      <ArrowRightIcon size={18} />
    </Link>
  )
}

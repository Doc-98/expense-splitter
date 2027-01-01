import { Outlet, useParams } from 'react-router-dom'

// Layout route for the pages that hold on to work in progress (a file being
// brought in, bills being sorted): straight from one group to another they
// start afresh, so nothing of the first ends up in the second.
export default function PerGroup() {
  return <Outlet key={useParams().groupId} />
}

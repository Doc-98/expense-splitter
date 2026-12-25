import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { LoadingState, SkeletonRows } from './Skeleton'
import { isPageLoading } from '../lib/launchGate'

describe('LoadingState launchGate integration', () => {
  it('marks the page as loading while mounted and clears it on unmount', () => {
    expect(isPageLoading()).toBe(false)
    const { unmount } = render(
      <LoadingState label="Loading bills…">
        <SkeletonRows count={2} />
      </LoadingState>
    )
    expect(isPageLoading()).toBe(true)
    unmount()
    expect(isPageLoading()).toBe(false)
  })

  it('stays loading until the last mounted LoadingState unmounts', () => {
    const first = render(
      <LoadingState label="Loading groups…">
        <SkeletonRows count={1} />
      </LoadingState>
    )
    const second = render(
      <LoadingState label="Loading balances…">
        <SkeletonRows count={1} />
      </LoadingState>
    )
    expect(isPageLoading()).toBe(true)

    first.unmount()
    expect(isPageLoading()).toBe(true)

    second.unmount()
    expect(isPageLoading()).toBe(false)
  })
})

import { useState } from 'react'
import { currentStrategySummary } from './receipt-parsing'
import { readReceipt, serviceName } from './readReceipt'

// Reads a receipt onto a bill that's already saved, with the service chosen
// in Scan settings. `reading` is null, or { service, progress, found } while
// it does. `onScanned(items, total, onDevice)`.
export function useBillScan({ groupId, title, categories, onScanned }) {
  const [reading, setReading] = useState(null)
  const [problem, setProblem] = useState(null)

  async function scan(file) {
    const { id, badge } = currentStrategySummary()
    const update = (more) => setReading((now) => ({ ...now, ...more }))
    setReading({ service: serviceName(id), progress: null, found: 0 })
    setProblem(null)
    try {
      const { items, total } = await readReceipt({
        file,
        serviceId: id,
        groupId,
        categories,
        title,
        onProgress: (progress) => update({ progress }),
        onItems: (found) => update({ found: found.length }),
      })
      await onScanned(items, total, badge === 'device')
    } catch (err) {
      setProblem(err.message || 'Could not read that receipt.')
    } finally {
      setReading(null)
    }
  }

  return { reading, problem, setProblem, scan }
}

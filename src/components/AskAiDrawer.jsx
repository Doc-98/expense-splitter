import { useState } from 'react'
import { Link } from 'react-router-dom'
import { classifyTitles, resolveClassifyStrategy } from '../lib/billCategorization'
import { loadErrorMessage } from '../lib/loadErrorMessage'
import { getReceiptSettings, setReceiptSettings } from '../lib/receiptSettings'
import Drawer from './Drawer'

// Before the names still without a category go to the AI service set up for
// receipts: what it gets, and a place to tell it about them. `names` are only
// names: no amounts, dates or people. `onAnswers` gets a Map from a name to
// a category's name, or null.
export default function AskAiDrawer({ names, categories, onAnswers, onClose }) {
  const [hint, setHint] = useState(() => getReceiptSettings().categorizeHint)
  const [asking, setAsking] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [error, setError] = useState(null)
  const isSetUp = Boolean(resolveClassifyStrategy())

  async function ask() {
    setAsking(true)
    setError(null)
    setReceiptSettings({ categorizeHint: hint })
    try {
      const answers = await classifyTitles(
        names,
        categories.map((c) => c.name),
        undefined,
        hint
      )
      onAnswers(answers)
      setAnswered(true)
    } catch (err) {
      setError(loadErrorMessage(err))
    } finally {
      setAsking(false)
    }
  }

  return (
    <Drawer title={isSetUp ? 'Ask AI' : 'No AI service yet'} done={answered} locked={asking} onClose={onClose}>
      {() =>
        isSetUp ? (
          <>
            <p className="muted">
              It guesses from the name alone, for {names.length === 1 ? 'the one name' : `all ${names.length} names`} still without a category.
              It doesn&apos;t see amounts, dates or people, and you still choose.
            </p>
            <label className="sort-hint">
              Anything it should know? (optional)
              <textarea
                className="drawer-note"
                rows={3}
                value={hint}
                disabled={asking}
                placeholder="“Gas” is the gas bill, not fuel. “Iliad” is our internet."
                onChange={(e) => setHint(e.target.value)}
              />
            </label>
            {error && (
              <p className="status-error" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="btn-primary drawer-done" disabled={asking} onClick={ask}>
              {asking ? 'Asking…' : 'Ask'}
            </button>
          </>
        ) : (
          <>
            <p className="muted">
              It can guess categories with the same service that reads your receipts, once you&apos;ve chosen Claude, Gemini or Ollama there.
              What you&apos;ve sorted so far stays while you do.
            </p>
            <Link to="/scan-settings" className="btn-primary drawer-done sort-set-up">
              Set it up
            </Link>
          </>
        )
      }
    </Drawer>
  )
}

import { useState } from 'react'
import { getReceiptSettings, setReceiptSettings } from '../lib/receiptSettings'
import { DEFAULT_MODELS } from '../lib/aiClients'
import { Cap, Card, Fold, Note, Words } from './SettingsParts'

// The codes the reader on the device knows them by.
const LANGUAGES = [
  ['ita', 'Italian'],
  ['eng', 'English'],
]

// The actual "how should receipts be scanned" UI/logic, pulled out of what
// used to be ScanSettings.jsx's whole page so it can be reused two ways:
// standalone at /scan-settings (still there, for the existing deep links
// from NewBill.jsx and CategorizeBills.jsx), and collapsed inside
// the Settings page for anyone browsing in from there instead.
// ScanSettings.jsx itself is now just this plus a page header — see it for
// that wrapper.
export default function ScanSettingsSection() {
  const [settings, setSettings] = useState(getReceiptSettings())
  const [saved, setSaved] = useState(false)

  function update(partial) {
    const next = setReceiptSettings(partial)
    setSettings(next)
    setSaved(true)
    setTimeout(() => setSaved(false), 1200)
  }

  const chosen = settings.strategyId
  const pick = (strategyId) => () => update({ strategyId })
  const languages = settings.ocrLanguage.split('+').filter(Boolean)
  // Always at least one: the reader can't do without.
  function toggleLanguage(code) {
    const next = languages.includes(code) ? languages.filter((l) => l !== code) : [...languages, code]
    if (next.length > 0) update({ ocrLanguage: next.join('+') })
  }
  const own = languages.filter((code) => !LANGUAGES.some(([known]) => known === code))

  return (
    <>
      <Cap id="scan-readers">Who reads your receipts</Cap>
      {/* Real radio buttons, hidden behind the ring, so arrow keys move
          through them as they should. */}
      <Card role="radiogroup" aria-labelledby="scan-readers">
        <Reader label="This device" hint="Free, nothing to set up" checked={chosen === 'spatial'} onSelect={pick('spatial')}>
          <Note>
            Best with a well-lit receipt that has the items on the left and the prices on the right, like most have.
          </Note>
          <div role="group" aria-label="Languages on your receipts">
            <span className="set-sub">Languages on your receipts</span>
            <div className="set-chips">
              {[...LANGUAGES, ...own.map((code) => [code, code])].map(([code, name]) => (
                <button
                  key={code}
                  type="button"
                  className="set-chip"
                  aria-pressed={languages.includes(code)}
                  onClick={() => toggleLanguage(code)}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        </Reader>

        <Reader label="Google Gemini" hint="Reads more, needs your key" checked={chosen === 'gemini'} onSelect={pick('gemini')}>
          <TextSetting
            label="Gemini API key"
            type="password"
            value={settings.geminiApiKey}
            onChange={(geminiApiKey) => update({ geminiApiKey })}
            placeholder="AIza…"
          />
          <Note>
            Free from{' '}
            <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>
            . The free plan is plenty for a household, but on it Google can use what you send to improve its products.
            Make sure the key is restricted to the Gemini API, as new ones are: Google is retiring the others.
          </Note>
          <TextSetting
            label="Model"
            value={settings.geminiModel}
            onChange={(geminiModel) => update({ geminiModel })}
            placeholder={DEFAULT_MODELS.gemini}
          />
          <Note>Only change it if Google renames or retires this one.</Note>
        </Reader>

        <Reader label="Anthropic Claude" hint="Reads more, needs your key" checked={chosen === 'claude'} onSelect={pick('claude')}>
          <TextSetting
            label="Claude API key"
            type="password"
            value={settings.claudeApiKey}
            onChange={(claudeApiKey) => update({ claudeApiKey })}
            placeholder="sk-ant-…"
          />
          <Note>
            From{' '}
            <a href="https://console.anthropic.com" target="_blank" rel="noreferrer">
              console.anthropic.com
            </a>
            . It isn&rsquo;t free: a scan costs roughly 1 to 3 cents, more for a very long receipt.
          </Note>
          <TextSetting
            label="Model"
            value={settings.claudeModel}
            onChange={(claudeModel) => update({ claudeModel })}
            placeholder={DEFAULT_MODELS.claude}
          />
        </Reader>

        <Reader
          label="Your own computer"
          hint="With Ollama, if you like tinkering"
          checked={chosen === 'ollama'}
          onSelect={pick('ollama')}
        >
          <TextSetting
            label="Ollama server address"
            value={settings.ollamaUrl}
            onChange={(ollamaUrl) => update({ ollamaUrl })}
            placeholder="http://localhost:11434"
          />
          <TextSetting
            label="Model"
            value={settings.ollamaModel}
            onChange={(ollamaModel) => update({ ollamaModel })}
            placeholder="qwen2.5vl"
          />
          <span className="set-sub">To set it up, on that computer:</span>
          <ol className="set-steps">
            <li>
              Install Ollama, then get a model that can see pictures: <code>ollama pull qwen2.5vl</code>, or{' '}
              <code>llama3.2-vision</code>.
            </li>
            <li>
              Set <code>OLLAMA_ORIGINS</code> to this app&rsquo;s address (or <code>*</code> for any) and restart Ollama.
              Without it, every scan fails with a network error.
            </li>
            <li>
              Put its address above: <code>http://localhost:11434</code> on this same device, or one like{' '}
              <code>http://192.168.1.20:11434</code> for another on your network.
            </li>
          </ol>
        </Reader>
      </Card>
      <Note>Kept on this device only. A photo goes nowhere but to the service you choose.</Note>
      <span className="visually-hidden" role="status">
        {saved ? 'Saved' : ''}
      </span>
    </>
  )
}

function Reader({ label, hint, checked, onSelect, children }) {
  return (
    <div>
      <label className="set-line set-reader">
        <input type="radio" name="strategy" checked={checked} onChange={onSelect} aria-label={label} />
        <span className="set-ring" aria-hidden="true">
          <span />
        </span>
        <Words label={label} hint={hint} />
      </label>
      <Fold open={checked}>
        <div className="set-under is-indented">{children}</div>
      </Fold>
    </div>
  )
}

function TextSetting({ label, type = 'text', value, onChange, placeholder }) {
  return (
    <label className="set-text">
      <span className="set-sub">{label}</span>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
    </label>
  )
}

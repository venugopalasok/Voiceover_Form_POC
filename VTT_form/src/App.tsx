import { useEffect, useRef, useState, type ChangeEvent, type SubmitEvent } from 'react'
import './App.css'
import { useSpeechRecognition } from './useSpeechRecognition'
import type { FieldName } from './voiceParser'
import { correctPhrase, prepareCorrection } from './correction'
import { EMPTY, FIELDS, type PersonDetails } from './fields'
import {
  loadSettings,
  saveSettings,
  type SpeechSettings,
} from './transcribers/speechSettings'
import { SpeechSettingsPanel } from './SpeechSettingsPanel'

function validate(values: PersonDetails): Partial<Record<FieldName, string>> {
  const errors: Partial<Record<FieldName, string>> = {}
  for (const field of FIELDS) {
    if (field.required && !values[field.name].trim()) {
      errors[field.name] = `${field.label} is required`
    }
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    errors.email = 'Enter a valid email address'
  }
  if (values.phone && !/^[+\d\s()-]{7,}$/.test(values.phone)) {
    errors.phone = 'Enter a valid phone number'
  }
  return errors
}

function App() {
  const [values, setValues] = useState<PersonDetails>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [submitted, setSubmitted] = useState<PersonDetails | null>(null)
  // The field the cursor is in, if any. Dictation goes there first.
  const [activeField, setActiveField] = useState<FieldName | null>(null)
  const [lastHeard, setLastHeard] = useState<string | null>(null)
  // Mirror of `values` that updates synchronously, so several phrases
  // recognised in one go each see the fields the previous one filled.
  const valuesRef = useRef<PersonDetails>(EMPTY)
  const [speechSettings, setSpeechSettings] = useState<SpeechSettings>(loadSettings)

  const updateSpeechSettings = (next: SpeechSettings) => {
    setSpeechSettings(next)
    saveSettings(next)
  }

  // Used by both typing and voice input.
  const setField = (name: FieldName, value: string) => {
    valuesRef.current = { ...valuesRef.current, [name]: value }
    setValues(valuesRef.current)
    setErrors((prev) => ({ ...prev, [name]: undefined }))
  }

  // Phrases are corrected one at a time, in the order they were spoken, so
  // each sees the fields the one before it filled.
  const phraseQueue = useRef<Promise<void>>(Promise.resolve())

  /** Apply one finished phrase to the form (see src/correction/). */
  const handleTranscript = (heard: string) => {
    const field = activeField
    const settings = speechSettings
    const run = async () => {
      // The LLM step can take a second or two; say so if it does.
      let checking = false
      const slow = setTimeout(() => {
        checking = true
        setLastHeard(`Checking "${heard}"…`)
      }, 400)
      try {
        const r = await correctPhrase(heard, valuesRef.current, field, settings)
        if (speech.debug) console.debug('[voice] correction', r)
        if (r.changed.length) {
          // Only the fields this phrase changed: anything typed meanwhile stays.
          const next = { ...valuesRef.current }
          for (const f of r.changed) next[f] = r.values[f]
          valuesRef.current = next
          setValues(next)
        }
        setErrors((prev) => {
          const merged = { ...prev, ...r.errors }
          for (const f of r.changed) merged[f] = undefined
          return merged
        })
        const tag = speech.debug && r.changed.length ? ` [${r.source}]` : ''
        if (r.message !== null) setLastHeard(r.message + tag)
        else if (checking) setLastHeard(null)
      } finally {
        clearTimeout(slow)
      }
    }
    phraseQueue.current = phraseQueue.current.then(run).catch((err) => {
      console.error('[voice] correction failed', err)
    })
  }

  // Load the LLM into memory before the first phrase that needs it.
  const { correction, llmUrl, llmModel } = speechSettings
  useEffect(() => {
    void prepareCorrection({ correction, llmUrl, llmModel })
  }, [correction, llmUrl, llmModel])

  // ?debug only: save each phrase's audio to eval/clips for scripts/eval.ts.
  const [saveClips, setSaveClips] = useState(false)
  const speech = useSpeechRecognition(handleTranscript, speechSettings, {
    saveClips,
    // The form as it was before the phrase, saved with the clip.
    getContext: () => ({ activeField, values: valuesRef.current }),
  })
  const listening = speech.listening
  const { start: startListening, supported: micSupported } = speech

  // Listen from page load. Phrases are picked up whenever you talk; the
  // mic button lights up only while you're speaking.
  useEffect(() => {
    if (micSupported) void startListening()
  }, [micSupported, startListening])

  // The mic button pauses and resumes listening.
  const toggleListening = () => {
    if (listening) {
      speech.stop()
    } else {
      setLastHeard(null)
      void speech.start()
    }
  }
  const micLabel = listening ? 'Pause voice input' : 'Resume voice input'

  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => setField(e.target.name as FieldName, e.target.value)

  const handleSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const found = validate(values)
    setErrors(found)
    if (Object.keys(found).length === 0) {
      setSubmitted(values)
      console.log('Submitted details:', values)
    }
  }

  const handleReset = () => {
    valuesRef.current = EMPTY
    setValues(EMPTY)
    setLastHeard(null)
    setErrors({})
    setSubmitted(null)
  }

  return (
    <main className="page">
      <form className="details-form" onSubmit={handleSubmit} noValidate>
        <div className="form-header">
          <h1>Your details</h1>
          <button
            type="button"
            className={`mic-button ${listening ? '' : 'paused'} ${speech.speaking ? 'speaking' : ''}`}
            onClick={toggleListening}
            // Keep focus in the field you were typing in, so dictation goes there.
            onMouseDown={(e) => e.preventDefault()}
            disabled={!speech.supported}
            aria-pressed={!listening}
            aria-label={micLabel}
            title={speech.supported ? micLabel : (speech.unsupportedReason ?? undefined)}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="8" y1="22" x2="16" y2="22" />
              {!listening && <line x1="3" y1="3" x2="21" y2="21" />}
            </svg>
          </button>
        </div>

        <div className="voice-status" aria-live="polite">
          {speech.unsupportedReason && (
            <p className="hint">{speech.unsupportedReason}</p>
          )}
          {speech.error && <p className="error">{speech.error}</p>}
          {speech.needsGesture && (
            <p className="hint">
              Your browser needs a click first: click anywhere on the page to
              start listening.
            </p>
          )}
          {speech.interim ? (
            <p className="hint">{speech.interim}</p>
          ) : speech.loading ? (
            <p className="hint">Loading speech model…</p>
          ) : (
            listening && (
              <p className="hint">
                Listening{speech.engineLabel && ` (${speech.engineLabel})`}… just
                start talking. Say e.g. "first name Alex", "email alex at example dot com", or spell
                a name: "last name Ashok, A-S-H-O-K".
              </p>
            )
          )}
          {speech.supported && !listening && !speech.error && (
            <p className="hint">Voice input is paused. Click the mic to resume.</p>
          )}
          {lastHeard && <p className="heard">{lastHeard}</p>}
        </div>

        <div className="grid">
          {FIELDS.map((field) => {
            const id = `field-${field.name}`
            const error = errors[field.name]
            const common = {
              id,
              name: field.name,
              value: values[field.name],
              onChange: handleChange,
              onFocus: () => setActiveField(field.name),
              onBlur: () => setActiveField(null),
              autoComplete: field.autoComplete,
              'aria-invalid': !!error,
              'aria-describedby': error ? `${id}-error` : undefined,
            }
            return (
              <div
                key={field.name}
                className={`field ${field.type === 'textarea' ? 'full' : ''}`}
              >
                <label htmlFor={id}>
                  {field.label}
                  {field.required && <span className="req"> *</span>}
                </label>
                {field.type === 'textarea' ? (
                  <textarea rows={3} {...common} />
                ) : (
                  <input type={field.type} {...common} />
                )}
                {error && (
                  <span id={`${id}-error`} className="error">
                    {error}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        <div className="actions">
          <button type="button" className="secondary" onClick={handleReset}>
            Clear
          </button>
          <button type="submit">Submit</button>
        </div>
      </form>

      {submitted && (
        <section className="result">
          <h2>Submitted</h2>
          <pre>{JSON.stringify(submitted, null, 2)}</pre>
        </section>
      )}

      {speech.debug && (
        <SpeechSettingsPanel
          settings={speechSettings}
          onChange={updateSpeechSettings}
          saveClips={saveClips}
          onSaveClipsChange={setSaveClips}
        />
      )}

      {speech.debug && (
        <section className="debug">
          <h2>Voice debug</h2>
          <p className="hint">
            Each clip sent to the speech server, newest first. Play one back to hear
            exactly what the server got.
          </p>
          {speech.debugClips.length === 0 && (
            <p className="hint">No clips yet. Click the mic and speak.</p>
          )}
          <ol>
            {speech.debugClips.map((clip) => (
              <li key={clip.id} className={clip.ignored ? 'ignored' : ''}>
                <audio controls src={clip.url} />
                <a href={clip.url} download={`clip-${clip.id}.wav`}>
                  Download clip
                </a>
                <div>
                  <code>"{clip.text}"</code>
                  {clip.ignored && <span> (ignored as noise)</span>}
                </div>
                <div className="hint">
                  {clip.seconds.toFixed(1)}s · peak level{' '}
                  {Math.round(clip.peak * 100)}%
                  {clip.peak < 0.1 && ' · very quiet, move closer to the mic'}
                  {clip.peak > 0.98 && ' · clipping, too loud'}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  )
}

export default App

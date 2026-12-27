import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
  type SubmitEvent,
} from 'react'
import './App.css'
import { useSpeechRecognition } from './useSpeechRecognition'
import type { FieldName } from './voiceParser'
import { correctPhrase, prepareCorrection } from './correction'
import { EMPTY, FIELDS, labelOf, type PersonDetails } from './fields'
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

type MicMode = 'always' | 'tap'
const MIC_MODE_KEY = 'vtt.micMode'
function loadMicMode(): MicMode {
  try {
    return localStorage.getItem(MIC_MODE_KEY) === 'tap' ? 'tap' : 'always'
  } catch {
    return 'always'
  }
}
function saveMicMode(mode: MicMode) {
  try {
    localStorage.setItem(MIC_MODE_KEY, mode)
  } catch {
    // Private mode etc.: it just won't be remembered.
  }
}

function App() {
  const [values, setValues] = useState<PersonDetails>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [submitted, setSubmitted] = useState<PersonDetails | null>(null)
  // The field voice input is on. Dictation adds to it until the speaker
  // says "next" / "back", names another field, or clicks into one. The ref
  // updates synchronously so queued phrases see the previous one's move.
  const [voiceField, setVoiceFieldState] = useState<FieldName>(FIELDS[0].name)
  const voiceFieldRef = useRef<FieldName>(FIELDS[0].name)
  const setVoiceField = (name: FieldName) => {
    voiceFieldRef.current = name
    setVoiceFieldState(name)
  }
  // Each voice change, newest last, so "undo" can put the field back.
  const history = useRef<{ before: Partial<PersonDetails>; field: FieldName }[]>([])
  const inputs = useRef(new Map<FieldName, HTMLInputElement | HTMLTextAreaElement>())
  // Listed names that may be meant instead of what was heard (src/correction/names.ts).
  const [suggestions, setSuggestions] = useState<Partial<Record<FieldName, string[]>>>({})
  const dropSuggestions = (fields: FieldName[]) =>
    setSuggestions((prev) => {
      const next = { ...prev }
      for (const f of fields) delete next[f]
      return next
    })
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
    dropSuggestions([name])
  }

  // Phrases are corrected one at a time, in the order they were spoken, so
  // each sees the fields the one before it filled.
  const phraseQueue = useRef<Promise<void>>(Promise.resolve())

  /** Briefly light up a field voice just wrote to. */
  const flash = (name: FieldName) => {
    const el = inputs.current.get(name)
    if (!el) return
    const color = getComputedStyle(el).getPropertyValue('--flash').trim() || 'rgba(107, 91, 255, 0.25)'
    el.animate([{ backgroundColor: color }, { backgroundColor: color, offset: 0.3 }, {}], {
      duration: 900,
      easing: 'ease-out',
    })
  }

  // Keep the field voice moved to on screen. If the cursor is in another
  // field, move it along, so typing and speech go to the same place. (With
  // no field focused, focus isn't taken, so a phone keyboard stays down.)
  useEffect(() => {
    const el = inputs.current.get(voiceField)
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
    const focused = document.activeElement
    const inForm = [...inputs.current.values()].some((input) => input === focused)
    if (inForm && focused !== el) el.focus({ preventScroll: true })
  }, [voiceField])

  /** "undo": put back whatever the last voice change replaced. */
  const undo = () => {
    const last = history.current.pop()
    if (!last) {
      setLastHeard('Nothing to undo.')
      return
    }
    valuesRef.current = { ...valuesRef.current, ...last.before }
    setValues(valuesRef.current)
    setVoiceField(last.field)
    const restored = Object.keys(last.before) as FieldName[]
    restored.forEach(flash)
    dropSuggestions(restored)
    setLastHeard(`Undid the last change to ${labelOf(last.field)}`)
  }

  /** Apply one finished phrase to the form (see src/correction/). */
  const handleTranscript = (heard: string) => {
    const settings = speechSettings
    const run = async () => {
      const field = voiceFieldRef.current
      // The LLM step can take a second or two; say so if it does.
      let checking = false
      const slow = setTimeout(() => {
        checking = true
        setLastHeard(`Checking "${heard}"…`)
      }, 400)
      try {
        const r = await correctPhrase(heard, valuesRef.current, field, settings)
        if (speech.debug) console.debug('[voice] correction', r)
        if (r.command === 'undo') {
          undo()
          return
        }
        if (r.changed.length) {
          // Only the fields this phrase changed: anything typed meanwhile stays.
          const next = { ...valuesRef.current }
          const before: Partial<PersonDetails> = {}
          for (const f of r.changed) {
            before[f] = next[f]
            next[f] = r.values[f]
          }
          history.current.push({ before, field: r.changed[r.changed.length - 1] })
          valuesRef.current = next
          setValues(next)
          r.changed.forEach(flash)
          // New suggestions for the fields this phrase changed; old ones go.
          setSuggestions((prev) => {
            const merged = { ...prev }
            for (const f of r.changed) {
              if (r.suggestions[f]?.length) merged[f] = r.suggestions[f]
              else delete merged[f]
            }
            return merged
          })
        }
        if (r.field) setVoiceField(r.field)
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

  // The mic switch: "always" listens from page load; "tap" listens for one
  // phrase each time the mic is tapped. Remembered in this browser.
  const [micMode, setMicModeState] = useState<MicMode>(loadMicMode)
  const micModeRef = useRef(micMode)

  // ?debug only: save each phrase's audio to eval/clips for scripts/eval.ts.
  const [saveClips, setSaveClips] = useState(false)
  const speech = useSpeechRecognition(handleTranscript, speechSettings, {
    saveClips,
    // The form as it was before the phrase, saved with the clip.
    getContext: () => ({ activeField: voiceFieldRef.current, values: valuesRef.current }),
    // Tap to talk: the mic goes off once the phrase is in.
    onPhraseEnd: () => {
      if (micModeRef.current === 'tap') speech.stop()
    },
  })
  const listening = speech.listening
  const { start: startListening, supported: micSupported } = speech

  // Always on: listen from page load. Phrases are picked up whenever you
  // talk; the mic button lights up only while you're speaking.
  useEffect(() => {
    if (micSupported && micModeRef.current === 'always') void startListening()
  }, [micSupported, startListening])

  // Always on: the mic button pauses and resumes. Tap to talk: it starts
  // listening for a phrase, and a second tap stops early.
  const toggleListening = () => {
    if (listening) {
      speech.stop()
    } else {
      setLastHeard(null)
      void speech.start()
    }
  }
  const micLabel =
    micMode === 'tap'
      ? listening
        ? 'Stop listening'
        : 'Tap to talk'
      : listening
        ? 'Pause voice input'
        : 'Resume voice input'

  // Dragging the mic along its track. `drag` is the offset while dragging.
  const SLIDE_PX = 30
  const [drag, setDrag] = useState<number | null>(null)
  const dragStart = useRef<{ x: number; from: number } | null>(null)
  const dragged = useRef(false)
  const onThumbDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!speech.supported) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStart.current = { x: e.clientX, from: micMode === 'always' ? SLIDE_PX : 0 }
    dragged.current = false
  }
  const onThumbMove = (e: PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current
    if (!start) return
    const dx = e.clientX - start.x
    if (!dragged.current && Math.abs(dx) < 6) return // a click, not a drag
    dragged.current = true
    // Where the mic is along the track, 0 (left) to SLIDE_PX (right).
    setDrag(Math.min(SLIDE_PX, Math.max(0, start.from + dx)))
  }
  const onThumbUp = (e: PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current
    dragStart.current = null
    setDrag(null)
    if (!start || !dragged.current) return
    const pos = start.from + (e.clientX - start.x)
    setMicMode(pos > SLIDE_PX / 2 ? 'always' : 'tap')
  }

  const setMicMode = (mode: MicMode) => {
    if (mode === micModeRef.current) return
    micModeRef.current = mode
    setMicModeState(mode)
    saveMicMode(mode)
    // Right: listen all the time. Left: off until the mic is tapped.
    if (mode === 'always') void speech.start()
    else speech.stop()
  }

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

  /** "Did you mean …?": use a suggested name. "undo" puts the old one back. */
  const acceptSuggestion = (name: FieldName, value: string) => {
    history.current.push({ before: { [name]: valuesRef.current[name] }, field: name })
    setField(name, value)
    flash(name)
    setLastHeard(`${labelOf(name)}: ${value}`)
  }

  const handleReset = () => {
    setSuggestions({})
    history.current = []
    setVoiceField(FIELDS[0].name)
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
          <div className="mic-controls">
            <span className="mic-mode-label" aria-hidden="true">
              {micMode === 'always' ? 'Always on' : 'Tap to talk'}
            </span>
            {/* One control: slide the mic right for always on, left for tap
                to talk; click it to pause/resume or to talk. */}
            <div
              className={`mic-slider ${micMode === 'always' ? 'always' : 'tap'}`}
              // Clicking the empty side of the track slides the mic there.
              onPointerDown={(e) => {
                if (e.target !== e.currentTarget || !speech.supported) return
                e.preventDefault()
                const { left, width } = e.currentTarget.getBoundingClientRect()
                setMicMode(e.clientX > left + width / 2 ? 'always' : 'tap')
              }}
            >
              <button
                type="button"
                className={[
                  'mic-button',
                  // Off is normal in tap to talk; only "always on" looks paused.
                  !listening && micMode === 'always' && 'paused',
                  listening && micMode === 'tap' && 'live',
                  speech.speaking && 'speaking',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={drag === null ? undefined : { transform: `translateX(${drag}px)`, transition: 'none' }}
                onPointerDown={onThumbDown}
                onPointerMove={onThumbMove}
                onPointerUp={onThumbUp}
                onPointerCancel={() => setDrag(null)}
                onClick={(e) => {
                  // A drag already did its job; keyboard and plain clicks toggle.
                  if (dragged.current) {
                    dragged.current = false
                    e.preventDefault()
                    return
                  }
                  toggleListening()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' && micMode !== 'always') {
                    e.preventDefault()
                    setMicMode('always')
                  } else if (e.key === 'ArrowLeft' && micMode !== 'tap') {
                    e.preventDefault()
                    setMicMode('tap')
                  }
                }}
                // Keep focus in the field you were typing in, so dictation goes there.
                onMouseDown={(e) => e.preventDefault()}
                disabled={!speech.supported}
                aria-pressed={micMode === 'always' ? !listening : listening}
                aria-label={`${micLabel}. ${micMode === 'always' ? 'Always on' : 'Tap to talk'}: use the arrow keys to switch.`}
                aria-keyshortcuts="ArrowLeft ArrowRight"
                title={
                  speech.supported
                    ? `${micLabel}. Slide ${micMode === 'always' ? 'left for tap to talk' : 'right to keep the mic on'}.`
                    : (speech.unsupportedReason ?? undefined)
                }
              >
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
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
                  {!listening && micMode === 'always' && <line x1="3" y1="3" x2="21" y2="21" />}
                </svg>
              </button>
            </div>
          </div>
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
          {/* The live status (what's being heard, what it filled) is for
              ?debug; the glowing field already shows where speech goes. */}
          {speech.debug &&
            (speech.interim ? (
              <p className="hint">{speech.interim}</p>
            ) : speech.loading ? (
              <p className="hint">Loading speech model…</p>
            ) : (
              listening && (
                <p className="hint">
                  Listening{speech.engineLabel && ` (${speech.engineLabel})`}… just
                  start talking. What you say goes into the highlighted field until you say
                  "next" or "back", or name a field ("my email is…"). Say "clear that" or
                  "undo" to fix a mistake, edit it ("remove the h from ashok", "change ashok to asok"), or
                  spell a name: "Ashok, A-S-H-O-K".
                </p>
              )
            ))}
          {speech.supported && !listening && !speech.error && (
            <p className="hint">
              {micMode === 'tap'
                ? 'Tap the mic, then say one thing. It stops by itself when you pause.'
                : 'Voice input is paused. Click the mic to resume.'}
            </p>
          )}
          {lastHeard &&
            (speech.debug ? (
              <p className="heard">{lastHeard}</p>
            ) : (
              // Still read out by screen readers, which can't see the glow.
              <p className="visually-hidden">{lastHeard}</p>
            ))}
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
              onFocus: () => setVoiceField(field.name),
              autoComplete: field.autoComplete,
              'aria-invalid': !!error,
              'aria-describedby': error ? `${id}-error` : undefined,
            }
            const ref = (el: HTMLInputElement | HTMLTextAreaElement | null) => {
              if (el) inputs.current.set(field.name, el)
              else inputs.current.delete(field.name)
            }
            // The field voice input is filling right now.
            const target = listening && voiceField === field.name
            return (
              <div
                key={field.name}
                className={[
                  'field',
                  field.type === 'textarea' && 'full',
                  target && 'voice-target',
                  target && speech.speaking && 'speaking',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <label htmlFor={id}>
                  {field.label}
                  {field.required && <span className="req"> *</span>}
                  {target && (
                    <span className="voice-tag" aria-hidden="true">
                      Listening
                    </span>
                  )}
                </label>
                {field.type === 'textarea' ? (
                  <textarea rows={3} ref={ref} {...common} />
                ) : (
                  <input type={field.type} ref={ref} {...common} />
                )}
                {suggestions[field.name] && (
                  <div className="suggestions" role="group" aria-label={`Other spellings for ${field.label}`}>
                    <span>Did you mean</span>
                    {suggestions[field.name]!.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="suggestion"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => acceptSuggestion(field.name, s)}
                      >
                        {s}
                      </button>
                    ))}
                    <span>?</span>
                    <button
                      type="button"
                      className="suggestion-dismiss"
                      aria-label="Keep it as it is"
                      title="Keep it as it is"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => dropSuggestions([field.name])}
                    >
                      ×
                    </button>
                  </div>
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

import {
  DEFAULT_SETTINGS,
  type WhisperSettings,
} from './transcribers/whisperSettings'

type NumberKey = {
  [K in keyof WhisperSettings]: WhisperSettings[K] extends number ? K : never
}[keyof WhisperSettings]

const NUMBER_FIELDS: {
  key: NumberKey
  label: string
  min: number
  max: number
  step: number
  hint: string
}[] = [
  { key: 'beamSize', label: 'Beam size', min: 1, max: 10, step: 1, hint: '1 = greedy (fastest). 5 is a good balance.' },
  { key: 'temperature', label: 'Temperature', min: 0, max: 1, step: 0.1, hint: '0 = always the most likely text.' },
  { key: 'temperatureInc', label: 'Temperature increment', min: 0, max: 1, step: 0.1, hint: 'Added on each retry when decoding fails. 0 = no retries.' },
  { key: 'noSpeechThreshold', label: 'No-speech threshold', min: 0, max: 1, step: 0.05, hint: 'Higher keeps more quiet or unclear clips.' },
]

type Props = {
  settings: WhisperSettings
  onChange: (settings: WhisperSettings) => void
}

/** Live editor for the settings sent to whisper.cpp. Changes apply to the next phrase. */
export function WhisperSettingsPanel({ settings, onChange }: Props) {
  const set = <K extends keyof WhisperSettings>(key: K, value: WhisperSettings[K]) =>
    onChange({ ...settings, [key]: value })

  const isDefault = (Object.keys(DEFAULT_SETTINGS) as (keyof WhisperSettings)[]).every(
    (k) => settings[k] === DEFAULT_SETTINGS[k],
  )

  return (
    <section className="debug model-settings">
      <h2>Model settings</h2>
      <p className="hint">
        Sent to the speech server with each phrase. Changes apply to the next
        phrase and are saved in this browser. Defaults come from{' '}
        <code>.env.local</code>.
      </p>

      <div className="grid">
        <div className="field full">
          <label htmlFor="ws-url">Server URL</label>
          <input
            id="ws-url"
            type="url"
            value={settings.serverUrl}
            onChange={(e) => set('serverUrl', e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="ws-language">Language</label>
          <input
            id="ws-language"
            value={settings.language}
            onChange={(e) => set('language', e.target.value)}
            placeholder="auto"
          />
          <span className="hint">e.g. en. Leave empty to auto-detect.</span>
        </div>

        {NUMBER_FIELDS.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`ws-${f.key}`}>{f.label}</label>
            <input
              id={`ws-${f.key}`}
              type="number"
              min={f.min}
              max={f.max}
              step={f.step}
              value={settings[f.key]}
              onChange={(e) => {
                const n = e.target.valueAsNumber
                if (Number.isFinite(n)) set(f.key, Math.min(f.max, Math.max(f.min, n)))
              }}
            />
            <span className="hint">{f.hint}</span>
          </div>
        ))}

        <div className="field full">
          <label htmlFor="ws-prompt">Prompt</label>
          <textarea
            id="ws-prompt"
            rows={3}
            value={settings.prompt}
            onChange={(e) => set('prompt', e.target.value)}
          />
          <span className="hint">
            Context for Whisper. Names or words spelled here are more likely
            to be spelled the same way in transcripts.
          </span>
        </div>
      </div>

      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={isDefault}
          onClick={() => onChange(DEFAULT_SETTINGS)}
        >
          Reset to defaults
        </button>
      </div>
    </section>
  )
}

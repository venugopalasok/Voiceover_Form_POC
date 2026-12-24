import { MODELS, findModel, type EngineId } from './transcribers/models'
import {
  DEFAULT_SETTINGS,
  applyPreset,
  currentPreset,
  type CorrectionMode,
  type SpeechSettings,
} from './transcribers/speechSettings'

type NumberKey = {
  [K in keyof SpeechSettings]: SpeechSettings[K] extends number ? K : never
}[keyof SpeechSettings]

const NUMBER_FIELDS: {
  key: NumberKey
  label: string
  min: number
  max: number
  step: number
  hint: string
  whisperCppOnly?: boolean
}[] = [
  { key: 'beamSize', label: 'Beam size', min: 1, max: 10, step: 1, hint: '1 = greedy (fastest). 5 is a good balance.', whisperCppOnly: true },
  { key: 'temperature', label: 'Temperature', min: 0, max: 1, step: 0.1, hint: '0 = always the most likely text.' },
  { key: 'temperatureInc', label: 'Temperature increment', min: 0, max: 1, step: 0.1, hint: 'Added on each retry when decoding fails. 0 = no retries.', whisperCppOnly: true },
  { key: 'noSpeechThreshold', label: 'No-speech threshold', min: 0, max: 1, step: 0.05, hint: 'Higher keeps more quiet or unclear clips.', whisperCppOnly: true },
]

const ENGINE_LABELS: Record<EngineId, string> = {
  'whisper.cpp': 'whisper.cpp server',
  openai: 'OpenAI-compatible API',
}

type Props = {
  settings: SpeechSettings
  onChange: (settings: SpeechSettings) => void
  /** Save each phrase to eval/clips (dev server only). */
  saveClips: boolean
  onSaveClipsChange: (on: boolean) => void
}

/** Live editor for the speech model and its settings. Changes apply to the next phrase. */
export function SpeechSettingsPanel({ settings, onChange, saveClips, onSaveClipsChange }: Props) {
  const set = <K extends keyof SpeechSettings>(key: K, value: SpeechSettings[K]) =>
    onChange({ ...settings, [key]: value })

  // The API key isn't a setting to reset; it's kept.
  const isDefault = (Object.keys(DEFAULT_SETTINGS) as (keyof SpeechSettings)[]).every(
    (k) => k === 'apiKey' || settings[k] === DEFAULT_SETTINGS[k],
  )
  const preset = currentPreset(settings)
  const whisperCpp = settings.engine === 'whisper.cpp'

  return (
    <section className="debug model-settings">
      <h2>Model settings</h2>
      <p className="hint">
        Changes apply to the next phrase and are saved in this browser.
        Defaults come from <code>.env.local</code>; the model list is in{' '}
        <code>src/transcribers/models.ts</code>.
      </p>

      <div className="grid">
        <div className="field full">
          <label htmlFor="ss-preset">Model</label>
          <select
            id="ss-preset"
            value={preset?.id ?? ''}
            onChange={(e) => {
              const chosen = findModel(e.target.value)
              if (chosen) onChange(applyPreset(settings, chosen))
            }}
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            <option value="" disabled>
              Custom (set below)
            </option>
          </select>
          {whisperCpp && settings.model && (
            <span className="hint">
              The app asks the server to switch to this model, which takes a
              few seconds. The file must be in the folder whisper-server was
              started from.
            </span>
          )}
        </div>

        <div className="field">
          <label htmlFor="ss-engine">Server type</label>
          <select
            id="ss-engine"
            value={settings.engine}
            onChange={(e) => set('engine', e.target.value as EngineId)}
          >
            {(Object.keys(ENGINE_LABELS) as EngineId[]).map((id) => (
              <option key={id} value={id}>
                {ENGINE_LABELS[id]}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="ss-model">Model name</label>
          <input
            id="ss-model"
            value={settings.model}
            onChange={(e) => set('model', e.target.value)}
            placeholder={whisperCpp ? "Server's current model" : 'e.g. whisper-1'}
          />
          <span className="hint">
            {whisperCpp
              ? 'A ggml file, e.g. ggml-large-v3.bin. Empty keeps the current one.'
              : 'The model name the server expects.'}
          </span>
        </div>

        <div className="field full">
          <label htmlFor="ss-url">Server URL</label>
          <input
            id="ss-url"
            type="url"
            value={settings.serverUrl}
            onChange={(e) => set('serverUrl', e.target.value)}
          />
        </div>

        {!whisperCpp && (
          <div className="field full">
            <label htmlFor="ss-key">API key</label>
            <input
              id="ss-key"
              type="password"
              autoComplete="off"
              value={settings.apiKey}
              onChange={(e) => set('apiKey', e.target.value)}
              placeholder="Only if the server needs one"
            />
            <span className="hint">
              Kept in this browser's storage. Audio is sent to this server, so
              a cloud API means your speech leaves this computer.
            </span>
          </div>
        )}

        <div className="field">
          <label htmlFor="ss-language">Language</label>
          <input
            id="ss-language"
            value={settings.language}
            onChange={(e) => set('language', e.target.value)}
            placeholder="auto"
          />
          <span className="hint">e.g. en. Leave empty to auto-detect.</span>
        </div>

        {whisperCpp && (
          <div className="field">
            <label htmlFor="ss-translate">
              <input
                id="ss-translate"
                type="checkbox"
                checked={settings.translate}
                onChange={(e) => set('translate', e.target.checked)}
              />{' '}
              Translate to English
            </label>
            <span className="hint">
              Speech in other languages, like Malayalam, comes out in English.
              Needs large-v3; Turbo can't translate.
            </span>
          </div>
        )}

        {NUMBER_FIELDS.filter((f) => whisperCpp || !f.whisperCppOnly).map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`ss-${f.key}`}>{f.label}</label>
            <input
              id={`ss-${f.key}`}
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
          <label htmlFor="ss-prompt">Prompt</label>
          <textarea
            id="ss-prompt"
            rows={3}
            value={settings.prompt}
            onChange={(e) => set('prompt', e.target.value)}
          />
          <span className="hint">
            Context for the model. Names or words spelled here are more likely
            to be spelled the same way in transcripts.
          </span>
        </div>

        <div className="field">
          <label htmlFor="ss-correction">Text correction</label>
          <select
            id="ss-correction"
            value={settings.correction}
            onChange={(e) => set('correction', e.target.value as CorrectionMode)}
          >
            <option value="off">Off: parser only</option>
            <option value="rules">Rules</option>
            <option value="rules+llm">Rules + local LLM</option>
          </select>
          <span className="hint">
            Rules fix "at the rate", Malayalam words and numbers, and check values. The LLM
            (Ollama, on this computer) is asked only about phrases the rules couldn't place.
          </span>
        </div>

        {settings.correction === 'rules+llm' && (
          <>
            <div className="field">
              <label htmlFor="ss-llm-model">LLM model</label>
              <input
                id="ss-llm-model"
                value={settings.llmModel}
                onChange={(e) => set('llmModel', e.target.value)}
              />
              <span className="hint">An Ollama model, e.g. qwen3:4b or gemma3:4b (ollama pull first).</span>
            </div>
            <div className="field">
              <label htmlFor="ss-llm-url">LLM server URL</label>
              <input
                id="ss-llm-url"
                value={settings.llmUrl}
                onChange={(e) => set('llmUrl', e.target.value)}
                placeholder="http://127.0.0.1:11434"
              />
              <span className="hint">Empty turns the LLM step off.</span>
            </div>
          </>
        )}
      </div>

      <div className="field full">
        <label htmlFor="ss-save-clips">
          <input
            id="ss-save-clips"
            type="checkbox"
            checked={saveClips}
            disabled={!import.meta.env.DEV}
            onChange={(e) => onSaveClipsChange(e.target.checked)}
          />{' '}
          Save clips for testing
        </label>
        <span className="hint">
          {import.meta.env.DEV
            ? 'Saves each phrase and its transcript to eval/clips, to label and score with npm run eval. Use made-up details: the files hold your voice.'
            : 'Only available when running npm run dev.'}
        </span>
      </div>

      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={isDefault}
          onClick={() => onChange({ ...DEFAULT_SETTINGS, apiKey: settings.apiKey })}
        >
          Reset to defaults
        </button>
      </div>
    </section>
  )
}

import { findModel, MODELS, type EngineId, type ModelPreset } from './models'

/*
 * Settings for the speech server, used for every phrase.
 *
 * Defaults come from VITE_* variables in .env.local (see .env.example).
 * The debug panel (?debug) can override them; overrides are saved in
 * this browser's localStorage.
 */

export type SpeechSettings = {
  /** Which kind of server to talk to. */
  engine: EngineId
  /** Base URL of the server. */
  serverUrl: string
  /** Model to use. See ModelPreset.model in models.ts. */
  model: string
  /**
   * For servers that need one (OpenAI, Groq). Only ever entered in the
   * debug panel and kept in this browser, never built into the app.
   */
  apiKey: string
  /** Spoken language code, e.g. "en". Empty or "auto" detects it. */
  language: string
  /** Context text that tells the model what kind of speech to expect. */
  prompt: string
  /** whisper.cpp: candidates weighed per step. 1 is greedy (fastest). */
  beamSize: number
  /** 0 always picks the most likely text. Higher is more random. */
  temperature: number
  /** whisper.cpp: how much to raise the temperature on a retry. */
  temperatureInc: number
  /** whisper.cpp: above this no-speech probability, a clip is silence. */
  noSpeechThreshold: number
  /**
   * whisper.cpp: translate speech in other languages (e.g. Malayalam) into
   * English text, instead of writing it down in its own language. Needs a
   * model trained to translate, like large-v3; Turbo isn't.
   */
  translate: boolean
  /**
   * What happens to the text before it fills the form (src/correction/):
   * "off" uses the parser as is, "rules" adds rule-based fixes (Indian-
   * English dictation, Malayalam, validation), "rules+llm" also asks a
   * local LLM about phrases the rules couldn't handle.
   */
  correction: CorrectionMode
  /** Ollama server for "rules+llm". Empty turns the LLM step off. */
  llmUrl: string
  /** Ollama model name, e.g. "qwen3:4b". */
  llmModel: string
}

export type CorrectionMode = 'off' | 'rules' | 'rules+llm'
const CORRECTION_MODES: CorrectionMode[] = ['off', 'rules', 'rules+llm']

// Vite's import.meta.env, or plain strings (from loadEnv) in scripts/eval.ts.
type Env = Partial<Record<string, string | boolean | undefined>>

const num = (value: unknown, fallback: number) => {
  const n = Number(value)
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback
}
const str = (value: unknown) => (typeof value === 'string' ? value : undefined)

const WHISPER_CPP_URL = 'http://127.0.0.1:8080'
const OLLAMA_URL = 'http://127.0.0.1:11434'
export const DEFAULT_LLM_MODEL = 'qwen3:4b'
const OPENAI_COMPATIBLE_URL = 'http://localhost:8000'

/** The default settings that VITE_* variables describe (see .env.example). */
export function settingsFromEnv(env: Env): SpeechSettings {
  const modelId = str(env.VITE_SPEECH_MODEL)
  const preset = findModel(modelId) ?? MODELS[0]
  if (modelId && !findModel(modelId)) {
    console.warn(
      `VITE_SPEECH_MODEL="${modelId}" isn't in src/transcribers/models.ts; using "${preset.id}".`,
    )
  }
  return {
    engine: preset.engine,
    // VITE_WHISPER_URL is the older name for VITE_SPEECH_URL.
    serverUrl:
      str(env.VITE_SPEECH_URL) ||
      str(env.VITE_WHISPER_URL) ||
      preset.serverUrl ||
      (preset.engine === 'whisper.cpp' ? WHISPER_CPP_URL : OPENAI_COMPATIBLE_URL),
    model: preset.model,
    apiKey: '',
    language: str(env.VITE_WHISPER_LANGUAGE) ?? 'en',
    // Kept short and free of example values so it can't leak them into
    // transcripts.
    prompt:
      str(env.VITE_WHISPER_PROMPT) ??
      'Dictating a personal details form: first name, last name, email address, phone number, date of birth, home address.',
    beamSize: num(env.VITE_WHISPER_BEAM_SIZE, 5),
    temperature: num(env.VITE_WHISPER_TEMPERATURE, 0),
    temperatureInc: num(env.VITE_WHISPER_TEMPERATURE_INC, 0.2),
    noSpeechThreshold: num(env.VITE_WHISPER_NO_SPEECH_THOLD, 0.6),
    translate: env.VITE_WHISPER_TRANSLATE === 'true',
    correction: CORRECTION_MODES.find((m) => m === env.VITE_CORRECTION) ?? 'rules+llm',
    // The LLM runs on this computer, so a deployed site has none unless
    // VITE_CORRECTION_LLM_URL names one. (Scripts have no DEV flag: local.)
    llmUrl: str(env.VITE_CORRECTION_LLM_URL) ?? (env.DEV === false ? '' : OLLAMA_URL),
    llmModel: str(env.VITE_CORRECTION_LLM_MODEL) || DEFAULT_LLM_MODEL,
  }
}

// import.meta.env only exists under Vite; scripts/eval.ts passes its own.
export const DEFAULT_SETTINGS: SpeechSettings = settingsFromEnv(import.meta.env ?? {})

/** Switch to a model from models.ts, keeping the URL when it still applies. */
export function applyPreset(settings: SpeechSettings, preset: ModelPreset): SpeechSettings {
  const serverUrl =
    preset.serverUrl ??
    (settings.engine === preset.engine
      ? settings.serverUrl
      : preset.engine === DEFAULT_SETTINGS.engine
        ? DEFAULT_SETTINGS.serverUrl
        : preset.engine === 'whisper.cpp'
          ? WHISPER_CPP_URL
          : OPENAI_COMPATIBLE_URL)
  return { ...settings, engine: preset.engine, model: preset.model, serverUrl }
}

/** The models.ts entry these settings match, if any. */
export const currentPreset = (s: SpeechSettings) =>
  MODELS.find(
    (m) =>
      m.engine === s.engine &&
      m.model === s.model &&
      (!m.serverUrl || normalizeUrl(m.serverUrl) === normalizeUrl(s.serverUrl)),
  )

const STORAGE_KEY = 'vtt.speechSettings'
const OLD_STORAGE_KEY = 'vtt.whisperSettings'

/** Defaults plus any overrides saved in this browser. */
export function loadSettings(): SpeechSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_STORAGE_KEY)
    const saved = JSON.parse(raw ?? '{}') as Partial<SpeechSettings>
    return { ...DEFAULT_SETTINGS, ...saved }
  } catch {
    return DEFAULT_SETTINGS
  }
}

/** Save only the values that differ from the defaults. */
export function saveSettings(settings: SpeechSettings) {
  const overrides = Object.fromEntries(
    Object.entries(settings).filter(
      ([key, value]) => DEFAULT_SETTINGS[key as keyof SpeechSettings] !== value,
    ),
  )
  try {
    localStorage.removeItem(OLD_STORAGE_KEY)
    if (Object.keys(overrides).length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides))
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // Storage blocked (e.g. private mode): settings last until reload.
  }
}

export const normalizeUrl = (url: string) => url.trim().replace(/\/+$/, '')

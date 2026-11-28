/*
 * Settings sent to the whisper.cpp server with every phrase.
 *
 * Defaults come from VITE_WHISPER_* variables in .env.local (see
 * .env.example). The debug panel (?debug) can override them; overrides
 * are saved in this browser's localStorage.
 */

export type WhisperSettings = {
  /** Base URL of the whisper.cpp server. */
  serverUrl: string
  /** Spoken language code, e.g. "en". Empty or "auto" lets Whisper guess. */
  language: string
  /** Context text that tells Whisper what kind of speech to expect. */
  prompt: string
  /** Candidates weighed per step. 1 or less is greedy decoding (fastest). */
  beamSize: number
  /** 0 always picks the most likely text. Higher is more random. */
  temperature: number
  /** How much to raise the temperature when a decode fails and is retried. */
  temperatureInc: number
  /** Above this no-speech probability, a clip counts as silence. */
  noSpeechThreshold: number
}

const env = import.meta.env

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return value !== undefined && value !== '' && Number.isFinite(n) ? n : fallback
}

export const DEFAULT_SETTINGS: WhisperSettings = {
  serverUrl: env.VITE_WHISPER_URL || 'http://127.0.0.1:8080',
  language: env.VITE_WHISPER_LANGUAGE ?? 'en',
  // Kept short and free of example values so it can't leak them into
  // transcripts.
  prompt:
    env.VITE_WHISPER_PROMPT ??
    'Dictating a personal details form: first name, last name, email address, phone number, date of birth, home address.',
  beamSize: num(env.VITE_WHISPER_BEAM_SIZE, 5),
  temperature: num(env.VITE_WHISPER_TEMPERATURE, 0),
  temperatureInc: num(env.VITE_WHISPER_TEMPERATURE_INC, 0.2),
  noSpeechThreshold: num(env.VITE_WHISPER_NO_SPEECH_THOLD, 0.6),
}

const STORAGE_KEY = 'vtt.whisperSettings'

/** Defaults plus any overrides saved in this browser. */
export function loadSettings(): WhisperSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<WhisperSettings>
    return { ...DEFAULT_SETTINGS, ...saved }
  } catch {
    return DEFAULT_SETTINGS
  }
}

/** Save only the values that differ from the defaults. */
export function saveSettings(settings: WhisperSettings) {
  const overrides = Object.fromEntries(
    Object.entries(settings).filter(
      ([key, value]) => DEFAULT_SETTINGS[key as keyof WhisperSettings] !== value,
    ),
  )
  try {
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

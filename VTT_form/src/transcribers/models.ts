/*
 * The speech-to-text models you can pick from.
 *
 * To add one, add a line to MODELS. To choose the default, set
 * VITE_SPEECH_MODEL in .env.local to its id. In the app, open ?debug and
 * use the Model dropdown to switch while it's running.
 */

/** Kinds of speech server. Each has a file in this folder. */
export type EngineId =
  /** whisper.cpp's whisper-server. Can switch models without a restart. */
  | 'whisper.cpp'
  /** Any server with an OpenAI-style POST /v1/audio/transcriptions. */
  | 'openai'

export type ModelPreset = {
  /** Used in VITE_SPEECH_MODEL. */
  id: string
  label: string
  engine: EngineId
  /**
   * whisper.cpp: a ggml model file in the folder whisper-server was
   * started from (empty = keep the server's current model).
   * OpenAI-compatible: the model name the server expects.
   */
  model: string
  /** Leave out to keep the current server URL. */
  serverUrl?: string
}

export const MODELS: ModelPreset[] = [
  // whisper.cpp. Download more ggml models with whisper.cpp's
  // models/download-ggml-model.sh, into the folder you start the server from.
  { id: 'server', label: "whisper.cpp: the server's current model", engine: 'whisper.cpp', model: '' },
  { id: 'large-v3-turbo', label: 'whisper.cpp: large-v3-turbo', engine: 'whisper.cpp', model: 'ggml-large-v3-turbo.bin' },
  { id: 'large-v3', label: 'whisper.cpp: large-v3 (slower, more accurate)', engine: 'whisper.cpp', model: 'ggml-large-v3.bin' },
  { id: 'medium', label: 'whisper.cpp: medium', engine: 'whisper.cpp', model: 'ggml-medium.bin' },
  { id: 'small', label: 'whisper.cpp: small (fast, less accurate)', engine: 'whisper.cpp', model: 'ggml-small.bin' },

  // OpenAI-compatible servers.
  { id: 'speaches', label: 'Speaches (faster-whisper) on this computer', engine: 'openai', model: 'Systran/faster-whisper-large-v3', serverUrl: 'http://localhost:8000' },
  { id: 'openai', label: 'OpenAI gpt-4o-transcribe (cloud, needs API key)', engine: 'openai', model: 'gpt-4o-transcribe', serverUrl: 'https://api.openai.com' },
  { id: 'groq', label: 'Groq whisper-large-v3-turbo (cloud, needs API key)', engine: 'openai', model: 'whisper-large-v3-turbo', serverUrl: 'https://api.groq.com/openai' },
]

export const findModel = (id: string | undefined) => MODELS.find((m) => m.id === id)

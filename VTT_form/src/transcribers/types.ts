/** A speech-to-text engine that turns one recorded phrase into text. */
export interface Transcriber {
  /** Shown in the UI, e.g. "Whisper Turbo (local server)". */
  readonly label: string
  /** Get ready, e.g. check the server is reachable. Safe to call again. */
  load(onProgress: (message: string) => void): Promise<void>
  /** Transcribe 16 kHz mono audio. Calls run one at a time, in order. */
  transcribe(audio: Float32Array): Promise<string>
  dispose(): void
}

export const WHISPER_RATE = 16000

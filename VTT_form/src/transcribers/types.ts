/** A speech-to-text engine that turns one recorded phrase into text. */
export interface Transcriber {
  /** Shown in the UI, e.g. "Chrome built-in AI". */
  readonly label: string
  /**
   * True if load() won't need to download anything, so it's fine to
   * call it in the background on page load.
   */
  canLoadSilently(): Promise<boolean>
  /**
   * Get the model ready. May download it; Chrome requires this to be
   * started from a click when a download is needed.
   */
  load(onProgress: (message: string) => void): Promise<void>
  /** Transcribe 16 kHz mono audio. Calls run one at a time, in order. */
  transcribe(audio: Float32Array): Promise<string>
  dispose(): void
}

export const WHISPER_RATE = 16000

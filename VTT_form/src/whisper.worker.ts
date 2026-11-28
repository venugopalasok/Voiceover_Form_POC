/// <reference lib="webworker" />
// Runs Whisper off the main thread so the form stays responsive while
// a phrase is being transcribed.
import {
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from '@huggingface/transformers'
import { isModelCached, MODEL } from './speechModel'

export type WorkerRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: number; audio: Float32Array }

export type WorkerResponse =
  // `cached`: reading from the browser cache rather than downloading.
  | { type: 'progress'; loaded: number; total: number; cached: boolean }
  | { type: 'ready' }
  | { type: 'result'; id: number; text: string }
  // `id` is set when a transcription failed, absent when loading failed.
  | { type: 'error'; message: string; id?: number }

const post = (msg: WorkerResponse) => self.postMessage(msg)

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null

function load() {
  asr ??= isModelCached().then((cached) =>
    pipeline('automatic-speech-recognition', MODEL, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p: ProgressInfo) => {
        if (p.status === 'progress_total') {
          post({ type: 'progress', loaded: p.loaded, total: p.total, cached })
        }
      },
    }) as Promise<AutomaticSpeechRecognitionPipeline>,
  ).then((pipe) => {
    post({ type: 'ready' })
    return pipe
  })
  return asr
}

// Transcribe one phrase at a time, in the order they were spoken.
let queue: Promise<void> = Promise.resolve()

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data
  if (msg.type === 'load') {
    load().catch((err: unknown) => {
      asr = null
      post({ type: 'error', message: `Could not load the speech model: ${String(err)}` })
    })
  } else if (msg.type === 'transcribe') {
    queue = queue.then(async () => {
      try {
        const pipe = await load()
        const out = await pipe(msg.audio)
        const text = (Array.isArray(out) ? out[0] : out).text
        post({ type: 'result', id: msg.id, text })
      } catch (err) {
        post({ type: 'error', id: msg.id, message: `Transcription failed: ${String(err)}` })
      }
    })
  }
}

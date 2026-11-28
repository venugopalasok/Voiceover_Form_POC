import { isModelCached } from '../speechModel'
import type { WorkerRequest, WorkerResponse } from '../whisper.worker'
import type { Transcriber } from './types'

/*
 * Fallback for browsers without Chrome's Prompt API (Safari, Brave,
 * Firefox, older Chrome): Whisper via transformers.js in a Web Worker.
 * ~77 MB model, downloaded once and cached.
 */
export function createWhisperTranscriber(): Transcriber {
  let worker: Worker | null = null
  let ready: Promise<void> | null = null
  let progress: ((message: string) => void) | null = null
  let nextId = 0
  const waiting = new Map<
    number,
    { resolve: (text: string) => void; reject: (err: Error) => void }
  >()

  const getWorker = () => {
    if (worker) return worker
    worker = new Worker(new URL('../whisper.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data
      if (msg.type === 'progress') {
        const pct = msg.total ? Math.round((msg.loaded / msg.total) * 100) : 0
        progress?.(
          msg.cached
            ? `Loading speech model… ${pct}%`
            : `Downloading speech model… ${pct}% (first time only)`,
        )
      } else if (msg.type === 'result') {
        waiting.get(msg.id)?.resolve(msg.text)
        waiting.delete(msg.id)
      } else if (msg.type === 'error' && msg.id !== undefined) {
        waiting.get(msg.id)?.reject(new Error(msg.message))
        waiting.delete(msg.id)
      }
    }
    return worker
  }

  return {
    label: 'Whisper (in-browser)',

    canLoadSilently: isModelCached,

    load(onProgress) {
      progress = onProgress
      ready ??= new Promise<void>((resolve, reject) => {
        const w = getWorker()
        const onMsg = (e: MessageEvent<WorkerResponse>) => {
          if (e.data.type === 'ready') {
            w.removeEventListener('message', onMsg)
            resolve()
          } else if (e.data.type === 'error' && e.data.id === undefined) {
            w.removeEventListener('message', onMsg)
            ready = null
            reject(new Error(e.data.message))
          }
        }
        w.addEventListener('message', onMsg)
        w.postMessage({ type: 'load' } satisfies WorkerRequest)
      })
      return ready
    },

    transcribe(audio) {
      const id = nextId++
      return new Promise<string>((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        getWorker().postMessage(
          { type: 'transcribe', id, audio } satisfies WorkerRequest,
          [audio.buffer],
        )
      })
    },

    dispose() {
      worker?.terminate()
      worker = null
      ready = null
    },
  }
}

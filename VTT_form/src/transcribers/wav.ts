import { WHISPER_RATE } from './types'

/** Wrap 16 kHz mono float samples in a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array): Blob {
  const header = 44
  const view = new DataView(new ArrayBuffer(header + samples.length * 2))
  const text = (offset: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))

  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, WHISPER_RATE, true)
  view.setUint32(28, WHISPER_RATE * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(header + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/** fetch() that turns network failures and timeouts into readable errors. */
export async function request(url: string, init: RequestInit, timeoutMs: number, server: string) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    throw (err as Error).name === 'TimeoutError'
      ? new Error(`The speech server at ${server} took too long to respond.`)
      : new Error(`Can't reach the speech server at ${server}. Is it running?`)
  }
}

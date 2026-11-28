// Shared between the page and the Whisper worker. Kept in its own file so
// importing it doesn't pull transformers.js into the main bundle.

// English-only "base" model, 8-bit quantised: ~77 MB.
export const MODEL = 'onnx-community/whisper-base.en'

// transformers.js stores downloaded files in this Cache Storage bucket
// (its `env.cacheKey` default), so they're only downloaded once.
const CACHE_NAME = 'transformers-cache'
const REQUIRED_FILES = ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx']

/** True if the model's weights are already in the browser cache. */
export async function isModelCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return false
  try {
    const keys = await (await caches.open(CACHE_NAME)).keys()
    const urls = keys.map((k) => k.url).filter((u) => u.includes(MODEL))
    return REQUIRED_FILES.every((f) => urls.some((u) => u.endsWith(f)))
  } catch {
    return false
  }
}

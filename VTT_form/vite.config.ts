import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // transformers.js loads its ONNX runtime (WASM) at runtime; Vite's
  // dependency pre-bundling breaks those paths, so leave it alone.
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  worker: {
    format: 'es',
  },
})

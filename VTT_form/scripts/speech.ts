/*
 * `npm run speech`: start the speech servers without the app, e.g. before
 * `npm run eval`. Ctrl+C stops them. See speechServers.ts.
 */
import { resolve } from 'node:path'
import { loadEnv } from 'vite'
import { startSpeechServers } from './speechServers.ts'

const root = resolve(import.meta.dirname, '..')
// The same model defaults as `npm run dev` (.env, .env.local), plus the shell.
const env = { ...loadEnv('development', root, 'VITE_'), ...process.env }
const servers = startSpeechServers(root, env, (m) => console.log(m))

process.once('SIGINT', () => {
  servers.stop()
  process.exit(130)
})
console.log('speech: Ctrl+C stops the servers started here.')

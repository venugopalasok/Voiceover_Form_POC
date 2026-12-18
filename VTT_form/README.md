# Voice to text form

A details form you can fill in by speaking. Speech is transcribed by a
speech-to-text server (by default whisper.cpp on this computer) and the
app picks out the fields.

## Running it

```sh
npm install
npm run speech:setup   # once: installs whisper.cpp and Speaches (macOS, Homebrew)
npm run dev            # starts the app and the speech servers
```

`npm run dev` starts these servers and stops them when it exits:

| Server | Address | Runs as |
|---|---|---|
| whisper.cpp | `http://127.0.0.1:8080` | Homebrew's `whisper-server`, natively so it uses the Mac's GPU. Started in the folder with the `ggml-*.bin` models (your home folder, or `WHISPER_MODELS_DIR`) on the app's default model |
| Speaches | `http://127.0.0.1:8000` | From `.speech/speaches`. Downloads `Systran/faster-whisper-large-v3` (~3 GB) the first time |

- A server that's already running is used as is, not started again.
- Logs are in `.speech/logs/`.
- `npm run speech` starts just the servers, e.g. for `npm run eval`.
- `SPEECH_SERVERS=whisper npm run dev` starts only whisper.cpp, and
  `SPEECH_SERVERS=off` starts none.

## Changing the speech model

The models to choose from are listed in
[`src/transcribers/models.ts`](src/transcribers/models.ts).

- **Try a model while the app runs:** open the app with `?debug` and pick
  one from **Model** in the Model settings panel. It's saved in that browser.
- **Change the default:** set `VITE_SPEECH_MODEL` in `.env.local` to the
  model's id (see [`.env.example`](.env.example)) and restart `npm run dev`.
  For the GitHub Pages site, set it as a repository variable under
  Settings → Secrets and variables → Actions → Variables.
- **Add a model:** add a line to `MODELS` in `models.ts`.

Two kinds of server are supported:

| Server type | `model` means | Notes |
|---|---|---|
| `whisper.cpp` | a ggml file in the folder `whisper-server` was started from, e.g. `ggml-large-v3.bin` | The app switches the running server to it (`POST /load`). Empty keeps the server's current model. |
| `openai` | the model name the server expects | Any server with `POST /v1/audio/transcriptions`: OpenAI, Groq, Speaches, LocalAI, vLLM. |

API keys for cloud servers are entered in the `?debug` panel only. Don't put
them in `.env.local` or repository variables, because those are built into
the public site.

## Speaking Malayalam (or another language)

With **Translate to English** on, speech in other languages comes out as
English text, which the form can then use. It needs whisper.cpp running
`large-v3`: Turbo was trained without translation and returns garbage.
In `.env.local`:

```sh
VITE_SPEECH_MODEL=large-v3
VITE_WHISPER_TRANSLATE=true
VITE_WHISPER_TEMPERATURE_INC=0
```

The app switches the server to `ggml-large-v3.bin` itself; the file must be
in the folder `whisper-server` was started from. Large-v3 takes about 7s
per phrase, against 2–3s for Turbo. Translation keeps the meaning of some
sentences but not all, so check what it fills in.

## Improving accuracy

Before changing a model, prompt or setting, measure it: record labelled
phrases from the app and score settings against them with `npm run eval`.
See [`eval/README.md`](eval/README.md).

## Adding a kind of server

To support another kind of server, add a file next to
`src/transcribers/openaiCompatible.ts`, add its id to `EngineId` in
`models.ts`, and register it in `src/transcribers/index.ts`.

---

## React + TypeScript + Vite (template notes)

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

You can also install [eslint-plugin-react-x](https://npmx.dev/package/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://npmx.dev/package/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

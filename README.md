# Voice to text form

A details form you can fill in by speaking. Speech is transcribed by a
speech-to-text server (by default whisper.cpp on this computer) and the
app picks out the fields.

## Running it

```sh
npm install
npm run speech:setup   # once: installs whisper.cpp, Speaches and Ollama + its model (macOS, Homebrew)
npm run dev            # starts the app and the speech servers
```

`npm run dev` starts these servers and stops them when it exits:

| Server | Address | Runs as |
|---|---|---|
| whisper.cpp | `http://127.0.0.1:8080` | Homebrew's `whisper-server`, natively so it uses the Mac's GPU. Started in the folder with the `ggml-*.bin` models (your home folder, or `WHISPER_MODELS_DIR`) on the app's default model |
| Speaches | `http://127.0.0.1:8000` | From `.speech/speaches`. Downloads `Systran/faster-whisper-large-v3` (~3 GB) the first time |
| Ollama | `http://127.0.0.1:11434` | The local LLM for text correction. Usually already running from the Ollama app |

- A server that's already running is used as is, not started again.
- Logs are in `.speech/logs/`.
- `npm run speech` starts just the servers, e.g. for `npm run eval`.
- `SPEECH_SERVERS=whisper npm run dev` starts only whisper.cpp, and
  `SPEECH_SERVERS=off` starts none.

## Showing it on another device

```sh
npm run demo
```

This builds the code you have checked out, serves it, and opens a
Cloudflare quick tunnel (`brew install cloudflared`). Open the
`https://….trycloudflare.com` address it prints on a phone or another
laptop. The address is new each run. The page reaches the speech servers
on this Mac through that same address (the proxy in `vite.config.ts`,
settings in `.env.demo`), so the Mac must stay awake. Anyone with the
address can use the speech servers while it runs: stop it with Ctrl+C
after the demo.

## Filling in the form by voice

The mic button is also a slider. Drag it (or press the arrow keys, or
click the empty side of its track) to pick how it listens. The choice is
remembered in the browser:
- **Always on** (right, purple track): listens from page load. Clicking
  the mic pauses and resumes.
- **Tap to talk** (left, grey track): the mic is off until you click it,
  then takes one phrase and turns off when you pause. Click again to stop
  early.

Voice input is always on one field, which glows and has a **Listening**
tag. It starts on the first field. What you say is added to that field
until you move on:

| Say | What happens |
|---|---|
| "next", "move on", "done", "skip it", അടുത്തത് | Go to the next field. "Venu Gopal, next" fills the field, then moves on |
| "back", "previous" | Go to the previous field |
| "my email is…", "phone number" | Jump to that field and stay there. A value said with it replaces what's there |
| "clear that", "delete it" | Empty the field |
| "clear the email", "delete my phone number", "start the address over", ഇമെയിൽ മായ്ക്കുക | Empty that field and move voice input there. "clear my name" empties both name fields |
| "undo", "scratch that" | Take back the last change |
| "remove the h from ashok", "delete the h" | Remove a letter: venugopal**ashok**@… → venugopal**asok**@… |
| "change ashok to asok", "it's asok, not ashok" | Replace a word or part of the email. "replace ashok with A-S-O-K" works too |
| "add an h after as", "add a k at the end" | Add a letter |
| "remove gopal", "remove the last letter" | Remove a word, or the last letter (in an email, the last one before @) |

An edit goes to the field voice input is on. If the word isn't there, it
goes to the one other field that has it. Add "in my email" or "in the last
name" to pick the field. An edit is kept as said: the name and email
checks below don't change it back.

Clicking into a field moves voice input there too. Names and addresses
are added with a space. Email and phone pieces are joined: "venu", then
"at gmail dot com", makes venu@gmail.com. A date of birth is replaced.
The field flashes when text lands in it. The routing is in
`src/routeTranscript.ts`.

## Changing the speech model

The models to choose from are listed in
[`src/transcribers/models.ts`](src/transcribers/models.ts).

- **Try a model while the app runs:** open the app with `?debug` and pick
  one from **Model** in the Model settings panel. It's saved in that browser.
- **Change the default:** set `VITE_SPEECH_MODEL` in `.env.local` to the
  model's id (see [`.env.example`](.env.example)) and restart `npm run dev`.
- **Add a model:** add a line to `MODELS` in `models.ts`.

Two kinds of server are supported:

| Server type | `model` means | Notes |
|---|---|---|
| `whisper.cpp` | a ggml file in the folder `whisper-server` was started from, e.g. `ggml-large-v3.bin` | The app switches the running server to it (`POST /load`). Empty keeps the server's current model. |
| `openai` | the model name the server expects | Any server with `POST /v1/audio/transcriptions`: OpenAI, Groq, Speaches, LocalAI, vLLM. |

API keys for cloud servers are entered in the `?debug` panel only. Don't put
them in `.env.local` or `.env.demo`, because those are built into the page
that `npm run demo` serves.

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

The other way is to leave **Translate to English** off and the language
empty (auto-detect), so Whisper writes Malayalam in Malayalam script. Text
correction (below) then turns the field words, numbers and names into
English. Translation often rewrites names and emails, so this may do
better; `npm run eval` compares the two (`translate-*` against `auto-*`).

## Text correction

Between the speech model and the form, `src/correction/` cleans up what
Whisper wrote:

1. **Malayalam** (`malayalam.ts`): field words, numbers and months become
   English, and names are transliterated (വേണു → Venu). This lets
   Malayalam be transcribed rather than translated, since translation
   rewrites names and emails. Words like "enn aan", "ennanu" or
   എന്നാണ് after a value ("Ashok enn aan" = "it's Ashok") are dropped, so
   they don't become part of the name.
2. **Rules** (`normalize.ts`): "at the rate" → @, "g mail" → gmail, letter
   names in spellings ("double you" → W), and numbers said in pairs
   ("ninety eight forty seven" → 9847).
3. **The parser** (`voiceParser.ts` via `routeTranscript.ts`), as before.
4. **Checks** (`validate.ts`): email shape (fixing near-miss domains like
   gmial.com), phone length, a plausible birth date, names made of letters.
   An email is also matched against the first and last name already in
   the form: "venu gopaal at gmail dot com" with Venu Gopal filled in gives
   venugopal@gmail.com. An email spelled out letter by letter is kept as
   spelled.
5. **Names** (`names.ts`): first and last names are checked against lists
   of common Indian names in `src/correction/names/`.
   - An English word that sounds like a listed name is fixed, and so are
     two words that join into one: "Venue" → Venu, "Our June" → Arjun.
     The "last heard" line shows what was heard.
   - Any other near miss is kept as heard, with **Did you mean …?**
     buttons under the field, because Indian names have several correct
     spellings ("Shreja" → Sreeja?).
   - Unknown names, names of three letters or fewer, and names spelled
     letter by letter are left alone.
   - To add a name, add it to `firstNames.ts` or `surnames.ts`. Put other
     spellings of the same name with it, joined by ` / `, e.g.
     `Sreeja / Shreeja`.
6. **A local LLM** (`llm.ts`, Ollama): asked only when the rules couldn't
   tell which field a phrase is for, a value failed its check, a value came
   from transliterated Malayalam, or Malayalam filled nothing. Its answer is
   used only if every part of each value appears in what was heard
   (`grounding.ts`), so it can't invent values, and it never overwrites a
   value the rules got cleanly. If Ollama is down or slow (8s), the rules'
   answer stands.

Settings, in `.env.local` (see [`.env.example`](.env.example)) or the
`?debug` panel:

| Variable | Default | Meaning |
|---|---|---|
| `VITE_CORRECTION` | `rules+llm` | `off` (parser only), `rules`, or `rules+llm` |
| `VITE_CORRECTION_LLM_MODEL` | `qwen3:4b` | The Ollama model. `gemma3:4b` also works but is slower and more likely to fill a wrong value. Run `ollama pull <model>` first |
| `VITE_CORRECTION_LLM_URL` | `http://127.0.0.1:11434` in dev, none in a build | The Ollama server |

The form text holds personal details, so keep the LLM local. A deployed
site has no LLM step unless `VITE_CORRECTION_LLM_URL` is set when building.
With `?debug`, the "last heard" line shows `[rules]` or `[llm]`: the stage
that filled the fields. `npm test` runs the correction tests.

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

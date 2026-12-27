# Measuring speech accuracy

Record phrases in the app, write down what was meant, then score any
speech settings against them with `npm run eval`. Two numbers come out:

- **Field accuracy**: how often a field ends up with the right value
  after the app corrects and parses the transcript (see "Text correction"
  in the [main README](../README.md)). This is what users see, so it's the
  main score. It's also broken down per field and per spoken language.
- **WER (en)**: word error rate of the raw transcript, for clips spoken in
  English only. Translations of Malayalam can be right in many wordings,
  so they're judged by field accuracy alone.

`eval/clips` and `eval/results` are git-ignored: they hold voices and
personal details. Record with made-up details.

## 1. Record clips

1. Run `npm run dev` (it starts the speech servers too), then open the app with `?debug`.
2. In **Model settings**, tick **Save clips for testing**.
3. Fill in the form by voice the way a real user would. Each phrase is saved
   as `eval/clips/<id>.wav` plus `<id>.json`, with the transcript, the
   settings used, the field the cursor was in and the form values before
   the phrase.

Aim for 60–100 phrases: every field, English, Malayalam and mixed speech,
spelled names, and more than one speaker if you can.

## 2. Label them

In each `.json`, fill in:

| Key | What to put |
|---|---|
| `spoken` | `"en"`, `"ml"` or `"mixed"`: the language actually spoken |
| `reference` | What was said, word for word. For `ml` or `mixed`, its English meaning |
| `expected` | The field values the phrase should produce, e.g. `{"email": "anna.k@gmail.com"}`. Dates as `YYYY-MM-DD` |
| `notes` | Optional: noisy room, fast speech, … |

A phrase that should fill nothing (e.g. "um, okay") gets `"expected": {}`
plus a `reference`. Any field it fills then counts as an extra fill.
Clips with neither a `reference` nor `expected` are skipped.

## 3. Score settings

```sh
npm run eval                                  # every config
npm run eval -- --only app,large-v3-translate # some of them
```

Configs live in [`configs.json`](configs.json). Each has a `name`, an
optional `model` (an id from `src/transcribers/models.ts`), and `settings`
to change from the app's defaults. `app` changes nothing, so it scores
exactly what `npm run dev` uses (`.env` plus `.env.local`).

- With whisper.cpp, each config **switches the running server's model**
  (`POST /load`), which also affects the app if it's open. A config without
  a model (`"model": "server"`) uses whatever the server has loaded at that
  point, not necessarily what it started with.
- For a cloud server, set the key in your shell, not in `configs.json`:
  `SPEECH_API_KEY=... npm run eval -- --only openai`.

- `settings` can also set `correction` (`off`, `rules`, `rules+llm`) and
  `llmModel`, e.g. `auto-rules-qwen`. Configs that differ only in these
  share one transcription per clip, so they're cheap to add. The `rules+llm`
  ones need Ollama running (`npm run speech` starts it).

The script prints the clips it got wrong (with the corrected text and the
stage that filled them) and a summary table. "LLM asked" is the share of
phrases sent to the LLM, and "LLM ms" its median time. Every clip's
transcript and score is saved in `eval/results/<time>-<config>.json`, so
you can compare runs over time.

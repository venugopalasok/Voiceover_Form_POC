#!/bin/sh
# Installs what `npm run dev` / `npm run speech` start (see speechServers.ts):
#   whisper.cpp  Homebrew's whisper-server, which uses the Mac's GPU (Metal)
#   Speaches     an OpenAI-compatible faster-whisper server, in .speech/speaches
#   Ollama       a local LLM server, plus the model the text correction uses
# Safe to run again: it only does what's missing, and moves Speaches to the
# pinned version.
set -eu

cd "$(dirname "$0")/.."

# The Speaches version this was tested with. Change it to upgrade.
SPEACHES_REPO=https://github.com/speaches-ai/speaches.git
SPEACHES_COMMIT=993994f7984bf3fe9655b267448328cf66fccb42
SPEACHES_DIR=.speech/speaches

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is needed: https://brew.sh" >&2
  exit 1
fi

if command -v whisper-server >/dev/null 2>&1; then
  echo "whisper.cpp: installed ($(command -v whisper-server))"
else
  echo "whisper.cpp: installing with Homebrew…"
  brew install whisper-cpp
fi

if ! command -v uv >/dev/null 2>&1; then
  echo "uv: installing with Homebrew…"
  brew install uv
fi

if [ ! -d "$SPEACHES_DIR/.git" ]; then
  echo "Speaches: downloading into ${SPEACHES_DIR}…"
  mkdir -p "$(dirname "$SPEACHES_DIR")"
  git clone --quiet "$SPEACHES_REPO" "$SPEACHES_DIR"
fi
if [ "$(git -C "$SPEACHES_DIR" rev-parse HEAD)" != "$SPEACHES_COMMIT" ]; then
  git -C "$SPEACHES_DIR" fetch --quiet origin
  git -C "$SPEACHES_DIR" checkout --quiet "$SPEACHES_COMMIT"
fi
echo "Speaches: installing its Python packages (Python 3.12, from uv.lock)…"
(cd "$SPEACHES_DIR" && uv sync --frozen --quiet)

# The text-correction LLM (src/correction/llm.ts). Override with
# CORRECTION_LLM_MODEL=gemma3:4b npm run speech:setup.
LLM_MODEL=${CORRECTION_LLM_MODEL:-qwen3:4b}
if command -v ollama >/dev/null 2>&1; then
  echo "Ollama: installed ($(command -v ollama))"
else
  echo "Ollama: installing with Homebrew…"
  brew install ollama
fi
if ! curl -fsS -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
  echo "Ollama: starting it to download the model…"
  ollama serve >/dev/null 2>&1 &
  OLLAMA_PID=$!
  trap 'kill "$OLLAMA_PID" 2>/dev/null || true' EXIT
  i=0
  until curl -fsS -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 30 ]; then echo "Ollama didn't start." >&2; exit 1; fi
    sleep 1
  done
fi
echo "Ollama: getting ${LLM_MODEL} (about 3 GB the first time)…"
ollama pull "$LLM_MODEL"

echo
echo "Done. The speech servers start with \`npm run dev\`, or on their own with"
echo "\`npm run speech\`. Speaches downloads its model the first time it starts."

#!/usr/bin/env bash
set -euo pipefail

MODEL_PATH="${LOCAL_LLM_MODEL_PATH:-/mnt/newvolume/PROJECTS/Kypson Task/models/qwen2.5-1.5b-instruct-q4_k_m.gguf}"
HOST="${LOCAL_LLM_HOST:-127.0.0.1}"
PORT="${LOCAL_LLM_PORT:-8081}"
THREADS="${LOCAL_LLM_THREADS:-6}"
THREADS_BATCH="${LOCAL_LLM_THREADS_BATCH:-8}"
CTX="${LOCAL_LLM_CTX:-2048}"
PARALLEL="${LOCAL_LLM_PARALLEL:-1}"

if command -v llama-server >/dev/null 2>&1; then
  LLAMA_BIN="$(command -v llama-server)"
elif [[ -x "$HOME/.local/opt/llama.cpp/llama-server" ]]; then
  LLAMA_BIN="$HOME/.local/opt/llama.cpp/llama-server"
elif [[ -x "$HOME/.local/bin/llama-server" ]]; then
  LLAMA_BIN="$HOME/.local/bin/llama-server"
else
  echo "Error: llama-server not found on PATH or in ~/.local/opt/llama.cpp." >&2
  echo "Install llama.cpp prebuilt CPU binary for Linux x86_64 from:" >&2
  echo "  https://github.com/ggml-org/llama.cpp/releases" >&2
  echo "Place 'llama-server' in /usr/local/bin or ~/.local/bin and re-run." >&2
  exit 1
fi

if [[ ! -f "$MODEL_PATH" ]]; then
  echo "Error: GGUF model not found at: $MODEL_PATH" >&2
  echo "Set LOCAL_LLM_MODEL_PATH to your downloaded .gguf file." >&2
  exit 1
fi

exec "$LLAMA_BIN" \
  -m "$MODEL_PATH" \
  --alias qwen2.5-1.5b-instruct \
  --host "$HOST" \
  --port "$PORT" \
  --ctx-size "$CTX" \
  --threads "$THREADS" \
  --threads-batch "$THREADS_BATCH" \
  --parallel "$PARALLEL" \
  --cache-reuse 256 \
  --cont-batching \
  --jinja

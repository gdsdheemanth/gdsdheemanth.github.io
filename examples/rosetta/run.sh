#!/bin/sh
# usage: ./run.sh <scenario> <python script> ; needs the fake server: python3 fake_claude.py &
# PY can point at the venv python.
PY=${PY:-python3}
curl -s -XPOST localhost:${PORT:-8799}/_reset >/dev/null
CREWAI_DISABLE_TELEMETRY=true CREWAI_TRACING_ENABLED=false OTEL_SDK_DISABLED=${OTEL_SDK_DISABLED:-true} PYDANTIC_AI_NO_BANNER=1 PYDANTIC_AI_NO_VERSION_CHECK=1 OPENAI_AGENTS_DISABLE_TRACING=${OPENAI_AGENTS_DISABLE_TRACING:-1} ANTHROPIC_API_KEY=dummy ANTHROPIC_BASE_URL=http://127.0.0.1:${PORT:-8799}/s/$1 ANTHROPIC_API_BASE=http://127.0.0.1:${PORT:-8799}/s/$1 $PY "$2"

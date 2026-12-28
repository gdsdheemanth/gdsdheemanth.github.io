# rosetta test rig

`fake_claude.py` is a scripted local server that speaks the Anthropic Messages API (streaming and not).
Scenarios live in `scenarios.py` (item i answers call i; an item is a response or a function of the request).
Point any real client at `http://127.0.0.1:8799/s/<scenario>` (env `ANTHROPIC_BASE_URL`, and `ANTHROPIC_API_BASE` for LiteLLM).
`run.sh <scenario> <script.py>` resets the call counters and runs a script; `GET /_log` returns every request (body, headers, scenario, index).
Tool names in a script are mapped to the offered tool whose name ends with them (for example `mcp__support__refund_order`).
The scenarios match the code in the "Same task, every framework" section of the Agentic AI course (verified 2026-12-29). Start the server with `python3 fake_claude.py &`, then `PY=<venv>/bin/python ./run.sh <scenario> your_script.py`.

Environments used (throwaway virtual environments; recreate with uv, Python 3.12):
- main: anthropic 2.25.0, claude-agent-sdk 0.2.205, langchain 1.7.1, langchain-anthropic 1.9.3, langgraph 1.3.6, google-adk 2.17.1, litellm 1.115.1, openai-agents 0.30.0, pydantic-ai 2.85.0, agent-framework-core 1.29.0, agent-framework-anthropic 1.0.0b261215
- crewai: crewai[anthropic] 1.15.56 (needs an older openai than openai-agents, so a separate venv); `PY=<venv>/bin/python ./run.sh ...`
Set CREWAI_TRACING_ENABLED=false etc. (run.sh does) to stop telemetry prompts.

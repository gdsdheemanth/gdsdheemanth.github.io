# Examples written for the newer course topics

Each folder holds the example scripts and the scripted replies (`scenarios.py`) that were used to run the code of one group of course topics offline. They talk to the local scripted Claude server in `../rosetta/` (`fake_claude.py`): copy a folder's `scenarios.py` over the one there, start the server (`python3 fake_claude.py &`), point `ANTHROPIC_BASE_URL` at `http://127.0.0.1:8799/s/<scenario>` with `ANTHROPIC_API_KEY=dummy`, and run the script. The model is a script, so the printed lines show how the code behaves, not how real Claude would answer. To use the real API, remove the base URL setting and set a real key.

- `safety`: containment, oversight, reward and residency checks
- `dataplatforms`: notebook analysis loop and the streaming agent
- `interfaces`: streaming endpoint, Slack-style handler and interlock
- `evaluation_production_roles`: user simulator, prompt registry, scheduler, harness and the ROI calculation
- `patterns_tuning_memory`: deep research, tree search, skill library, RL environment, advanced and multimodal retrieval
- `mcp_agentbuilders`: mock merchant checkout and registry lookup

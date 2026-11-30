# New Windows PC: get into Pi without shared login

This is the tested **standard Pi recovery setup**, not the full piNen shared-login installation. It installs Pi 0.87.1 in a new folder and does not touch an existing account, install, or owner.

1. Install Node.js LTS (22.19 or newer) from nodejs.org. Keep `setup-standard.ps1` from `agent/shared-login/portable` on the new PC. No files from your old login are needed.
2. In private PowerShell, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-standard.ps1` from the script's folder. It prints `0.87.1` and the command to open Pi. By default it uses `%LOCALAPPDATA%\PiStandard`.
3. Run the printed command in your private terminal. Enter `/login`, select your provider and follow the prompts. Open any sign-in link in your own browser. Use `/model` to pick the model. Never send a login link, key or callback to a bot, or copy the old `auth.json` or shared-login directory.

**Claude:** Use `/login anthropic` if your account's sign-in method is offered, or have your private shell/secret manager supply `ANTHROPIC_API_KEY` before starting Pi. Choose Claude under `anthropic` in `/model`.

**GLM:** Use the Z.ai Coding Plan key via `ZAI_API_KEY` in the private shell/secret manager before starting Pi. Look for `zai` in `/model`. No key belongs in this setup script or the shared configuration.

**Local:** Start Ollama and download a model you can run on the PC. In the new install's `agent\models.json`, add a provider named `ollama` with `baseUrl` `http://127.0.0.1:11434/v1`, `api` `openai-completions`, dummy `apiKey` `ollama`, and `models` containing an `id` matching `ollama list`. Pick it in `/model`. Ollama needs no real key at that loopback address.

For a new standard Pi session you can prefer one provider and give Pi a backup: run the printed command with `--models "openai-codex/*,anthropic/*,zai/*,ollama/<your-model>"`. Pi starts on the first available model in that list and warns about unmatched patterns. This is a startup choice, not a promise to switch a running session during an outage. In a clean test with OpenAI signed out, an ordered model list selected a local SmolLM2 model and Pi received a genuine reply over loopback.

**Still in progress:** Full credential-free piNen setup, private shared browser sign-in on the new PC, and failover after a provider is already in use. The Windows logon helper is for an existing verified shared installation; it does not create a shared login or move credentials.

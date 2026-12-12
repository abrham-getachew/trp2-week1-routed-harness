# Installs the pinned Pi version and the router plugin for local use (Windows PowerShell).
#   powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
# Harbor runs do not need this: scripts\run.ps1 installs Pi 1.5.2 in the container and mounts the plugin.
$ErrorActionPreference = "Stop"
$Repo = Split-Path -Parent $PSScriptRoot
npm install -g "@earendil-works/pi-coding-agent@1.5.2"
$ext = Join-Path $HOME ".pi\agent\extensions\router"
New-Item -ItemType Directory -Force -Path $ext | Out-Null
Copy-Item -Force (Join-Path $Repo "router\index.ts") $ext
Copy-Item -Force (Join-Path $Repo "POLICY.md") (Join-Path $HOME ".pi\agent\router-POLICY.md")
Write-Host "Installed. Start Pi with:  pi --provider router --model auto   (keys: GEMINI_API_KEY, OPENROUTER_API_KEY)"

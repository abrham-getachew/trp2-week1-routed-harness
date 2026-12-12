# Runs Pi through Harbor for one configuration.
#   A    = Pi pinned to the strongest model (Gemini 4 Hydrogen), default effort, no plugin
#   B    = Pi pinned to the cheapest model (Nemotron 3.5 Lightning, free), no plugin
#   Best = Pi with the router plugin (virtual model router/auto), engine from -Engine
#
# Examples (from the repo folder):
#   .\scripts\run.ps1 -Config Best -Dataset harbor/hello-world            # smoke test of the plugin
#   .\scripts\run.ps1 -Config B -Task swe-rebench/delgan__loguru-1425       # one task
#   .\scripts\run.ps1 -Config A -HeldOut                                    # every id in HELDOUT.md
# Agent setup downloads Node + Pi in every task, so it gets a long time limit (-SetupTimeoutMultiplier 10 = 60 min).
#
# Set your keys first in the same window (never commit them):
#   $env:GEMINI_API_KEY = "..." ; $env:OPENROUTER_API_KEY = "..."
param(
  [Parameter(Mandatory = $true)][ValidateSet("A", "B", "Best", "Oracle")] [string]$Config,
  [string]$Task = "",
  [string]$Dataset = "",
  [switch]$HeldOut,
  [string]$HeldOutDataset = "swe-rebench/swe-rebench-leaderboard",
  [int]$Concurrent = 1,
  [ValidateSet("rules", "score")] [string]$Engine = "rules",
  [string]$PiVersion = "1.5.2",
  [double]$TimeoutMultiplier = 5,
  [double]$SetupTimeoutMultiplier = 10,   # agent setup downloads Node + Pi (~100 MB) in every task
  [int]$MaxRetries = 2,
  [int]$TestSwitchEvery = 0
)
$ErrorActionPreference = "Stop"
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"   # Harbor reads Pi's log with open() and no encoding; on Windows that is cp1252 and crashes on UTF-8 text
$Repo = Split-Path -Parent $PSScriptRoot
$RepoFwd = ($Repo -replace '\\', '/')
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$JobName = "$Config-$Stamp"

if ($Config -eq "Oracle") {
  # Reference solution, no model calls: used to download the task images and check the tasks work.
  $HarborArgs = @("run", "-a", "oracle", "-n", "$Concurrent", "--timeout-multiplier", "$TimeoutMultiplier", "--agent-setup-timeout-multiplier", "$SetupTimeoutMultiplier",
    "--max-retries", "$MaxRetries", "--job-name", $JobName, "-o", "runs")
} else {
  if (-not $env:GEMINI_API_KEY) { throw 'Set $env:GEMINI_API_KEY first' }
  if (-not $env:OPENROUTER_API_KEY) { throw 'Set $env:OPENROUTER_API_KEY first' }
  $Model = @{ A = "google/gemini-3.5-flash-lite"; B = "openrouter/nvidia/nemotron-3.5-lightning:free"; Best = "router/auto" }[$Config]
  $HarborArgs = @("run", "-a", "pi", "-m", $Model, "-n", "$Concurrent",
    "--timeout-multiplier", "$TimeoutMultiplier", "--agent-setup-timeout-multiplier", "$SetupTimeoutMultiplier", "--max-retries", "$MaxRetries", "--ak", "version=$PiVersion",
    "--ae", "GEMINI_API_KEY=$($env:GEMINI_API_KEY)", "--ae", "OPENROUTER_API_KEY=$($env:OPENROUTER_API_KEY)",
    "--job-name", $JobName, "-o", "runs")
}

if ($Config -eq "Best") {
  $mounts = @(
    @{ type = "bind"; source = "$RepoFwd/router"; target = "/root/.pi/agent/extensions/router"; read_only = $true },
    @{ type = "bind"; source = "$RepoFwd/POLICY.md"; target = "/root/.pi/agent/router-POLICY.md"; read_only = $true },
    # Read-only view of runs/: rule 11c reads the notes earlier tasks wrote about used-up daily quotas.
    @{ type = "bind"; source = "$RepoFwd/runs"; target = "/root/.pi/agent/runs-shared"; read_only = $true }
  ) | ConvertTo-Json -Compress
  New-Item -ItemType Directory -Force -Path (Join-Path $Repo "runs") | Out-Null
  if ($PSVersionTable.PSVersion.Major -lt 7) { $mounts = $mounts -replace '"', '\"' }  # Windows PowerShell 5.1 drops inner quotes
  $HarborArgs += @("--mounts", $mounts, "--ae", "ROUTER_ENGINE=$Engine", "--ae", "ROUTER_POLICY=/root/.pi/agent/router-POLICY.md", "--ae", "ROUTER_SHARED_RUNS=/root/.pi/agent/runs-shared")
  if ($TestSwitchEvery -gt 0) { $HarborArgs += @("--ae", "ROUTER_TEST_SWITCH_EVERY=$TestSwitchEvery") }  # tuning test only
}

if ($HeldOut) {
  $ids = Select-String -Path (Join-Path $Repo "HELDOUT.md") -Pattern 'tasks/(swe-rebench/[A-Za-z0-9_.-]+)' -AllMatches |
    ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique
  if (-not $ids) { throw "No task ids found in HELDOUT.md" }
  Write-Host "Held-out ids: $($ids -join ', ')"
  # One job over the dataset, filtered to the held-out names (-i accepts globs).
  $HarborArgs += @("-d", $HeldOutDataset)
  # Exact task names with the dataset prefix, e.g. swe-rebench/copier-org__copier-2646
  # (no "*": harbor expands wildcards against local files on Windows).
  foreach ($id in $ids) { $HarborArgs += @("-i", $id) }
} elseif ($Task) { $HarborArgs += @("-t", $Task) }
elseif ($Dataset) { $HarborArgs += @("-d", $Dataset) }
else { throw "Give -Task, -Dataset or -HeldOut" }

$shown = ($HarborArgs -join " ")
foreach ($k in @($env:GEMINI_API_KEY, $env:OPENROUTER_API_KEY)) { if ($k) { $shown = $shown -replace [regex]::Escape($k), "***" } }
Write-Host "harbor $shown"
Write-Host "Started $(Get-Date -Format 'HH:mm:ss'). Do not click inside this window while it runs." -ForegroundColor Yellow
& harbor @HarborArgs
Write-Host "Finished $(Get-Date -Format 'HH:mm:ss'). Results in runs\$JobName" -ForegroundColor Green
Write-Host "Before committing, run:  python tools\scrub_secrets.py runs" -ForegroundColor Yellow

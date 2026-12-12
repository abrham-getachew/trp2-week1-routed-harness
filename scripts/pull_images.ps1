# Downloads the five held-out task images one at a time, retrying when the internet drops.
#   powershell -ExecutionPolicy Bypass -File .\scripts\pull_images.ps1
# Image names come from each task's environment/Dockerfile (FROM line) in Harbor's task cache.
$imgs = @(
  "copier-org_1776_copier-2646",
  "nesquena_1776_hermes-webui-330_interface",
  "olofk_1776_fusesoc-776_interface",
  "pyinfra-dev_1776_pyinfra-1679_interface",
  "sigma67_1776_ytmusicapi-909_interface"
)
foreach ($i in $imgs) {
  $name = "swerebench/sweb.eval.x86_64.$($i):latest"
  for ($try = 1; $try -le 30; $try++) {
    Write-Host "$(Get-Date -Format HH:mm) pulling $name (try $try)" -ForegroundColor Yellow
    docker pull $name
    if ($LASTEXITCODE -eq 0) { Write-Host "$(Get-Date -Format HH:mm) DONE $name" -ForegroundColor Green; break }
    Start-Sleep -Seconds 15
  }
}
Write-Host "$(Get-Date -Format HH:mm) ALL IMAGES DONE" -ForegroundColor Green

<#
.SYNOPSIS
  Put the shop online from this PC: start the production stack with the
  Cloudflare tunnel, then point the Vercel frontend at the tunnel's URL.

.DESCRIPTION
  1. Starts docker-compose.yml + docker-compose.prod.yml + docker-compose.tunnel.yml.
  2. Reads the tunnel URL (https://<random>.trycloudflare.com) from cloudflared's log.
  3. Waits until the gateway answers through that URL.
  4. If the URL differs from the last run, sets NEXT_PUBLIC_API_URL on Vercel
     (production) and redeploys the production site, because the value is baked
     into the frontend at build time.

  One-time setup, in fe-e.commerce:  npx vercel login   then   npx vercel link
  Settings come from be-e.commerce/.env (POSTGRES_PASSWORD, VERCEL_PRODUCTION_HOST).

.PARAMETER Build
  Rebuild the images first (after pulling or changing backend code).

.PARAMETER Stop
  Take the site offline and go back to the dev stack (docker compose up -d).

.PARAMETER SkipVercel
  Start the stack and print the URL, but leave Vercel alone.

.PARAMETER ForceVercel
  Update Vercel and redeploy even if the URL did not change.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-public.ps1
#>
param(
  [switch]$Build,
  [switch]$Stop,
  [switch]$SkipVercel,
  [switch]$ForceVercel
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$BeDir = Split-Path $PSScriptRoot -Parent
$FeDir = Join-Path (Split-Path $BeDir -Parent) 'fe-e.commerce'
$LastUrlFile = Join-Path $BeDir '.tunnel-url'
$Compose = @('compose', '-f', 'docker-compose.yml', '-f', 'docker-compose.prod.yml', '-f', 'docker-compose.tunnel.yml')
$VercelCli = @('--yes', 'vercel@68.6.0')

function Write-Step([string]$text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

function Read-DotEnv([string]$path) {
  $values = @{}
  if (Test-Path $path) {
    foreach ($line in Get-Content $path) {
      if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$') { $values[$matches[1]] = $matches[2] }
    }
  }
  return $values
}

function Invoke-Native([string]$exe, [string[]]$arguments) {
  # docker and npx print progress on stderr. PowerShell 5.1 turns redirected
  # stderr into errors, which 'Stop' would abort on; judge by the exit code.
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $exe @arguments } finally { $ErrorActionPreference = $saved }
  if ($LASTEXITCODE -ne 0) { throw "'$exe $($arguments -join ' ')' failed (exit code $LASTEXITCODE)." }
}

Push-Location $BeDir
try {
  & docker info *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop is not running. Start it, wait until it says "Engine running", then run this again.' }

  if ($Stop) {
    Write-Step 'Taking the site offline'
    Invoke-Native 'docker' ($Compose + @('down'))
    Write-Step 'Starting the dev stack again'
    Invoke-Native 'docker' @('compose', 'up', '-d')
    if (Test-Path $LastUrlFile) { Remove-Item $LastUrlFile }
    Write-Host "`nOffline. The Vercel page still loads but shows no data until you run this script again." -ForegroundColor Yellow
    return
  }

  $settings = Read-DotEnv (Join-Path $BeDir '.env')
  if (-not $settings['POSTGRES_PASSWORD']) { throw 'POSTGRES_PASSWORD is missing from be-e.commerce/.env (copy .env.example and fill it in).' }

  Write-Step 'Starting the production stack and the tunnel (first run builds images: several minutes)'
  $up = $Compose + @('up', '-d', '--wait', '--wait-timeout', '400')
  if ($Build) { $up += '--build' }
  Invoke-Native 'docker' $up

  Write-Step 'Reading the tunnel URL'
  $url = $null
  for ($i = 0; $i -lt 30 -and -not $url; $i++) {
    # cloudflared logs to stderr; cmd keeps PowerShell 5.1 from turning that into errors.
    $log = cmd /c 'docker logs ecommerce-cloudflared 2>&1'
    $found = $log | Select-String -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches
    if ($found) { $url = $found[-1].Matches[-1].Value } else { Start-Sleep -Seconds 2 }
  }
  if (-not $url) { throw 'No tunnel URL in the cloudflared log. Check: docker logs ecommerce-cloudflared' }
  Write-Host "Tunnel: $url"

  Write-Step 'Waiting for the gateway to answer through the tunnel'
  $healthy = $false
  for ($i = 0; $i -lt 30 -and -not $healthy; $i++) {
    try {
      $res = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri "$url/health"
      $healthy = $res.StatusCode -eq 200
    } catch { Start-Sleep -Seconds 3 }
  }
  if (-not $healthy) { throw "The tunnel URL does not answer yet: $url/health. Wait a minute and run the script again." }
  Write-Host 'Gateway reachable from the internet.'

  $previous = ''
  if (Test-Path $LastUrlFile) { $previous = (Get-Content $LastUrlFile -Raw).Trim() }
  $site = $settings['VERCEL_PRODUCTION_HOST']

  if ($SkipVercel) {
    Write-Host "`nVercel not touched (-SkipVercel). Set NEXT_PUBLIC_API_URL=$url there yourself if it changed." -ForegroundColor Yellow
  } elseif ($url -eq $previous -and -not $ForceVercel) {
    Write-Host "`nSame URL as last time; Vercel already points here." -ForegroundColor Green
  } else {
    if (-not $site) { throw 'VERCEL_PRODUCTION_HOST is missing from be-e.commerce/.env (e.g. my-shop.vercel.app).' }
    if (-not (Test-Path (Join-Path $FeDir '.vercel\project.json'))) {
      throw "fe-e.commerce is not linked to Vercel yet. Run once:  cd `"$FeDir`"; npx vercel login; npx vercel link"
    }

    Push-Location $FeDir
    try {
      Write-Step 'Setting NEXT_PUBLIC_API_URL on Vercel (production)'
      Invoke-Native 'npx.cmd' ($VercelCli + @('env', 'add', 'NEXT_PUBLIC_API_URL', '--environment', 'production', '--value', $url, '--force', '--yes'))

      Write-Step "Rebuilding https://$site with the new URL (about 1-2 minutes)"
      Invoke-Native 'npx.cmd' ($VercelCli + @('redeploy', $site, '--environment', 'production'))
    } finally {
      Pop-Location
    }
    Set-Content -Path $LastUrlFile -Value $url -Encoding ascii
  }

  Write-Host ''
  Write-Host "Online:  https://$site" -ForegroundColor Green
  Write-Host "API:     $url"
  Write-Host 'Keep this PC awake with Docker running. To go offline: scripts\start-public.ps1 -Stop'
} finally {
  Pop-Location
}

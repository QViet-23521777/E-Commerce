<#
.SYNOPSIS
  Put the shop online from this PC: start the production stack with Tailscale
  Funnel (or a Cloudflare quick tunnel with -Quick), then point the Vercel
  frontend at the public URL.

.DESCRIPTION
  1. Starts docker-compose.yml + docker-compose.prod.yml + docker-compose.funnel.yml
     (or docker-compose.tunnel.yml with -Quick).
  2. Reads the public URL: https://ecommerce.<tailnet>.ts.net from the tailscale
     container, which stays the same across restarts; or, with -Quick,
     https://<random>.trycloudflare.com from cloudflared's log.
  3. Waits until the gateway answers through that URL.
  4. If the URL differs from the last run, sets NEXT_PUBLIC_API_URL on Vercel
     (production) and redeploys the production site, because the value is baked
     into the frontend at build time.

  One-time setup, in fe-e.commerce:  npx vercel login   then   npx vercel link
  Funnel also needs the Tailscale setup described in docker-compose.funnel.yml.
  Settings come from be-e.commerce/.env (POSTGRES_PASSWORD, VERCEL_PRODUCTION_HOST,
  TS_AUTHKEY for the first Funnel start).

.PARAMETER Quick
  Use the Cloudflare quick tunnel instead of Tailscale Funnel. Its URL changes
  on every restart, so Vercel is redeployed each time.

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
  [switch]$Quick,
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
$TunnelFile = if ($Quick) { 'docker-compose.tunnel.yml' } else { 'docker-compose.funnel.yml' }
$Compose = @('compose', '-f', 'docker-compose.yml', '-f', 'docker-compose.prod.yml', '-f', $TunnelFile)
# OSRM only starts once scripts/osrm-prepare.sh has produced its data.
if (Test-Path (Join-Path $BeDir 'osrm-data/vietnam-latest.osrm.mldgr')) { $Compose = @('compose', '--profile', 'osrm') + $Compose[1..($Compose.Count - 1)] }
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

  if (-not $Quick -and -not $settings['TS_AUTHKEY']) {
    Write-Host 'TS_AUTHKEY is empty in be-e.commerce/.env. Fine if Funnel has started before (the ts-state volume keeps the sign-in); a first start needs it.' -ForegroundColor Yellow
  }

  Write-Step 'Starting the production stack and the tunnel (first run builds images: several minutes)'
  # --remove-orphans drops the other tunnel's container (cloudflared or
  # tailscale): both claim 172.29.250.10, so the new one cannot start beside it.
  $up = $Compose + @('up', '-d', '--remove-orphans', '--wait', '--wait-timeout', '400')
  if ($Build) { $up += '--build' }
  Invoke-Native 'docker' $up

  Write-Step 'Reading the public URL'
  $url = $null
  for ($i = 0; $i -lt 30 -and -not $url; $i++) {
    if ($Quick) {
      # cloudflared logs to stderr; cmd keeps PowerShell 5.1 from turning that into errors.
      $log = cmd /c 'docker logs ecommerce-cloudflared 2>&1'
      $found = $log | Select-String -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches
      if ($found) { $url = $found[-1].Matches[-1].Value }
    } else {
      # DNSName is "ecommerce.<tailnet>.ts.net." once the node has signed in.
      $status = cmd /c 'docker exec ecommerce-tailscale tailscale status --json 2>nul'
      if ($LASTEXITCODE -eq 0 -and $status) {
        $name = (($status -join "`n") | ConvertFrom-Json).Self.DNSName
        if ($name) { $url = 'https://' + $name.TrimEnd('.') }
      }
    }
    if (-not $url) { Start-Sleep -Seconds 2 }
  }
  if (-not $url) {
    if ($Quick) { throw 'No tunnel URL in the cloudflared log. Check: docker logs ecommerce-cloudflared' }
    throw 'Tailscale has not signed in. Check TS_AUTHKEY in .env, then: docker logs ecommerce-tailscale'
  }
  Write-Host "Public URL: $url"

  Write-Step 'Waiting for the gateway to answer through the tunnel (a first Funnel start can take up to 10 minutes)'
  $healthy = $false
  $tries = if ($Quick) { 30 } else { 120 }
  for ($i = 0; $i -lt $tries -and -not $healthy; $i++) {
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
  $stopCmd = if ($Quick) { 'scripts\start-public.ps1 -Quick -Stop' } else { 'scripts\start-public.ps1 -Stop' }
  Write-Host "Keep this PC awake with Docker running. To go offline: $stopCmd"
} finally {
  Pop-Location
}

[CmdletBinding()]
param([switch]$Open)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$backend = Join-Path $project 'backend'
$web = Join-Path $project 'web'
$php = Get-Command php -CommandType Application | Select-Object -First 1 -ExpandProperty Source
$npm = Get-Command npm.cmd -CommandType Application | Select-Object -First 1 -ExpandProperty Source

function Invoke-SetupStep {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Setup failed while running $Program $($Arguments -join ' ')."
    }
}

function Test-MintPosService([string]$Origin, [switch]$Web) {
    try {
        $response = Invoke-RestMethod -Uri "$Origin/api/v1/health" -TimeoutSec 2
        if ($response.data.service -ne 'mintpos' -or $response.data.status -ne 'ok') { return $false }
        if ($Web) {
            $page = Invoke-WebRequest -Uri "$Origin/" -UseBasicParsing -TimeoutSec 2
            return $page.Content -match '<title>MintPOS\b'
        }
        return $true
    } catch { return $false }
}

function Find-MintPosService([int]$PreferredPort, [switch]$Web) {
    $network = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    $listeners = $network.GetActiveTcpListeners() | Where-Object { $_.Address.ToString() -in '127.0.0.1', '0.0.0.0', '::' }
    $free = $null
    foreach ($port in $PreferredPort..($PreferredPort + 9)) {
        $origin = "http://127.0.0.1:$port"
        if ($listeners.Port -contains $port) {
            if (Test-MintPosService $origin -Web:$Web) {
                return [pscustomobject]@{ Port = $port; Origin = $origin; Running = $true }
            }
        } elseif (-not $free) {
            $free = [pscustomobject]@{ Port = $port; Origin = $origin; Running = $false }
        }
    }
    if ($free) { return $free }
    throw "No MintPOS service or available port found between $PreferredPort and $($PreferredPort + 9) on 127.0.0.1."
}

function Wait-ForMintPosService([string]$Origin, [System.Diagnostics.Process]$Process, [string]$Log, [switch]$Web) {
    foreach ($attempt in 1..20) {
        if (Test-MintPosService $Origin -Web:$Web) { return }
        if ($Process.HasExited) { break }
        Start-Sleep -Milliseconds 300
    }
    throw "MintPOS did not start at $Origin. See $Log."
}

function Stop-StaleWebBuild {
    $esbuildRoot = Join-Path $web 'node_modules\@esbuild'
    $workerPath = '^' + [regex]::Escape($esbuildRoot) + '\\win32-(?:x64|arm64|ia32)\\esbuild\.exe$'
    foreach ($worker in (Get-Process -Name esbuild -ErrorAction SilentlyContinue)) {
        if ($worker.Path -notmatch $workerPath) { continue }

        # The exact executable path identifies this project's worker. Its parent may be the old Vite server.
        try {
            $workerInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($worker.Id)" -ErrorAction Stop
            if ($workerInfo) {
                $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($workerInfo.ParentProcessId)" -ErrorAction Stop
                if ($parent.Name -eq 'node.exe' -and $parent.CommandLine -match 'node_modules[/\\]vite[/\\]bin[/\\]vite\.js(?:[\s"]|$)') {
                    Stop-Process -Id $parent.ProcessId -ErrorAction Stop
                    Wait-Process -Id $parent.ProcessId -Timeout 5 -ErrorAction SilentlyContinue
                }
            }
        } catch {
            Write-Verbose 'The parent process could not be inspected or stopped.'
        }

        if (-not $worker.HasExited) {
            Write-Host 'Closing the stale MintPOS esbuild worker before reinstalling web dependencies.'
            Stop-Process -InputObject $worker -ErrorAction Stop
            if (-not $worker.WaitForExit(5000)) { throw 'The MintPOS esbuild worker did not exit.' }
        }
    }
}

Push-Location $backend
try {
    if (-not (Test-Path -LiteralPath 'vendor/autoload.php')) {
        $composer = Get-Command composer -CommandType Application | Select-Object -First 1 -ExpandProperty Source
        Invoke-SetupStep $composer @('install','--no-interaction','--prefer-dist')
    }
    if (-not (Test-Path -LiteralPath '.env')) {
        Copy-Item -LiteralPath '.env.example' -Destination '.env'
    }
    if ((Get-Content -LiteralPath '.env' -Raw) -notmatch '(?m)^APP_KEY=\S+') {
        Invoke-SetupStep $php @('artisan','key:generate')
    }
    $driverInfo = & $php artisan about --only=drivers --json | Where-Object { $_ -match '^\s*\{' } | Select-Object -Last 1
    if ($LASTEXITCODE -ne 0 -or -not $driverInfo) { throw 'Could not determine the database driver from Laravel.' }
    $databaseDriver = ($driverInfo | ConvertFrom-Json).drivers.database
    if ($databaseDriver -eq 'sqlite') {
        if (-not (Test-Path -LiteralPath 'database/database.sqlite')) {
            New-Item -ItemType File -Path 'database/database.sqlite' | Out-Null
        }
        Invoke-SetupStep $php @('artisan','migrate','--seed')
    } else {
        Invoke-SetupStep $php @('artisan','migrate')
    }
    $opensslConfig = Join-Path (Split-Path -Parent $php) 'extras/ssl/openssl.cnf'
    $keyArguments = @('artisan','mint:lease-key')
    if (Test-Path -LiteralPath $opensslConfig) { $keyArguments += "--openssl-config=$opensslConfig" }
    Invoke-SetupStep $php $keyArguments
} finally { Pop-Location }

Push-Location $web
try {
    $webDependencies = 'node_modules/vite/bin/vite.js', 'node_modules/esbuild/package.json', 'node_modules/react/package.json', 'node_modules/react-dom/package.json'
    $missingDependency = $webDependencies | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
    if ($missingDependency) {
        Stop-StaleWebBuild
        try {
            Invoke-SetupStep $npm @('ci','--no-audit','--no-fund','--prefer-offline')
        } catch {
            throw "$($_.Exception.Message) If npm reported a locked file, close any MintPOS dev server or restart Windows, then run this launcher again."
        }
    }
} finally { Pop-Location }

$apiService = Find-MintPosService 8000
if (-not $apiService.Running) {
    $apiLog = Join-Path $backend 'storage/logs/mintpos-api.stderr.log'
    $api = Start-Process -FilePath $php -ArgumentList @('-S',"127.0.0.1:$($apiService.Port)",'-t','public','public/index.php') -WorkingDirectory $backend -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $backend 'storage/logs/mintpos-api.stdout.log') -RedirectStandardError $apiLog
    Wait-ForMintPosService $apiService.Origin $api $apiLog
}
$webService = Find-MintPosService 5173 -Web
$webUrl = $webService.Origin
if (-not $webService.Running) {
    $logFolder = Join-Path $backend 'storage/logs'
    $webLog = Join-Path $logFolder 'mintpos-web.stderr.log'
    $node = Get-Command node -CommandType Application | Select-Object -First 1 -ExpandProperty Source
    $previousApiOrigin = $env:MINTPOS_API_ORIGIN
    try {
        $env:MINTPOS_API_ORIGIN = $apiService.Origin
        $ui = Start-Process -FilePath $node -ArgumentList @('node_modules/vite/bin/vite.js','--port',$webService.Port,'--strictPort') -WorkingDirectory $web -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logFolder 'mintpos-web.stdout.log') -RedirectStandardError $webLog
    } finally { $env:MINTPOS_API_ORIGIN = $previousApiOrigin }
    Wait-ForMintPosService $webUrl $ui $webLog -Web
}

Write-Host "MintPOS API         $($apiService.Origin)"
Write-Host "Business workspace  $webUrl/"
Write-Host "Super Admin sign-in $webUrl/super-admin/login"
if ($Open) { Start-Process "$webUrl/" }

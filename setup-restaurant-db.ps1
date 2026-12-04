<#
.SYNOPSIS
  Creates the MySQL database for the restaurant management system, connects the Laravel API to it,
  builds every table from the migrations, loads the demo data and writes a Workbench-ready SQL export.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\setup-restaurant-db.ps1
  powershell -ExecutionPolicy Bypass -File .\setup-restaurant-db.ps1 -User mintpos_app -NoSeed
#>
[CmdletBinding()]
param(
    [string]$Database = 'resturant_db',
    [string]$User = 'root',
    [string]$DbHost = '127.0.0.1',
    [int]$Port = 3306,
    [string]$MySqlBin = 'C:\Program Files\MySQL\MySQL Server 8.0\bin',
    [switch]$NoSeed
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$backend = Join-Path $project 'backend'
$envFile = Join-Path $backend '.env'
$mysql = Join-Path $MySqlBin 'mysql.exe'
$mysqldump = Join-Path $MySqlBin 'mysqldump.exe'
$php = Get-Command php -CommandType Application | Select-Object -First 1 -ExpandProperty Source

if ($Database -notmatch '^[A-Za-z0-9_]{1,64}$') { throw 'Use letters, numbers and underscores for the database name, for example resturant_db.' }
if (-not (Test-Path -LiteralPath $mysql)) { throw "mysql.exe was not found in $MySqlBin. Pass -MySqlBin with your MySQL Server bin folder." }

# 1. MySQL Server must be running. Starting a Windows service needs an administrator PowerShell.
$service = Get-Service -Name 'MySQL80' -ErrorAction SilentlyContinue
if ($service -and $service.Status -ne 'Running') {
    Write-Host 'Starting the MySQL80 service...'
    try { Start-Service -Name 'MySQL80' -ErrorAction Stop }
    catch { throw 'MySQL80 is stopped and could not be started. Open PowerShell as Administrator and run: Start-Service MySQL80   then run this script again.' }
}

# 2. Ask for the MySQL password. It is passed to MySQL through MYSQL_PWD, never on the command line.
$secure = Read-Host "MySQL password for '$User'@$DbHost" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$previousPwd = $env:MYSQL_PWD
$env:MYSQL_PWD = $plain

function Invoke-MySql([string]$Sql) {
    & $mysql "--host=$DbHost" "--port=$Port" "--user=$User" '--default-character-set=utf8mb4' '--batch' '--skip-column-names' "--execute=$Sql"
    if ($LASTEXITCODE -ne 0) { throw 'MySQL rejected the command. Check the user name, password and that MySQL80 is running.' }
}

function Invoke-Artisan([string[]]$Arguments) {
    Push-Location -LiteralPath $backend
    try {
        & $php artisan @Arguments
        if ($LASTEXITCODE -ne 0) { throw "php artisan $($Arguments -join ' ') failed." }
    } finally { Pop-Location }
}

function Set-EnvValue([string]$Text, [string]$Key, [string]$Value) {
    $line = "$Key=$Value"
    if ($Text -match "(?m)^#?[ \t]*$Key=.*$") { return [regex]::Replace($Text, "(?m)^#?[ \t]*$Key=.*$", [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $line }) }
    return $Text.TrimEnd() + "`r`n$line`r`n"
}

try {
    # 3. Create the database.
    Write-Host "Creating database '$Database'..."
    Invoke-MySql "CREATE DATABASE IF NOT EXISTS ``$Database`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

    # 4. Point Laravel at MySQL. The previous .env is kept as .env.before-mysql.
    if (-not (Test-Path -LiteralPath $envFile)) { Copy-Item -LiteralPath (Join-Path $backend '.env.example') -Destination $envFile }
    $backup = Join-Path $backend '.env.before-mysql'
    if (-not (Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $envFile -Destination $backup }
    $text = Get-Content -LiteralPath $envFile -Raw
    $text = [regex]::Replace($text, '(?m)^DB_URL=.*\r?\n?', '')
    $quoted = '"' + ($plain -replace '\\', '\\' -replace '"', '\"') + '"'
    foreach ($pair in @(@('DB_CONNECTION', 'mysql'), @('DB_HOST', $DbHost), @('DB_PORT', "$Port"), @('DB_DATABASE', $Database), @('DB_USERNAME', $User), @('DB_PASSWORD', $quoted))) {
        $text = Set-EnvValue $text $pair[0] $pair[1]
    }
    [IO.File]::WriteAllText($envFile, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Updated backend\.env (previous settings saved to backend\.env.before-mysql)."

    # 5. Build every table from the migrations, then load demo data into an empty database.
    Invoke-Artisan @('config:clear')
    Invoke-Artisan @('migrate', '--force')
    if (-not $NoSeed) { Invoke-Artisan @('db:seed', '--force') }
    if (-not (Test-Path -LiteralPath (Join-Path $backend 'storage/app/pos-lease.pem'))) {
        $ssl = if (Test-Path 'C:/xampp/php/extras/ssl/openssl.cnf') { @('--openssl-config=C:/xampp/php/extras/ssl/openssl.cnf') } else { @() }
        Invoke-Artisan (@('mint:lease-key') + $ssl)
    }

    # 6. Report the tables and write a self-contained export for MySQL Workbench.
    $tables = Invoke-MySql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$Database';"
    Write-Host "Database '$Database' now has $tables tables."
    if (Test-Path -LiteralPath $mysqldump) {
        $export = Join-Path $project 'Resturant_DB_MySQL.sql'
        & $mysqldump "--host=$DbHost" "--port=$Port" "--user=$User" '--default-character-set=utf8mb4' '--routines' '--single-transaction' '--no-tablespaces' "--result-file=$export" $Database
        if ($LASTEXITCODE -eq 0) { Write-Host "SQL export written to $export" }
    }
    Write-Host ''
    Write-Host "Done. In MySQL Workbench, refresh Schemas and open '$Database' -> Tables."
    Write-Host 'Start the app with:  powershell -ExecutionPolicy Bypass -File .\start-mintpos.ps1 -Open'
} finally {
    $env:MYSQL_PWD = $previousPwd
    $plain = $null
}

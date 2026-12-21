param(
    [Parameter(Mandatory=$true)][ValidateSet('init','serve','verify','seed')][string]$Accion,
    [ValidateRange(1024,65535)][int]$Puerto = 8000,
    [switch]$SimuladorQr,
    [switch]$PilotoBancoReal,
    [switch]$PilotoImpresion
)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ($SimuladorQr -and ($PilotoBancoReal -or $PilotoImpresion)) { throw 'No se puede combinar -SimuladorQr con -PilotoBancoReal o -PilotoImpresion.' }
if ($SimuladorQr -and ($Accion -notin @('init','serve') -or $Puerto -ne 8087)) { throw 'El simulador QR solo admite init o serve en 8087.' }
if ($PilotoBancoReal -and ($Accion -ne 'serve' -or $Puerto -ne 8087)) { throw 'El piloto bancario real solo admite serve en 8087.' }
$folder = if ($SimuladorQr) { Join-Path $base 'runtime\sqlite-qr-simulado' } else { Join-Path $base 'runtime\sqlite-temporal' }
$db = Join-Path $folder 'catalogo.sqlite'
$keyFile = Join-Path $folder 'app.key'
$passwordFile = Join-Path $folder 'clave-demo.txt'
$ready = Join-Path $folder 'preparado.txt'
if (Test-Path -LiteralPath (Join-Path $base 'bootstrap\cache\config.php')) {
    throw 'Hay configuración Laravel en caché. Revísala antes de usar el entorno temporal.'
}
if (Test-Path -LiteralPath (Join-Path $base 'public\hot')) {
    throw 'Existe public/hot de otro servidor Vite; revísalo antes de iniciar el entorno integrado.'
}
if ($Accion -eq 'init') {
    if (Test-Path -LiteralPath $folder) { throw 'El directorio temporal ya existe; no se sobrescribirá.' }
    New-Item -ItemType Directory -Path $folder | Out-Null
    $stream = [System.IO.File]::Open($db, [System.IO.FileMode]::CreateNew)
    $stream.Dispose()
    $random = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($random); $key = 'base64:' + [Convert]::ToBase64String($random)
        $rng.GetBytes($random); $password = [Convert]::ToBase64String($random)
    } finally { $rng.Dispose() }
    [System.IO.File]::WriteAllText($keyFile, $key)
    [System.IO.File]::WriteAllText($passwordFile, $password)
} else {
    $items=@($ready,$db,$keyFile,$passwordFile)
    if (-not $SimuladorQr) { $items+=@((Join-Path $folder 'fuente_ficticia.xlsx'),(Join-Path $folder 'fuente_ficticia.sqlite')) }
    foreach ($item in $items) {
        if (-not (Test-Path -LiteralPath $item -PathType Leaf)) { throw 'Falta un archivo del entorno temporal; revise la preparación.' }
    }
    $key = [System.IO.File]::ReadAllText($keyFile)
}

$env:CABANA_QR_BROWSER_DEMO = if ($SimuladorQr -and $Accion -eq 'serve') { '1' } else { '0' }
$env:CABANA_QR_SIMULATION_DB = if ($SimuladorQr) { '1' } else { '0' }
$env:CABANA_REAL_QR_PILOT_AUTHORIZED = if ($PilotoBancoReal -and $Accion -eq 'serve') { 'true' } else { 'false' }
$env:CABANA_PRINT_PILOT = if (($PilotoBancoReal -or $PilotoImpresion) -and -not $SimuladorQr) { '1' } else { '0' }
$env:BANECO_ENABLED = if ($SimuladorQr) { 'true' } else { 'false' }
$env:QR_POS_ENABLED = if ($SimuladorQr) { 'true' } else { 'false' }
$env:APP_ENV = if ($SimuladorQr -and $Accion -eq 'serve') { 'testing' } else { 'local' }
$env:APP_DEBUG = if ($PilotoBancoReal) { 'false' } else { 'true' }
$env:APP_KEY = $key
$env:APP_URL = "http://127.0.0.1:$Puerto"
$env:DB_CONNECTION = 'sqlite'
$env:DB_DATABASE = $db
$env:DB_URL = ''
$env:SESSION_DRIVER = 'database'
$env:SESSION_CONNECTION = 'sqlite'
$env:SESSION_COOKIE = if ($SimuladorQr) { 'cabana_qr_simulador_aislado' } else { 'cabana_integracion_qr_pos' }
$env:SESSION_TABLE = 'sessions'
$env:SESSION_DOMAIN = ''
$env:SESSION_SECURE_COOKIE = 'false'
$env:CACHE_STORE = 'database'
$env:DB_CACHE_CONNECTION = 'sqlite'
$env:DB_CACHE_LOCK_CONNECTION = 'sqlite'
$env:DB_CACHE_TABLE = 'cache'
$env:DB_CACHE_LOCK_TABLE = 'cache_locks'
$env:QUEUE_CONNECTION = 'sync'
$env:MUNDO_JUGUETE_SQLITE_TEMPORAL = '1'
$env:MUNDO_JUGUETE_IMPORT_SOURCE = Join-Path $folder 'fuente_ficticia.xlsx'
$env:MUNDO_JUGUETE_IMPORT_STAGING = Join-Path $folder 'fuente_ficticia.sqlite'
if (-not $env:MUNDO_JUGUETE_IMPORT_PYTHON) { $env:MUNDO_JUGUETE_IMPORT_PYTHON = 'python' }
$phpOptions = @('-d','disable_functions=is_readable','-d',('auto_prepend_file=' + (Join-Path $base 'tests\support\readability-workaround.php')))
Push-Location $base
try {
    if ($Accion -eq 'init') {
        if (-not $SimuladorQr) {
            & $env:MUNDO_JUGUETE_IMPORT_PYTHON (Join-Path $base 'tools\crear_fuente_demo_sqlite.py')
            if ($LASTEXITCODE -ne 0) { throw 'Falló la creación de la fuente ficticia.' }
        }
        & php @phpOptions artisan migrate --force
        if ($LASTEXITCODE -ne 0) { throw 'Fallaron las migraciones de SQLite temporal.' }
        $env:MUNDO_JUGUETE_DEMO_PASSWORD = $password
        $taskSeeder = if ($SimuladorQr) { 'SqliteQrSimulationSeeder' } else { 'SqliteTemporalSeeder' }
        & php @phpOptions artisan db:seed --class=$taskSeeder --force
        if ($LASTEXITCODE -ne 0) { throw 'Falló la carga de datos ficticios.' }
        [System.IO.File]::WriteAllText($ready, 'Entorno SQLite temporal inicializado.')
        Write-Output 'Entorno ficticio preparado. Consulte la clave local según IMPORTACION.md.'
    } elseif ($Accion -eq 'seed') {
        $env:MUNDO_JUGUETE_DEMO_PASSWORD = [System.IO.File]::ReadAllText($passwordFile)
        $taskSeeder = if ($SimuladorQr) { 'SqliteQrSimulationSeeder' } else { 'SqliteTemporalSeeder' }
        & php @phpOptions artisan db:seed --class=$taskSeeder --force
        if ($LASTEXITCODE -ne 0) { throw 'Falló la actualización de los datos ficticios.' }
    } elseif ($Accion -eq 'verify') {
        & php @phpOptions tools\verificar_integracion_sqlite.php
        if ($LASTEXITCODE -ne 0) { throw 'Falló la verificación integrada de SQLite temporal.' }
    } else {
        $modeLabel = if ($PilotoBancoReal) { ' [PILOTO QR BANCO REAL + IMPRESORA STAR BSC10]' } elseif ($PilotoImpresion) { ' [IMPRESORA STAR BSC10]' } else { '' }
        Write-Output "Backend temporal: http://127.0.0.1:$Puerto (solo este equipo)$modeLabel."
        & php @phpOptions -S "127.0.0.1:$Puerto" -t public
        if ($LASTEXITCODE -ne 0) { throw 'El servidor temporal terminó con error.' }
    }
} finally { Pop-Location }

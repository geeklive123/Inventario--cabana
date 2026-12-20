param([ValidateRange(1024,65535)][int]$Puerto = 8085)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Puerto)
try { $listener.Start() } catch { throw "El puerto local $Puerto está ocupado o no disponible; no se modificó ningún proceso." } finally { $listener.Stop() }
Push-Location $base
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación; no se inició el servidor.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'sqlite_temporal.ps1') -Accion serve -Puerto $Puerto
    if ($LASTEXITCODE -ne 0) { throw 'El servidor temporal terminó con error.' }
} finally { Pop-Location }

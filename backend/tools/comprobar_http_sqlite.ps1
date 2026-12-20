$ErrorActionPreference = 'Stop'
try {
    $result = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/sqlite-temporal-health' -Method Get -TimeoutSec 5
    if ($result.service -ne 'mundo-juguete' -or $result.environment -ne 'sqlite-temporal' -or $result.database -ne 'sqlite' -or $result.ok -ne $true) {
        throw 'La respuesta no corresponde al backend SQLite temporal.'
    }
    Write-Output 'HTTP correcto: backend temporal de Mundo Juguete conectado a SQLite.'
} catch {
    Write-Error 'No se pudo verificar el backend SQLite temporal. Comprueba que esté iniciado en 127.0.0.1:8000.'
    exit 1
}

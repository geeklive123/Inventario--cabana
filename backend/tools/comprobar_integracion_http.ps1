param([ValidateRange(1024,65535)][int]$Puerto = 8000)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$origin = "http://127.0.0.1:$Puerto"
$stage = 'preparar credenciales demo'
try {
    $passwordPath = Join-Path $base 'runtime\sqlite-temporal\clave-demo.txt'
    $password = [System.IO.File]::ReadAllText($passwordPath)
    $stage = 'consultar página inicial'
    $page = Invoke-WebRequest -UseBasicParsing -Uri "$origin/" -SessionVariable web -TimeoutSec 8
    $stage = 'validar vista React'
    if ($page.StatusCode -ne 200 -or $page.Content -notmatch '<div id="root"></div>') { throw 'Vista React ausente.' }
    $stage = 'localizar recursos compilados'
    $js = [regex]::Match($page.Content, '/build/assets/[^"\s]+\.js')
    $css = [regex]::Match($page.Content, '/build/assets/[^"\s]+\.css')
    if (-not $js.Success -or -not $css.Success) { throw 'Recursos compilados ausentes.' }
    $stage = 'descargar JavaScript'
    $jsResponse = Invoke-WebRequest -UseBasicParsing -Uri ($origin + $js.Value) -WebSession $web -TimeoutSec 8
    $stage = 'descargar CSS'
    $cssResponse = Invoke-WebRequest -UseBasicParsing -Uri ($origin + $css.Value) -WebSession $web -TimeoutSec 8
    $stage = 'validar JavaScript y CSS'
    $jsText = if ($jsResponse.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($jsResponse.Content) } else { [string]$jsResponse.Content }
    $cssText = if ($cssResponse.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($cssResponse.Content) } else { [string]$cssResponse.Content }
    if ($jsText.Length -lt 10000) { $stage = "validar JavaScript (longitud $($jsText.Length), tipo $($jsResponse.Headers['Content-Type']), ruta final $($jsResponse.BaseResponse.ResponseUri.AbsolutePath))"; throw 'Recurso incompleto.' }
    if ($jsText -match '^\s*<!doctype html') { $stage = 'validar contenido de JavaScript'; throw 'Respuesta HTML inesperada.' }
    if ($cssText -notmatch '--mj-') { $stage = 'validar contenido de CSS'; throw 'Hoja de estilo inesperada.' }
    $stage = 'verificar SQLite temporal'
    $health = Invoke-RestMethod -Uri "$origin/api/sqlite-temporal-health" -WebSession $web -TimeoutSec 8
    if ($health.service -ne 'mundo-juguete' -or $health.environment -ne 'sqlite-temporal' -or $health.ok -ne $true) { throw 'Destino incorrecto.' }
    $stage = 'obtener token CSRF'
    $csrf = Invoke-RestMethod -Uri "$origin/api/csrf" -WebSession $web -TimeoutSec 8
    $body = @{ email = 'admin.demo@example.test'; password = $password } | ConvertTo-Json -Compress
    $stage = 'iniciar sesión demo'
    $login = Invoke-RestMethod -Method Post -Uri "$origin/api/login" -WebSession $web -Headers @{ 'X-CSRF-TOKEN'=$csrf.csrf_token; Accept='application/json' } -ContentType 'application/json' -Body $body -TimeoutSec 8
    if ($login.user.role -ne 'admin') { throw 'Acceso demo incorrecto.' }
    $stage = 'consultar sesión y sucursal'
    $me = Invoke-RestMethod -Uri "$origin/api/me" -WebSession $web -Headers @{ Accept='application/json' } -TimeoutSec 8
    $branches = @(Invoke-RestMethod -Uri "$origin/api/branches" -WebSession $web -Headers @{ Accept='application/json' } -TimeoutSec 8)
    if ($me.role -ne 'admin' -or $branches.Count -ne 1) { throw 'Sesión o asignación demo inesperada.' }
    $stage = 'consultar SKU ficticio'
    $product = Invoke-RestMethod -Uri "$origin/api/products?branch_id=$($branches[0].id)&sku=DEMO-001" -WebSession $web -Headers @{ Accept='application/json' } -TimeoutSec 8
    if ($product.sku -ne 'DEMO-001') { throw 'No se encontró el SKU demo.' }
    Write-Output 'Correcto: HTML, JavaScript, CSS, SQLite temporal, sesión demo, sucursal y SKU ficticio.'
} catch {
    $status = if ($_.Exception.Response -and $_.Exception.Response.StatusCode) { [int]$_.Exception.Response.StatusCode } else { 'sin respuesta HTTP' }
    Write-Error "No se pudo verificar la integración en la etapa: $stage (estado $status). Comprueba el servidor SQLite temporal y la compilación."
    exit 1
}

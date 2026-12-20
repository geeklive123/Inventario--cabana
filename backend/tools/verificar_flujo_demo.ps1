param(
    [ValidateRange(1, 4)]
    [int]$Cajera = 1
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:8000'
$headers = @{ Accept = 'application/json' }
$stage = 'verificar la configuración local de MySQL'
$sessionId = $null
$closed = $false
$plain = $null
$loginBytes = $null
$bstr = [IntPtr]::Zero

try {
    & php (Join-Path $PSScriptRoot 'diagnostico_bd.php')
    if ($LASTEXITCODE -ne 0) { throw 'No se verificó la base local; no se enviaron solicitudes de venta.' }
    $stage = 'obtener CSRF'
    $csrf = Invoke-RestMethod -Uri "$base/api/csrf" -SessionVariable webSession -Headers $headers
    $headers['X-CSRF-TOKEN'] = $csrf.csrf_token
    $stage = 'iniciar sesión'
    $secure = Read-Host "Contraseña local de cajera$Cajera.demo@example.test" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $loginBody = @{ email = "cajera$Cajera.demo@example.test"; password = $plain } | ConvertTo-Json -Compress
    $loginBytes = [Text.Encoding]::UTF8.GetBytes($loginBody)
    $null = Invoke-RestMethod -Method Post -Uri "$base/api/login" -WebSession $webSession -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $loginBytes
    [Array]::Clear($loginBytes, 0, $loginBytes.Length)
    $loginBytes = $null
    $plain = $null
    $loginBody = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    $bstr = [IntPtr]::Zero
    # La autenticación regenera la sesión y el token CSRF.
    $csrf = Invoke-RestMethod -Uri "$base/api/csrf" -WebSession $webSession -Headers @{ Accept = 'application/json' }
    $headers['X-CSRF-TOKEN'] = $csrf.csrf_token
    $stage = 'consultar sucursal y cajas'
    $branches = @(Invoke-RestMethod -Uri "$base/api/branches" -WebSession $webSession -Headers $headers)
    $branch = @($branches | Where-Object { $_.name -ceq 'DEMO - Sucursal de prueba' })
    if ($branch.Count -ne 1) { throw 'No se encontró una única sucursal demo.' }
    $branchId = [int]$branch[0].id
    $registers = @(Invoke-RestMethod -Uri "$base/api/registers?branch_id=$branchId" -WebSession $webSession -Headers $headers)
    $mine = @($registers | Where-Object { $null -ne $_.my_session_id })
    if ($mine.Count -ne 0) { throw "La cajera ya tiene abierta $($mine[0].name), sesión $($mine[0].my_session_id); no se reutilizará ni cerrará." }
    $available = @($registers | Where-Object { $_.name -clike 'DEMO - Caja *' -and -not $_.is_open })
    if ($available.Count -eq 0) { throw 'No hay una caja demo disponible.' }
    $stage = 'buscar producto ilimitado y comprobar precios'
    $product = Invoke-RestMethod -Uri "$base/api/products?branch_id=$branchId&sku=DEMO-002" -WebSession $webSession -Headers $headers
    if ($product.sku -cne 'DEMO-002' -or $product.stock_mode -cne 'unlimited' -or $null -ne $product.stock_units -or $product.stock_label -cne 'Ilimitado') { throw 'El producto demo no tiene la modalidad esperada.' }
    foreach ($quantity in 1, 2, 3) {
        $item = @{ sku='DEMO-002'; presentation='unit'; quantity=$quantity }
        $quoteBody = @{ branch_id=$branchId; items=@($item) } | ConvertTo-Json -Depth 5 -Compress
        $quote = Invoke-RestMethod -Method Post -Uri "$base/api/quotes" -WebSession $webSession -Headers $headers -ContentType 'application/json' -Body $quoteBody
        $price = if ($quantity -lt 3) { [long]$product.retail_cents } else { [long]$product.wholesale_cents }
        if ([long]$quote.total_cents -ne ($quantity * $price)) { throw 'El total de cotización no coincide con la regla de precio.' }
    }
    $stage = 'abrir caja'
    $headers['Idempotency-Key'] = [guid]::NewGuid().ToString()
    $openBody = @{ register_id=[int]$available[0].id; opening_cents=0 } | ConvertTo-Json -Compress
    $opened = Invoke-RestMethod -Method Post -Uri "$base/api/register-sessions" -WebSession $webSession -Headers $headers -ContentType 'application/json' -Body $openBody
    $sessionId = [int]$opened.session_id
    Write-Host "Caja de prueba abierta, sesión $sessionId."
    $stage = 'registrar venta en efectivo'
    $headers['Idempotency-Key'] = [guid]::NewGuid().ToString()
    $expected = 3 * [long]$product.wholesale_cents
    $saleBody = @{ session_id=$sessionId; payment_method='cash'; received_cents=$expected; items=@(@{ sku='DEMO-002'; presentation='unit'; quantity=3 }) } | ConvertTo-Json -Depth 5 -Compress
    $sale = Invoke-RestMethod -Method Post -Uri "$base/api/sales" -WebSession $webSession -Headers $headers -ContentType 'application/json' -Body $saleBody
    $saleId = [int]$sale.sale_id
    $stage = 'cerrar caja'
    $headers['Idempotency-Key'] = [guid]::NewGuid().ToString()
    $closeBody = @{ counted_cents=$expected } | ConvertTo-Json -Compress
    $result = Invoke-RestMethod -Method Post -Uri "$base/api/register-sessions/$sessionId/close" -WebSession $webSession -Headers $headers -ContentType 'application/json' -Body $closeBody
    $closed = $true
    if ([long]$result.cash_sales_cents -ne $expected -or [long]$result.expected_cash_cents -ne $expected) { throw 'El cierre no coincide con la venta esperada; revisar la sesión.' }
    Write-Host "CORRECTO: acceso, caja, SKU ilimitado, precios público/mayorista, venta $saleId y cierre; total $expected centavos."
} catch {
    Write-Host "Falló la etapa: $stage. $($_.Exception.Message)" -ForegroundColor Red
    if ($null -ne $sessionId -and -not $closed) { Write-Warning "La sesión $sessionId podría seguir abierta; revisar su estado antes de repetir." }
    if ($stage -eq 'abrir caja' -and $null -eq $sessionId) { Write-Warning 'Si la respuesta se perdió, consultar mis cajas antes de repetir: la apertura pudo haberse registrado.' }
    exit 1
} finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ($null -ne $loginBytes) { [Array]::Clear($loginBytes, 0, $loginBytes.Length) }
    $plain = $null
    $loginBody = $null
}

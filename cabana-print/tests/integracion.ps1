param()
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace=(Resolve-Path (Join-Path $root '..')).Path
$testDir=Join-Path $root ('build\prueba-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testDir | Out-Null
$db=Join-Path $testDir 'aislada.sqlite'
[IO.File]::WriteAllBytes($db,[byte[]]@())
$env:APP_ENV='local'; $env:APP_DEBUG='false'; $env:APP_KEY='base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
$env:DB_CONNECTION='sqlite'; $env:DB_URL=''; $env:DB_DATABASE=$db
$env:CACHE_STORE='array'; $env:SESSION_DRIVER='array'; $env:BANECO_ENABLED='false'; $env:QR_POS_ENABLED='false'; $env:CABANA_PRINT_ONLINE_ENABLED='false'
$php=Join-Path $env:USERPROFILE '.config\herd\bin\php84\php.exe'
if (!(Test-Path -LiteralPath $php)) { throw 'No se encontró PHP CLI; ajuste el script para su instalación.' }
Push-Location (Join-Path $workspace 'backend')
try {
 & $php -d disable_functions=is_readable -d auto_prepend_file=tests/support/readability-workaround.php artisan migrate --force --no-interaction | Out-Null
 if ($LASTEXITCODE -ne 0) { throw 'Falló la migración SQLite aislada.' }
 & $php (Join-Path $root 'tests\fixture.php')
 if ($LASTEXITCODE -ne 0) { throw 'Falló la carga de datos ficticios.' }
 $listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0); $listener.Start(); $port=([System.Net.IPEndPoint]$listener.LocalEndpoint).Port; $listener.Stop()
 $args=@('-d','disable_functions=is_readable','-d',('auto_prepend_file='+(Join-Path $workspace 'backend\tests\support\readability-workaround.php')),'-S',("127.0.0.1:$port"),'-t','public')
 $server=Start-Process -FilePath $php -ArgumentList $args -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -PassThru
 try {
  $ready=$false
  for($i=0;$i -lt 40;$i++) { try { $c=New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1',$port); $c.Dispose(); $ready=$true; break } catch { Start-Sleep -Milliseconds 250 } }
  if (!$ready) { throw 'No arrancó el servidor de pruebas.' }
  $exe=Join-Path $root 'build\CabanaPrint.exe'; [Reflection.Assembly]::LoadFrom($exe) | Out-Null
  [CabanaPrint.Store]::Root=$testDir
  $settings=New-Object CabanaPrint.Settings; $settings.Url="http://127.0.0.1:$port"; $settings.Token='a'*64; $settings.Printer='SIMULADA'; $settings.Width=80
  [CabanaPrint.Store].GetMethod('Save').MakeGenericMethod([CabanaPrint.Settings]).Invoke($null,@('settings.dat',$settings.PSObject.BaseObject)) | Out-Null
  for($i=0;$i -lt 2;$i++) { $p=Start-Process -FilePath $exe -ArgumentList @('--test-cycle',('"'+$testDir+'"')) -WindowStyle Hidden -Wait -PassThru; if($p.ExitCode -ne 0) { throw "Ciclo simulado falló: $($p.ExitCode)." } }
  if (!(Test-Path -LiteralPath (Join-Path $testDir 'salida-simulada.bin'))) { throw 'No se generó salida simulada.' }
  $status=& $php (Join-Path $root 'tests\estado.php') status
  if($status -ne 'spooled') { throw 'El estado de la cola no es spooled.' }
  $bytes=[IO.File]::ReadAllBytes((Join-Path $testDir 'salida-simulada.bin'))
  if ($bytes[-4] -ne 0x1d -or $bytes[-3] -ne 0x56 -or $bytes[-2] -ne 0x42) { throw 'Corte ESC/POS incorrecto.' }
  Move-Item -LiteralPath (Join-Path $testDir 'salida-simulada.bin') -Destination (Join-Path $testDir 'primera-salida.bin')
  & $php (Join-Path $root 'tests\estado.php') add | Out-Null
  if($LASTEXITCODE -ne 0) { throw 'Falló la segunda venta ficticia.' }
  $headers=@{ Authorization=('Bearer '+('a'*64)) }
  $claim='b'*64
  $claimBody=@{claim=$claim} | ConvertTo-Json -Compress
  $claimed=Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/print-agent/claim" -Headers $headers -ContentType 'application/json' -Body $claimBody
  $j=New-Object CabanaPrint.Journal; $j.State='claiming'; $j.Claim=$claim
  [CabanaPrint.Store].GetMethod('Save').MakeGenericMethod([CabanaPrint.Journal]).Invoke($null,@('journal.dat',$j.PSObject.BaseObject)) | Out-Null
  for($i=0;$i -lt 2;$i++) { $p=Start-Process -FilePath $exe -ArgumentList @('--test-cycle',('"'+$testDir+'"')) -WindowStyle Hidden -Wait -PassThru; if($p.ExitCode -ne 0) { throw 'Falló recuperación del reclamo.' } }
  if (!(Test-Path -LiteralPath (Join-Path $testDir 'salida-simulada.bin'))) { throw 'No se recuperó el reclamo.' }
  Move-Item -LiteralPath (Join-Path $testDir 'salida-simulada.bin') -Destination (Join-Path $testDir 'segunda-salida.bin')
  & $php (Join-Path $root 'tests\estado.php') add | Out-Null
  $claim='c'*64; $claimBody=@{claim=$claim} | ConvertTo-Json -Compress
  $claimed=Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/print-agent/claim" -Headers $headers -ContentType 'application/json' -Body $claimBody
  $transition=@{claim=$claim;state='dispatching'} | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/print-agent/jobs/$($claimed.id)/transition" -Headers $headers -ContentType 'application/json' -Body $transition | Out-Null
  $j=New-Object CabanaPrint.Journal; $j.State='sending'; $j.Claim=$claim; $j.Job=[int]$claimed.id
  [CabanaPrint.Store].GetMethod('Save').MakeGenericMethod([CabanaPrint.Journal]).Invoke($null,@('journal.dat',$j.PSObject.BaseObject)) | Out-Null
  $p=Start-Process -FilePath $exe -ArgumentList @('--test-cycle',('"'+$testDir+'"')) -WindowStyle Hidden -Wait -PassThru
  if($p.ExitCode -ne 0) { throw 'Falló recuperación del envío incierto.' }
  $status=& $php (Join-Path $root 'tests\estado.php') status
  if($status -ne 'uncertain' -or (Test-Path -LiteralPath (Join-Path $testDir 'salida-simulada.bin'))) { throw 'El envío incierto se reprocesó indebidamente.' }
  Write-Output 'Laravel + agente: salida simulada, reclamo recuperado y reinicio incierto sin reimpresión verificados.'

 } finally { if ($server -and !$server.HasExited) { Stop-Process -Id $server.Id } }
} finally { Pop-Location }

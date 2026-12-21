param()
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$out=Join-Path $root 'build'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw 'No se encontró el compilador de .NET Framework 4.' }
$exe=Join-Path $out 'CabanaPrint.exe'
$installer=Join-Path $out 'Instalador-Cabana-Print.exe'
& $csc /nologo /target:winexe "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll (Join-Path $root 'CabanaPrint.cs')
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación del agente.' }
& $csc /nologo /target:winexe "/out:$installer" /reference:System.Windows.Forms.dll "/resource:$exe,CabanaPrint.exe" (Join-Path $root 'Instalador.cs')
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación del instalador.' }
foreach($file in @($exe,$installer)) { $p=Start-Process -FilePath $file -ArgumentList '--self-test' -Wait -PassThru -WindowStyle Hidden; if($p.ExitCode -ne 0) { throw 'Falló una autoprueba del ejecutable.' } }
Write-Output 'Agente e instalador compilados; autopruebas aprobadas.'

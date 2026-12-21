param([Parameter(Mandatory=$true)][string]$DocumentPath)
$ErrorActionPreference='Stop'
$base = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if ($base -ne 'C:\Dev\Mundo-Juguete-integracion\backend') { throw 'Worktree no autorizado.' }
$root = (Resolve-Path -LiteralPath (Join-Path $base 'storage\app')).Path + [IO.Path]::DirectorySeparatorChar
$doc = (Resolve-Path -LiteralPath $DocumentPath).Path
if (-not $doc.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { throw 'Documento fuera del directorio temporal.' }
$config=Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Printers\Star BSC10'
if ($config.Port -ne 'USB007') { throw 'Cola Star no asociada a USB007.' }
$source = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class CabanaPilotRaw {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class DocInfo { public string pDocName="Cabana - venta de prueba"; public string pOutputFile=null; public string pDataType="RAW"; }
 [DllImport("winspool.drv", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
 [DllImport("winspool.drv", SetLastError=true)] static extern bool ClosePrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true, CharSet=CharSet.Unicode)] static extern int StartDocPrinter(IntPtr handle, int level, DocInfo info);
 [DllImport("winspool.drv", SetLastError=true)] static extern bool EndDocPrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] static extern bool StartPagePrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] static extern bool EndPagePrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
 public static void Send(byte[] bytes) {
  IntPtr h; if (!OpenPrinter("Star BSC10",out h,IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
  try { if (StartDocPrinter(h,1,new DocInfo())==0) throw new Win32Exception(Marshal.GetLastWin32Error());
   try { if (!StartPagePrinter(h)) throw new Win32Exception(Marshal.GetLastWin32Error());
    try { int n; if (!WritePrinter(h,bytes,bytes.Length,out n) || n != bytes.Length) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    finally { EndPagePrinter(h); }
   } finally { EndDocPrinter(h); }
  } finally { ClosePrinter(h); }
 }
}
'@
Add-Type -TypeDefinition $source -Language CSharp
[CabanaPilotRaw]::Send([IO.File]::ReadAllBytes($doc))

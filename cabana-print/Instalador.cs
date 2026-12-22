using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;
class CabanaInstaller {
 static string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","CabanaPrint");
 static void Extract(string executable) {
   string tmp=executable+".new";
   using(Stream source=Assembly.GetExecutingAssembly().GetManifestResourceStream("CabanaPrint.exe")) using(var output=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) { source.CopyTo(output); output.Flush(true); }
   if(File.Exists(executable)) File.Replace(tmp,executable,null); else File.Move(tmp,executable);
 }
 static void Main(string[] args) {
  Application.EnableVisualStyles();
  if(args.Length>0 && args[0]=="--self-test") { using(Stream s=Assembly.GetExecutingAssembly().GetManifestResourceStream("CabanaPrint.exe")) { Environment.Exit(s!=null && s.Length>1024?0:1); } }
  if(args.Length>0 && args[0]=="--test-install") {
   try { string dir=Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location),"verificacion-"+Guid.NewGuid().ToString("N")); Directory.CreateDirectory(dir);
    string exe=Path.Combine(dir,"CabanaPrint.exe"), config=Path.Combine(dir,"configuracion-prueba.txt"); File.WriteAllText(config,"conservar");
    Extract(exe); long n=new FileInfo(exe).Length; Extract(exe);
    if(n<1024 || new FileInfo(exe).Length!=n || File.ReadAllText(config)!="conservar") Environment.Exit(1);
    File.Delete(exe); if(!File.Exists(config)) Environment.Exit(1); Environment.Exit(0);
   } catch { Environment.Exit(1); }
  }
  bool uninstall=args.Length>0 && args[0]=="--uninstall";
  if(MessageBox.Show(uninstall?"¿Desinstalar Cabana Print? La configuración y el historial local se conservarán.":"¿Instalar o actualizar Cabana Print para este usuario de Windows?","Cabana Print",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes) return;
  try {
   using(var run=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run",true)) {
    if(uninstall) run.DeleteValue("CabanaPrint",false);
   }
   string executable=Path.Combine(Dir,"CabanaPrint.exe"); string remove=Path.Combine(Dir,"Desinstalar.exe");
   if(uninstall) {
    if(File.Exists(executable)) File.Delete(executable);
    Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\CabanaPrint",false);
    MessageBox.Show("Programa desinstalado. La configuración protegida se conserva en AppData\\Local\\CabanaPrint.","Cabana Print"); return;
   }
   Directory.CreateDirectory(Dir); Extract(executable);
   File.Copy(Assembly.GetExecutingAssembly().Location,remove,true);
   using(var key=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\CabanaPrint")) { key.SetValue("DisplayName","Cabana Print"); key.SetValue("DisplayVersion","0.1 piloto"); key.SetValue("Publisher","Importadora Cabana"); key.SetValue("UninstallString","\""+remove+"\" --uninstall"); key.SetValue("NoModify",1,RegistryValueKind.DWord); key.SetValue("NoRepair",1,RegistryValueKind.DWord); }
   MessageBox.Show("Instalado. Abra CabanaPrint.exe desde: "+Dir+"\nConfigure la caja antes de activar impresión online.","Cabana Print");
  } catch { MessageBox.Show("No se pudo completar. Cierre Cabana Print y vuelva a intentarlo. No se ha borrado la configuración.","Cabana Print",MessageBoxButtons.OK,MessageBoxIcon.Error); }
 }
}

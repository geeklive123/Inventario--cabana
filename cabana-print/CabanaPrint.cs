using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace CabanaPrint {
 public class Settings { public string Url=""; public string Token=""; public string Printer=""; public int Width=80; }
 public class Journal { public string State=""; public string Claim=""; public int Job=0; }
 public static class Store {
  static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
  public static string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CabanaPrint");
  static string PathFor(string name) { return Path.Combine(Root,name); }
  public static void Save<T>(string name,T value) {
   Directory.CreateDirectory(Root); byte[] clear=Encoding.UTF8.GetBytes(Json.Serialize(value));
   byte[] data=ProtectedData.Protect(clear,null,DataProtectionScope.CurrentUser);
   string dest=PathFor(name), temp=dest+".tmp";
   using (FileStream f=new FileStream(temp,FileMode.Create,FileAccess.Write,FileShare.None)) { f.Write(data,0,data.Length); f.Flush(true); }
   if (File.Exists(dest)) File.Replace(temp,dest,null); else File.Move(temp,dest);
  }
  public static T Load<T>(string name) where T:new() {
   string path=PathFor(name); if (!File.Exists(path)) return new T();
   byte[] data=ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser);
   return Json.Deserialize<T>(Encoding.UTF8.GetString(data));
  }
 }
 public static class RawPrinter {
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] class Doc { public string Name="Cabana Print"; public string Output=null; public string Type="RAW"; }
  [DllImport("winspool.drv",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool OpenPrinter(string name,out IntPtr h,IntPtr d);
  [DllImport("winspool.drv",SetLastError=true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv",SetLastError=true,CharSet=CharSet.Unicode)] static extern int StartDocPrinter(IntPtr h,int level,Doc d);
  [DllImport("winspool.drv",SetLastError=true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv",SetLastError=true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv",SetLastError=true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv",SetLastError=true)] static extern bool WritePrinter(IntPtr h,byte[] bytes,int count,out int written);
  public static void Send(string printer,byte[] bytes) {
   IntPtr h; if (!OpenPrinter(printer,out h,IntPtr.Zero)) throw new Exception("No se pudo abrir la impresora.");
   bool doc=false,page=false;
   try {
    if(StartDocPrinter(h,1,new Doc())==0) throw new Exception("No se pudo iniciar el documento."); doc=true;
    if(!StartPagePrinter(h)) throw new Exception("No se pudo iniciar la página."); page=true;
    int n; if(!WritePrinter(h,bytes,bytes.Length,out n) || n!=bytes.Length) throw new Exception("Resultado del envío desconocido.");
    if(!EndPagePrinter(h)) throw new Exception("Resultado del cierre de página desconocido."); page=false;
    if(!EndDocPrinter(h)) throw new Exception("Resultado del documento desconocido."); doc=false;
   } finally { if(page) EndPagePrinter(h); if(doc) EndDocPrinter(h); ClosePrinter(h); }
  }
 }
 public static class Ticket {
  static string Clean(object x) { string s=Convert.ToString(x); StringBuilder b=new StringBuilder(); foreach(char c in s) b.Append(Char.IsControl(c)?' ':c); return b.ToString(); }
  static long Num(object n) { return n==null?0:Convert.ToInt64(n); }
  static string Money(object n) { long v=Num(n); return "Bs "+(v/100)+","+(v%100).ToString("00"); }
  static string CommercialTime(object value) {
   DateTime d; if(!DateTime.TryParse(Clean(value),out d)) return Clean(value);
   try { d=DateTime.SpecifyKind(d,DateTimeKind.Utc); return TimeZoneInfo.ConvertTimeFromUtc(d,TimeZoneInfo.FindSystemTimeZoneById("SA Western Standard Time")).ToString("yyyy-MM-dd HH:mm"); }
   catch { return Clean(value)+" UTC"; }
  }
  static string Wrap(string x,int width) { StringBuilder b=new StringBuilder(); while(x.Length>width) { b.AppendLine(x.Substring(0,width)); x=x.Substring(width); } return b.AppendLine(x).ToString(); }
  public static byte[] Render(Dictionary<string,object> data,int width) {
   int cols=width==58?32:48; var sale=(Dictionary<string,object>)data["sale"]; var lines=(System.Collections.IEnumerable)data["lines"];
   StringBuilder b=new StringBuilder(); b.AppendLine("IMPORTADORA CABANA"); b.AppendLine("DOCUMENTO NO FISCAL"); if(data.ContainsKey("kind") && Clean(data["kind"]).StartsWith("reprint:")) b.AppendLine("REIMPRESIÓN"); b.AppendLine("Venta: "+Clean(sale["id"]));
   b.AppendLine("Fecha: "+CommercialTime(sale["created_at"])); b.AppendLine("Cajera: "+Clean(sale["cashier"])); b.AppendLine("Caja: "+Clean(sale["register_name"])); b.AppendLine("Pago: "+Clean(sale["payment_method"])); b.AppendLine(new string('-',cols));
   foreach(object item in lines) { var l=(Dictionary<string,object>)item; b.Append(Wrap(Clean(l["name"]),cols));
    object unit=(l.ContainsKey("base_unit_price_cents") && l["base_unit_price_cents"]!=null)?l["base_unit_price_cents"]:l["unit_price_cents"];
    b.Append(Wrap(Clean(l["units"])+" x "+Money(unit)+" = "+Money(l["subtotal_cents"]),cols));
    if(l.ContainsKey("discount_cents") && Num(l["discount_cents"])>0) b.Append(Wrap("Descuento producto: -"+Money(l["discount_cents"]),cols));
   }
   b.AppendLine(new string('-',cols)); if (sale.ContainsKey("discount_cents") && Num(sale["discount_cents"])>0) b.AppendLine("Descuento: -"+Money(sale["discount_cents"]));
   b.AppendLine("TOTAL: "+Money(sale["total_cents"]));
   if (sale.ContainsKey("credit_cents") && Num(sale["credit_cents"])>0) b.AppendLine("Pagado con devolucion: -"+Money(sale["credit_cents"]));
   if (Clean(sale["payment_method"])=="cash") { b.AppendLine("Efectivo: "+Money(sale["received_cents"])); b.AppendLine("Cambio: "+Money(sale["change_cents"])); }
   if (Clean(sale["payment_method"])=="mixed") { b.AppendLine("Efectivo: "+Money(sale["cash_amount_cents"])); b.AppendLine("QR: "+Money(sale["qr_amount_cents"])); }
   b.AppendLine("¡Gracias por su compra!"); b.Append("\n\n\n");
   byte[] text=Encoding.GetEncoding(850).GetBytes(b.ToString()); byte[] result=new byte[text.Length+9];
   byte[] init={0x1b,0x40,0x1b,0x74,0x02}; Array.Copy(init,result,5); Array.Copy(text,0,result,5,text.Length); result[result.Length-4]=0x1d; result[result.Length-3]=0x56; result[result.Length-2]=0x42; result[result.Length-1]=0x00; return result;
  }
  public static byte[] Test(int width) {
   var sale=new Dictionary<string,object>{{"id","PRUEBA"},{"created_at","sin venta"},{"cashier","Prueba"},{"register_name","Prueba"},{"payment_method","cash"},{"discount_cents",0},{"total_cents",9500},{"received_cents",10000},{"change_cents",500}};
   var line=new Dictionary<string,object>{{"name","Muñeca y camión"},{"units",1},{"unit_price_cents",9500},{"subtotal_cents",9500}};
   return Render(new Dictionary<string,object>{{"sale",sale},{"lines",new object[]{line}}},width);
  }
 }
 public class Client {
  readonly Settings s; readonly JavaScriptSerializer json=new JavaScriptSerializer();
  public Client(Settings settings) { s=settings; Uri u; if(!Uri.TryCreate(s.Url,UriKind.Absolute,out u) || !(u.Scheme=="https" || (u.Scheme=="http" && (u.Host=="127.0.0.1" || u.Host=="localhost")))) throw new Exception("La URL debe usar HTTPS o ser localhost."); }
  public Dictionary<string,object> Request(string path,object body) {
   var req=(HttpWebRequest)WebRequest.Create(s.Url.TrimEnd('/')+"/api/print-agent/"+path); req.Proxy=null; req.AllowAutoRedirect=false; req.Timeout=12000; req.ReadWriteTimeout=12000; req.Headers[HttpRequestHeader.Authorization]="Bearer "+s.Token; req.Accept="application/json";
   if(body!=null) { req.Method="POST"; req.ContentType="application/json"; byte[] bytes=Encoding.UTF8.GetBytes(json.Serialize(body)); req.ContentLength=bytes.Length; using(Stream stream=req.GetRequestStream()) stream.Write(bytes,0,bytes.Length); }
   using(var res=(HttpWebResponse)req.GetResponse()) { if(res.StatusCode==HttpStatusCode.NoContent) return null; using(var reader=new StreamReader(res.GetResponseStream())) return json.Deserialize<Dictionary<string,object>>(reader.ReadToEnd()); }
  }
 }
 public class Worker {
  readonly Settings settings; Journal j; readonly Client api; readonly Action<string,byte[]> send;
  public Worker(Settings s) : this(s,RawPrinter.Send) {}
  public Worker(Settings s,Action<string,byte[]> transport) { settings=s; api=new Client(s); send=transport; j=Store.Load<Journal>("journal.dat"); }
  void Save() { Store.Save("journal.dat",j); }
  public string Cycle() {
   if (j.State=="sending") { j.State="uncertain"; Save(); }
   if (j.State=="spooled" || j.State=="uncertain") { api.Request("jobs/"+j.Job+"/transition",new {claim=j.Claim,state=j.State}); string result=j.State; j=new Journal(); Save(); return result=="spooled"?"Enviado a Windows; salida física no confirmada":"Resultado incierto: revisar el papel"; }
   if (String.IsNullOrEmpty(j.State)) { byte[] random=new byte[32]; using(var rng=RandomNumberGenerator.Create()) rng.GetBytes(random); j.Claim=BitConverter.ToString(random).Replace("-","").ToLowerInvariant(); j.State="claiming"; Save(); }
   if (j.State=="claiming") { var response=api.Request("claim",new {claim=j.Claim}); if(response==null) { j=new Journal(); Save(); return "Conectado; sin trabajos"; } j.Job=Convert.ToInt32(response["id"]); if (response.ContainsKey("status") && Convert.ToString(response["status"])=="dispatching") { j.State="uncertain"; Save(); return "Resultado incierto: revisar el papel"; } j.State="claimed"; Save(); }
   if (j.State=="claimed") {
    var document=api.Request("jobs/"+j.Job+"/document",new {claim=j.Claim}); byte[] bytes=Ticket.Render(document,settings.Width);
    j.State="sending"; Save(); // Antes del primer posible efecto irreversible.
    api.Request("jobs/"+j.Job+"/transition",new {claim=j.Claim,state="dispatching"});
    send(settings.Printer,bytes); j.State="spooled"; Save();
    return "Enviado a Windows; confirmando";
   }
   throw new Exception("Estado local desconocido: revisar antes de continuar.");
  }
 }
 public static class PollPolicy {
  public const int NormalMilliseconds=2000;
  public const int MaxMilliseconds=30000;
  public static int NextDelay(bool success,int previous) {
   if(success) return NormalMilliseconds;
   return (int)Math.Min(MaxMilliseconds,Math.Max(NormalMilliseconds,previous)*2L);
  }
 }
 public class PollResult { public bool Success; public string Message; }
 public class Window:Form {
  TextBox url=new TextBox(),token=new TextBox(); ComboBox printer=new ComboBox(),width=new ComboBox(); Label status=new Label(); NotifyIcon tray=new NotifyIcon(); Timer timer=new Timer(); System.ComponentModel.BackgroundWorker bg=new System.ComponentModel.BackgroundWorker(); Settings settings; bool exit=false;
  public Window() {
   Text="Cabana Print"; Width=530; Height=360; FormBorderStyle=FormBorderStyle.FixedDialog; MaximizeBox=false;
   AddLabel("Servidor HTTPS",20); url.SetBounds(160,20,330,24); Controls.Add(url);
   AddLabel("Credencial de caja",60); token.SetBounds(160,60,330,24); token.UseSystemPasswordChar=true; Controls.Add(token);
   AddLabel("Impresora Windows",100); printer.SetBounds(160,100,330,24); printer.DropDownStyle=ComboBoxStyle.DropDownList; foreach(string p in PrinterSettings.InstalledPrinters) printer.Items.Add(p); Controls.Add(printer);
   AddLabel("Papel",140); width.SetBounds(160,140,110,24); width.DropDownStyle=ComboBoxStyle.DropDownList; width.Items.AddRange(new object[]{"58 mm","80 mm"}); Controls.Add(width);
   Button save=new Button(); save.Text="Guardar y vincular"; save.SetBounds(20,185,145,30); save.Click+=SaveClick; Controls.Add(save);
   Button test=new Button(); test.Text="Impresión de prueba"; test.SetBounds(175,185,150,30); test.Click+=delegate { try { if(printer.SelectedItem==null) throw new Exception("Seleccione impresora."); if(MessageBox.Show("¿Imprimir un comprobante de prueba?","Cabana Print",MessageBoxButtons.YesNo)!=DialogResult.Yes) return; RawPrinter.Send(printer.SelectedItem.ToString(),Ticket.Test(width.SelectedIndex==0?58:80)); status.Text="Enviado a Windows; salida física no confirmada."; } catch { status.Text="Error de impresora; revise la cola Windows."; } }; Controls.Add(test);
   CheckBox startup=new CheckBox(); startup.Text="Iniciar con Windows"; startup.SetBounds(20,225,200,24); startup.Checked=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run").GetValue("CabanaPrint")!=null; startup.CheckedChanged+=delegate { using(var k=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run",true)) { if(startup.Checked) k.SetValue("CabanaPrint","\""+Application.ExecutablePath+"\" --background"); else k.DeleteValue("CabanaPrint",false); } }; Controls.Add(startup);
   status.SetBounds(20,260,475,40); status.Text="Configure servidor y caja."; Controls.Add(status);
   tray.Icon=SystemIcons.Application; tray.Text="Cabana Print"; tray.Visible=true; var menu=new ContextMenuStrip(); menu.Items.Add("Abrir",null,delegate{ Show(); WindowState=FormWindowState.Normal; }); menu.Items.Add("Salir",null,delegate{ exit=true; Close(); }); tray.ContextMenuStrip=menu; tray.DoubleClick+=delegate{Show();};
   FormClosing+=delegate(object sender,FormClosingEventArgs e) { if(!exit && e.CloseReason==CloseReason.UserClosing) { e.Cancel=true; Hide(); } else tray.Visible=false; };
   try { settings=Store.Load<Settings>("settings.dat"); url.Text=settings.Url; token.Text=settings.Token; if(printer.Items.Contains(settings.Printer)) printer.SelectedItem=settings.Printer; width.SelectedIndex=settings.Width==58?0:1; } catch { settings=new Settings(); width.SelectedIndex=1; status.Text="No se pudo leer configuración protegida."; }
   bg.DoWork+=delegate(object sender,System.ComponentModel.DoWorkEventArgs e) { try { e.Result=new PollResult { Success=true, Message=new Worker(settings).Cycle() }; } catch { e.Result=new PollResult { Success=false, Message="Sin conexión o resultado pendiente; se reintentará sin reimprimir." }; } };
   bg.RunWorkerCompleted+=delegate(object sender,System.ComponentModel.RunWorkerCompletedEventArgs e) {
    var result=e.Error==null ? e.Result as PollResult : null;
    bool success=result!=null && result.Success;
    status.Text=result!=null ? result.Message : "No se pudo consultar; se reintentará sin reimprimir.";
    timer.Interval=PollPolicy.NextDelay(success,timer.Interval); timer.Start();
   };
   timer.Interval=PollPolicy.NormalMilliseconds;
   timer.Tick+=delegate { if(!bg.IsBusy && !String.IsNullOrWhiteSpace(settings.Url) && !String.IsNullOrWhiteSpace(settings.Token) && !String.IsNullOrWhiteSpace(settings.Printer)) { timer.Stop(); bg.RunWorkerAsync(); } }; timer.Start();
  }
  void AddLabel(string text,int top) { Label l=new Label(); l.Text=text; l.SetBounds(20,top+3,135,20); Controls.Add(l); }
  void SaveClick(object sender,EventArgs e) { try { if(bg.IsBusy) throw new Exception("Espere a que termine el ciclo."); Journal j=Store.Load<Journal>("journal.dat"); if(!String.IsNullOrEmpty(j.State)) throw new Exception("Resuelva primero el trabajo pendiente."); Settings next=new Settings {Url=url.Text.Trim(),Token=token.Text.Trim(),Printer=printer.SelectedItem==null?"":printer.SelectedItem.ToString(),Width=width.SelectedIndex==0?58:80}; if(next.Token.Length!=64 || next.Printer=="") throw new Exception("Complete credencial e impresora."); new Client(next).Request("connection",null); Store.Save("settings.dat",next); settings=next; status.Text="Vinculado y guardado para este usuario Windows."; } catch(Exception ex) { status.Text="No se guardó la configuración."; MessageBox.Show(ex.Message,"Cabana Print"); } }
 }
 public static class Program {
  [STAThread] public static int Main(string[] args) {
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   // Este modo solo permite localhost y transporte a archivo: jamás llama al spooler.
   if(args.Length==2 && args[0]=="--test-cycle") {
    try {
     Store.Root=Path.GetFullPath(args[1]); Settings fake=Store.Load<Settings>("settings.dat"); Uri endpoint=new Uri(fake.Url);
     if(endpoint.Scheme!="http" || (endpoint.Host!="127.0.0.1" && endpoint.Host!="localhost")) return 3;
     new Worker(fake,delegate(string ignored,byte[] bytes) { string file=Path.Combine(Store.Root,"salida-simulada.bin"); using(var stream=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)) { stream.Write(bytes,0,bytes.Length); stream.Flush(true); } }).Cycle(); return 0;
    } catch (Exception ex) { File.WriteAllText(Path.Combine(Store.Root,"test-error.txt"),ex.GetType().FullName+": "+ex.Message); return 4; }
   }
   if(args.Length>0 && args[0]=="--self-test") { byte[] b=Ticket.Test(58); if(b.Length<40 || b[b.Length-4]!=0x1d || b[b.Length-3]!=0x56 || b[b.Length-2]!=0x42 || PollPolicy.NextDelay(true,30000)!=2000 || PollPolicy.NextDelay(false,2000)!=4000 || PollPolicy.NextDelay(false,16000)!=30000 || PollPolicy.NextDelay(false,30000)!=30000) return 1; Console.WriteLine("Formato ESC/POS de prueba: OK"); return 0; }
   bool created; using(var mutex=new System.Threading.Mutex(true,@"Local\CabanaPrintAgent",out created)) { if(!created) return 2; Application.EnableVisualStyles(); var w=new Window(); if(args.Length>0 && args[0]=="--background") w.Shown+=delegate { w.Hide(); }; Application.Run(w); } return 0;
  }
 }
}

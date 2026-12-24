<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

/** Solo para el worktree SQLite ficticio; no es Cabana Print de producción. */
class LocalPrintPilot {
    public function enabled(): bool {
        $expected=realpath(base_path('runtime/sqlite-temporal/catalogo.sqlite'));
        return app()->environment('local') && getenv('CABANA_PRINT_PILOT')==='1'
            && getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL')==='1'
            && strcasecmp(str_replace('\\','/',base_path()),'C:/Dev/Mundo-Juguete-integracion/backend')===0
            && config('database.default')==='sqlite' && !config('database.connections.sqlite.url')
            && $expected && realpath((string)config('database.connections.sqlite.database'))===$expected;
    }
    /** Se llama dentro de la transacción de la venta, jamás desde datos HTTP de impresión. */
    public function enqueue(int $sale): void {
        if (!$this->enabled()) return;
        if (DB::transactionLevel()===0) throw new \LogicException('La cola requiere transacción de venta.');
        foreach (['cliente'] as $copy) DB::table('local_print_jobs')->insert([
            'sale_id'=>$sale,'copy_type'=>$copy,'status'=>'pending','created_at'=>now(),'updated_at'=>now(),
        ]);
    }
    /** Se llama después del commit externo; un fallo de impresión jamás revierte la venta. */
    public function process(int $sale): void {
        if (!$this->enabled() || DB::transactionLevel()!==0) return;
        foreach (['cliente'] as $copy) {
            $job=DB::table('local_print_jobs')->where('sale_id',$sale)->where('copy_type',$copy)->first();
            if (!$job) break;
            if ($job->status==='spooled') continue;
            if ($job->status!=='pending') break;
            $claimed=DB::table('local_print_jobs')->where('id',$job->id)->where('status','pending')->update(['status'=>'sending','updated_at'=>now()]);
            if (!$claimed) continue;
            try {
                $document=$this->render($sale,$copy);
                $this->send($document);
                DB::table('local_print_jobs')->where('id',$job->id)->where('status','sending')->update(['status'=>'spooled','updated_at'=>now()]);
            } catch (\Throwable $e) {
                // El spooler podría haber aceptado el trabajo antes del fallo: no reimprimir automáticamente.
                DB::table('local_print_jobs')->where('id',$job->id)->where('status','sending')->update(['status'=>'uncertain','error_code'=>'print_result_unknown','updated_at'=>now()]);
                break;
            }
        }
    }
    private function money(int $cents): string { return 'Bs '.intdiv($cents,100).','.str_pad((string)($cents%100),2,'0',STR_PAD_LEFT); }
    public function render(int $sale,string $copy): string {
        if (!in_array($copy,['cliente','caja'],true)) throw new \InvalidArgumentException('Copia inválida.');
        $s=DB::table('sales')->join('register_sessions','sales.register_session_id','=','register_sessions.id')
            ->join('users','register_sessions.user_id','=','users.id')->join('registers','register_sessions.register_id','=','registers.id')
            ->where('sales.id',$sale)->whereIn('sales.payment_method',['cash','card','qr','mixed'])
            ->select('sales.*','users.name as cashier','registers.name as register_name')->first();
        if (!$s) throw new \RuntimeException('Venta inexistente o no admitida.');
        $clean=fn($x)=>preg_replace('/[\x00-\x1f\x7f]/u',' ',(string)$x);
        $methodLabel=match($s->payment_method) { 'qr'=>'QR', 'card'=>'TARJETA', 'mixed'=>'MIXTO (EFECTIVO + QR)', default=>'EFECTIVO' };
        $lines=['PRUEBA - DOCUMENTO NO FISCAL','Venta: '.$s->id,
            'Fecha: '.\Carbon\Carbon::parse($s->created_at,'UTC')->timezone('America/La_Paz')->format('Y-m-d H:i:s'),
            'Cajera: '.$clean($s->cashier),'Caja: '.$clean($s->register_name),'Metodo: '.$methodLabel,'--------------------------------'];
        foreach (DB::table('sale_lines')->where('sale_id',$sale)->orderBy('id')->get() as $line) {
            $lines[]=$clean($line->name);
            $discPct=(int)($line->discount_percent ?? 0);
            $discCents=(int)($line->discount_cents ?? 0);
            $baseUnit=$line->base_unit_price_cents !== null ? (int)$line->base_unit_price_cents : (int)$line->unit_price_cents;
            if ($discPct > 0 && $discCents > 0) {
                $lines[]=(int)$line->units.' x '.$this->money($baseUnit).' (-'.$discPct.'%: -'.$this->money($discCents).') = '.$this->money((int)$line->subtotal_cents);
            } else {
                $lines[]=(int)$line->units.' x '.$this->money((int)$line->unit_price_cents).' = '.$this->money((int)$line->subtotal_cents);
            }
        }
        $lines[]='--------------------------------';
        $saleDiscCents=(int)($s->discount_cents ?? 0);
        if ($saleDiscCents > 0) {
            $subBefore=$s->subtotal_before_discount_cents !== null ? (int)$s->subtotal_before_discount_cents : ((int)$s->total_cents+$saleDiscCents);
            $lines[]='SUBTOTAL: '.$this->money($subBefore);
            $lines[]='DESCUENTO 10%: -'.$this->money($saleDiscCents);
        }
        $lines[]='TOTAL: '.$this->money((int)$s->total_cents);
        if ((int)$s->credit_cents > 0) $lines[]='PAGADO CON DEVOLUCION: -'.$this->money((int)$s->credit_cents);
        if ($s->payment_method==='cash') {
            $lines[]='EFECTIVO: '.$this->money((int)$s->received_cents);
            $lines[]='CAMBIO: '.$this->money((int)$s->change_cents);
        } elseif ($s->payment_method==='card') {
            $cardPart=$s->card_amount_cents !== null ? (int)$s->card_amount_cents : (int)($s->received_cents ?? $s->total_cents);
            $lines[]='TARJETA: '.$this->money($cardPart);
        } elseif ($s->payment_method==='mixed') {
            $cashPart=$s->cash_amount_cents !== null ? (int)$s->cash_amount_cents : (int)($s->received_cents ?? 0);
            $qrPart=$s->qr_amount_cents !== null ? (int)$s->qr_amount_cents : ((int)$s->total_cents-$cashPart);
            $lines[]='EFECTIVO: '.$this->money($cashPart);
            $lines[]='QR: '.$this->money($qrPart);
        }
        $lines[]=$copy==='cliente' ? 'Gracias por su compra!' : 'COMPROBANTE DE CONTROL INTERNO';
        $lines[]='PRUEBA - SIN VALOR';
        $header="IMPORTADORA CABANA\nCOPIA ".strtoupper($copy)."\n";
        $text=iconv('UTF-8','CP850//TRANSLIT',$header.implode("\n",$lines)."\n\n\n");
        if ($text===false) throw new \RuntimeException('No se pudo codificar el documento.');
        return "\x1b\x40\x1b\x74\x02\x1b\x61\x01".substr($text,0,strlen(iconv('UTF-8','CP850//TRANSLIT',$header)))."\x1b\x61\x00".substr($text,strlen(iconv('UTF-8','CP850//TRANSLIT',$header)))."\x1d\x56\x42\x00";
    }
    protected function send(string $bytes): void {
        $path=tempnam(storage_path('app'),'cabana-print-');
        if ($path===false) throw new \RuntimeException('No se pudo crear el archivo temporal.');
        try {
            if (file_put_contents($path,$bytes)!==strlen($bytes)) throw new \RuntimeException('Documento temporal incompleto.');
            $script=base_path('tools/local_print_pilot_raw.ps1');
            $p=new Process(['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$script,'-DocumentPath',$path],base_path());
            $p->setTimeout(20); $p->run();
            if (!$p->isSuccessful()) throw new \RuntimeException('No se pudo confirmar el spooler.');
        } finally { @unlink($path); }
    }
}

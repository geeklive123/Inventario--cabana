<?php
namespace App\Services;

use App\Models\QrPaymentAttempt;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Avisos al celular de administración: cobro QR por revisar, caja cerrada con diferencia y producto agotado.
 * Nunca interrumpen lo que los origina: salen después de confirmar la operación y de responder a la caja,
 * y si algo falla solo queda anotado en el registro.
 */
class PushAlerts {
    /** aviso → vista que debe tener activa el rol para recibirlo */
    public const TOPICS=['qr_review'=>'qr-review','cash_difference'=>'reports','out_of_stock'=>'catalog'];
    /** Tope de tiempo por aviso, sumando todos los equipos. */
    private const MAX_SECONDS=10;

    public function __construct(private readonly PushGateway $gateway, private readonly RoleSections $sections) {}

    /** @return list<string> Avisos que esa persona puede recibir. */
    public function topicsFor(User $user): array {
        if ($user->role !== 'admin') return [];
        $enabled=$this->sections->enabled(RoleSections::keyOf($user));
        return array_keys(array_filter(self::TOPICS,fn($section)=>in_array($section,$enabled,true)));
    }

    public static function qrReview(int $attempt): void {
        self::later(fn(self $alerts)=>$alerts->sendQrReview($attempt));
    }

    public static function cashDifference(int $session): void {
        self::later(fn(self $alerts)=>$alerts->sendCashDifference($session));
    }

    /** @param list<int> $products */
    public static function outOfStock(int $branch, array $products): void {
        if ($products !== []) self::later(fn(self $alerts)=>$alerts->sendOutOfStock($branch,$products));
    }

    private static function later(\Closure $send): void {
        if (!PushGateway::configured()) return;
        DB::afterCommit(fn()=>defer(function () use ($send) {
            try { $send(app(self::class)); } catch (\Throwable $e) { self::report($e); }
        }));
    }

    /** Sin el mensaje original: puede incluir la dirección privada del equipo. */
    private static function report(\Throwable $e): void {
        Log::warning('No se pudo enviar un aviso a administración.',['error'=>$e::class]);
    }

    private function sendQrReview(int $id): void {
        // Muchos cobros pasan por «revisión» un instante y se completan solos: se mira cómo quedó al final.
        $attempt=QrPaymentAttempt::find($id);
        if (!$attempt || $attempt->status !== 'review' || !Cache::add('aviso-qr:'.$id,true,now()->addDay())) return;
        $register=DB::table('registers')->where('id',$attempt->register_id)->value('name');
        $this->send('qr_review',(int)$attempt->branch_id,'Cobro QR por revisar',$this->money((int)$attempt->total_cents).' en '.$register,'cobros-qr','qr-'.$id);
    }

    private function sendCashDifference(int $id): void {
        $s=DB::table('register_sessions')->join('registers','registers.id','=','register_sessions.register_id')->join('users','users.id','=','register_sessions.user_id')
            ->where('register_sessions.id',$id)->select('registers.name as register','registers.branch_id','users.name as cashier','register_sessions.difference_cents')->first();
        if (!$s || (int)$s->difference_cents === 0) return;
        $difference=(int)$s->difference_cents;
        $this->send('cash_difference',(int)$s->branch_id,'Caja cerrada con diferencia',
            ($difference < 0 ? 'Faltan ' : 'Sobran ').$this->money(abs($difference))." en {$s->register}, turno de {$s->cashier}",'reportes','caja-'.$id);
    }

    private function sendOutOfStock(int $branch, array $products): void {
        $names=DB::table('stocks')->join('products','products.id','=','stocks.product_id')->where('stocks.branch_id',$branch)->whereIn('stocks.product_id',$products)
            ->where('stocks.mode','controlled')->where('stocks.units','<=',0)->where('products.active',true)->orderBy('products.name')->pluck('products.name','products.id');
        if ($names->isEmpty()) return;
        $shown=$names->take(3)->map(fn($name)=>mb_strimwidth($name,0,60,'…'))->implode(', ');
        $more=$names->count()-3;
        $this->send('out_of_stock',$branch,$names->count() === 1 ? 'Producto agotado' : $names->count().' productos agotados',
            $more > 0 ? "$shown y $more más" : $shown,$names->count() === 1 ? 'productos/'.$names->keys()->first() : 'productos','stock-'.$branch.'-'.$names->keys()->implode('-'));
    }

    private function money(int $cents): string {
        return 'Bs '.number_format($cents/100,2,',','.');
    }

    private function send(string $topic, int $branch, string $title, string $body, string $path, string $tag): void {
        $branchName=DB::table('branches')->where('id',$branch)->value('name');
        $message=['title'=>$title,'body'=>"$body · $branchName",'path'=>$path,'branch'=>$branch,'tag'=>mb_substr($tag,0,60)];
        $rows=DB::table('push_subscriptions')->join('branch_user','branch_user.user_id','=','push_subscriptions.user_id')->where('branch_user.branch_id',$branch)
            ->where('push_subscriptions.'.$topic,true)->orderBy('push_subscriptions.id')->select('push_subscriptions.*')->get();
        $users=User::whereIn('id',$rows->pluck('user_id')->unique())->where('active',true)->get()
            ->filter(fn(User $user)=>in_array($topic,$this->topicsFor($user),true))->keyBy('id');
        $deadline=microtime(true)+self::MAX_SECONDS;
        foreach ($rows as $row) {
            if (!$users->has($row->user_id)) continue;
            if (microtime(true) > $deadline) { Log::warning('Se acabó el tiempo para enviar un aviso a todos los equipos.'); return; }
            $this->deliver($row,$message);
        }
    }

    /** Un equipo que falla no deja sin aviso a los demás; el que ya no recibe avisos se borra. */
    public function deliver(object $row, array $message): bool {
        try { $sent=$this->gateway->send($row,$message); } catch (\Throwable $e) { self::report($e); return false; }
        if ($sent === null) DB::table('push_subscriptions')->where('id',$row->id)->delete();
        return $sent === true;
    }

    /** Al desactivar la cuenta, cambiarle el rol o la contraseña, sus equipos dejan de recibir avisos. */
    public static function forgetUser(int $user): void {
        if (\Illuminate\Support\Facades\Schema::hasTable('push_subscriptions')) DB::table('push_subscriptions')->where('user_id',$user)->delete();
    }
}

<?php
namespace App\Http\Controllers;

use App\Services\PosService;
use App\Services\PosIdempotency;
use Illuminate\Http\Request;
use App\Models\User;
use App\Support\TextInput;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosController extends Controller {
    private function exactMoney(): \Closure {
        return function ($attribute,$value,$fail) { if (!is_int($value) || $value<0 || $value>PosService::MAX_CENTS) $fail('Debe ser un entero JSON de centavos dentro del rango permitido.'); };
    }
    public function login(Request $request) {
        $data=$request->validate(['email'=>'required|string|email|max:255','password'=>'required|string|max:1024']);
        // Correos sin distinguir mayúsculas; filas antiguas con mayúsculas siguen pudiendo entrar.
        $email=mb_strtolower($data['email'],'UTF-8');
        $candidates=User::whereRaw('LOWER(email) = LOWER(?)',[$email])->where('active',true)->orderByRaw('CASE WHEN email = ? THEN 0 ELSE 1 END',[$email])->orderBy('id')->limit(5)->get()
            // La colación de MySQL iguala «á» con «a»: sin esto, cada variante del correo estrenaría su propio contador de intentos.
            ->filter(fn($candidate)=>mb_strtolower($candidate->email,'UTF-8') === $email);
        $user=$candidates->first(fn($candidate)=>Hash::check($data['password'],$candidate->password));
        if ($candidates->isEmpty()) password_verify($data['password'],'$2y$12$'.str_repeat('a',53)); // tiempo similar con o sin usuario
        if (!$user) {
            // Se anota el correo escrito (nunca la contraseña) para detectar intentos repetidos.
            \App\Services\AuditLog::record('auth.login_failed',null,[],['email'=>mb_substr($email,0,255)]);
            throw ValidationException::withMessages(['email'=>'Credenciales inválidas.']);
        }
        Auth::login($user);
        $request->session()->regenerate();
        \Illuminate\Support\Facades\Cache::put(\App\Providers\AppServiceProvider::knownLoginKey($request),true,now()->addDays(30));
        \App\Services\AuditLog::record('auth.login',['type'=>'user','id'=>(int)$user->id,'label'=>$user->name]);
        return response()->json(['user'=>['id'=>$request->user()->id,'name'=>$request->user()->name,'role'=>$request->user()->role]]);
    }
    public function logout(Request $request) {
        if ($request->user()) \App\Services\AuditLog::record('auth.logout',['type'=>'user','id'=>(int)$request->user()->id,'label'=>$request->user()->name]);
        Auth::logout(); $request->session()->invalidate(); $request->session()->regenerateToken(); return response()->noContent(); }
    public function me(Request $request) { return response()->json(['id'=>$request->user()->id,'name'=>$request->user()->name,'email'=>$request->user()->email,'role'=>$request->user()->role,'can_manage_bank_settings'=>(bool)$request->user()->can_manage_bank_settings,
        'sections'=>app(\App\Services\RoleSections::class)->enabled(\App\Services\RoleSections::keyOf($request->user())),
        'role_name'=>app(\App\Services\RoleSections::class)->find(\App\Services\RoleSections::keyOf($request->user()))['name'] ?? null,
        // Quien tiene una caja abierta puede volver a ella y cerrarla, aunque su rol ya no tenga el punto de venta.
        'has_open_register'=>DB::table('register_sessions')->where('user_id',$request->user()->id)->whereNull('closed_at')->exists()]); }
    private function branch(Request $request, int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }
    public function branches(Request $request) {
        return response()->json(DB::table('branches')->join('branch_user','branches.id','=','branch_user.branch_id')
            ->where('branch_user.user_id',$request->user()->id)->orderBy('branches.name')->select('branches.id','branches.name')->get());
    }
    public function registers(Request $request) {
        abort_if($request->user()->role === 'warehouse',403);
        $data=$request->validate(['branch_id'=>'required|integer']);
        $this->branch($request,(int)$data['branch_id']);
        $registers=DB::table('registers')->where('branch_id',$data['branch_id'])->orderBy('name')->get();
        $open=DB::table('register_sessions')->whereIn('register_id',$registers->pluck('id'))->whereNull('closed_at')->get()->keyBy('register_id');
        return response()->json($registers->map(function ($register) use ($open,$request) {
            $session=$open->get($register->id);
            return ['id'=>$register->id,'name'=>$register->name,'is_open'=>$session !== null,
                'my_session_id'=>$session && (int)$session->user_id === (int)$request->user()->id ? $session->id : null];
        }));
    }
    public function product(Request $request, PosService $pos) {
        $data=$request->validate(['branch_id'=>'required|integer','sku'=>'required|string']);
        $this->branch($request,(int)$data['branch_id']);
        // Se recortan espacios (incluye NBSP); los ceros a la izquierda se respetan: el SKU es texto.
        $sku=(string)TextInput::trim($data['sku']);
        // Puede ser el SKU o cualquiera de sus otros códigos de barras; la respuesta siempre lleva el SKU principal.
        $p=\App\Services\ProductBarcodes::find($sku);
        if (!$p || !$p->active) abort(404,'SKU no disponible: «'.mb_strimwidth((string)preg_replace('/[\p{Cc}\p{Cf}]/u','',$sku),0,80,'…').'».');
        $s=DB::table('stocks')->where('branch_id',$data['branch_id'])->where('product_id',$p->id)->first();
        $mode=$s->mode ?? 'controlled';
        return response()->json(['id'=>(int)$p->id,'sku'=>$p->sku,'barcodes'=>\App\Services\ProductBarcodes::of([$p->id])->get($p->id,[]),'factory_code'=>$p->factory_code,'name'=>$p->name,
            'description'=>$p->description,'category'=>$p->category,'brand'=>$p->brand,
            'image_urls'=>$p->image_urls === null ? [] : json_decode($p->image_urls,true,512,JSON_THROW_ON_ERROR),
            'retail_cents'=>$p->retail_cents === null ? null : (int)$p->retail_cents,
            'wholesale_cents'=>$p->wholesale_cents === null ? null : (int)$p->wholesale_cents,
            'wholesale_min_units'=>(int)($p->wholesale_min_units ?? PosService::DEFAULT_WHOLESALE_MIN_UNITS),
            'price_status'=>app(\App\Services\UsdPricingService::class)->resolvePriceStatus($p),
            'sell_unit'=>(bool)$p->sell_unit,'sell_dozen'=>(bool)$p->sell_dozen,'sell_box'=>(bool)$p->sell_box,
            'units_per_box'=>$p->units_per_box === null ? null : (int)$p->units_per_box,
            'stock_mode'=>$mode,'stock_units'=>$mode === 'unlimited' ? null : (int)($s->units ?? 0),
            'stock_label'=>$mode === 'unlimited' ? 'Ilimitado' : (string)($s->units ?? 0),'stock_configured'=>$s !== null]);
    }
    /** Reglas comunes de líneas de venta: mensajes claros antes de llegar al servicio. */
    public static function itemRules(): array {
        $max=(int)config('pos.max_line_quantity',100000);
        return ['items'=>'required|array|list|min:1|max:'.(int)config('pos.max_sale_items',100),
            'items.*'=>'required|array',
            'items.*.sku'=>['required','string','max:255',TextInput::plain()],
            'items.*.presentation'=>'required|string|in:unit,dozen,box',
            'items.*.quantity'=>['required',function ($attribute,$value,$fail) use ($max) {
                if (!is_int($value) || $value<1 || $value>$max) $fail('La cantidad debe ser un número entero entre 1 y '.number_format($max,0,',','.').'.');
            }],
            'items.*.apply_discount'=>['sometimes',function ($attribute,$value,$fail) {
                if (!is_bool($value)) $fail('El indicador de descuento debe ser booleano.');
            }]];
    }
    public function quote(Request $request, PosService $pos) {
        abort_if($request->user()->role === 'warehouse',403);
        $data=$request->validate(['branch_id'=>'required|integer']+self::itemRules());
        $this->branch($request,(int)$data['branch_id']);
        return response()->json($pos->quote((int)$data['branch_id'],$data['items']));
    }
    public function open(Request $request, PosService $pos, PosIdempotency $idempotency) {
        $data=$request->validate(['register_id'=>'required|integer','opening_cents'=>['required',$this->exactMoney(),self::countedMoney()]]);
        $payload=['register_id'=>(int)$data['register_id'],'opening_cents'=>$data['opening_cents']];
        // Solo se impide abrir: una caja ya abierta se puede seguir usando y cerrar.
        abort_if($request->user()->role === 'admin' && !app(\App\Services\RoleSections::class)->userAllows($request->user(),'pos'),403,
            'Tu rol no tiene activado el punto de venta. Se activa en «Usuarios y roles».');
        return $idempotency->execute($request,'open',$payload,201,fn()=>['session_id'=>$pos->open($request->user()->id,$payload['register_id'],$payload['opening_cents'])]);
    }
    /** Campos sensibles de tarjeta que jamás deben aceptarse ni almacenarse en el sistema. */
    private const FORBIDDEN_CARD_FIELDS = [
        'card_number', 'pan', 'cvv', 'cvc', 'cvv2', 'pin', 'expiry', 'expiration',
        'exp_month', 'exp_year', 'card_holder', 'holder_name', 'cardholder', 'last4',
        'last_four', 'track_data', 'magnetic_stripe', 'voucher_number', 'authorization_code', 'auth_code',
    ];
    public function sell(Request $request, PosService $pos, PosIdempotency $idempotency) {
        $forbidden=[];
        foreach (self::FORBIDDEN_CARD_FIELDS as $field) {
            if (array_key_exists($field,$request->all())) {
                $forbidden[$field]='No se admite ni almacena información de tarjetas. Ingresa únicamente el monto cobrado en bolivianos.';
            }
        }
        if ($forbidden !== []) throw ValidationException::withMessages($forbidden);
        $data=$request->validate(['session_id'=>'required|integer','payment_method'=>'required|in:cash,card','received_cents'=>['required',$this->exactMoney()],
            'expected_total_cents'=>['sometimes','nullable',$this->exactMoney()]]+self::itemRules());
        $payload=['session_id'=>(int)$data['session_id'],'items'=>$data['items'],'payment_method'=>$data['payment_method'],'received_cents'=>$data['received_cents']];
        // Solo forma parte de la huella si viene, para no alterar claves de clientes anteriores.
        if (($data['expected_total_cents'] ?? null) !== null) $payload['expected_total_cents']=$data['expected_total_cents'];
        $response=$idempotency->execute($request,'sale',$payload,201,function () use ($request,$pos,$payload) {
            $id=$pos->sell($request->user()->id,$payload['session_id'],$payload['items'],$payload['received_cents'],$payload['expected_total_cents'] ?? null,$payload['payment_method']);
            $sale=DB::table('sales')->where('id',$id)->first();
            return ['sale_id'=>$id,'payment_method'=>$sale->payment_method,'total_cents'=>(int)$sale->total_cents,'discount_cents'=>(int)($sale->discount_cents ?? 0),'card_amount_cents'=>$sale->card_amount_cents === null ? null : (int)$sale->card_amount_cents,'received_cents'=>(int)$sale->received_cents,'change_cents'=>(int)$sale->change_cents];
        });
        if ($response->headers->get('Idempotent-Replay') === 'false') {
            try { app(\App\Services\LocalPrintPilot::class)->process((int)$response->getData(true)['sale_id']); }
            catch (\Throwable $e) { \Illuminate\Support\Facades\Log::error('No se pudo procesar el piloto de impresiÃ³n tras la venta.', ['exception'=>get_class($e)]); }
        }
        return $response;
    }
    public function close(Request $request, PosService $pos, PosIdempotency $idempotency, int $session) {
        $data=$request->validate(['counted_cents'=>['required',self::countedMoney()],'difference_note'=>['sometimes','nullable','string','min:3','max:255',TextInput::plain()]]);
        $note=isset($data['difference_note']) ? TextInput::trim($data['difference_note']) : null;
        $payload=['session_id'=>$session,'counted_cents'=>$data['counted_cents']];
        if ($note !== null && $note !== '') $payload['difference_note']=$note;
        return $idempotency->execute($request,'close',$payload,200,fn()=>$pos->close($request->user()->id,$session,$payload['counted_cents'],$payload['difference_note'] ?? null));
    }
    public function forceClose(Request $request, PosService $pos, PosIdempotency $idempotency, int $session) {
        $data=$request->validate(['counted_cents'=>['required',self::countedMoney()],'reason'=>['required','string','min:5','max:255',TextInput::plain()]]);
        $payload=['session_id'=>$session,'counted_cents'=>$data['counted_cents'],'reason'=>(string)TextInput::trim($data['reason'])];
        return $idempotency->execute($request,'force_close',$payload,200,function () use ($request,$pos,$session,$payload) {
            $result=$pos->forceClose($request->user()->id,$session,$payload['counted_cents'],$payload['reason']);
            $info=DB::table('register_sessions')->join('registers','registers.id','=','register_sessions.register_id')
                ->join('users','users.id','=','register_sessions.user_id')->where('register_sessions.id',$session)
                ->select('registers.name as register_name','registers.branch_id','users.name as cashier_name')->first();
            \App\Services\AuditLog::record('register_session.force_closed',['type'=>'register_session','id'=>$session,'label'=>$info?->register_name],[],
                ['reason'=>$payload['reason'],'cashier'=>$info?->cashier_name,'counted_cents'=>$payload['counted_cents'],
                 'difference_cents'=>$result['difference_cents'] ?? null],$info ? (int)$info->branch_id : null);
            return $result;
        });
    }
    public static function countedMoney(): \Closure {
        return function ($attribute,$value,$fail) {
            $max=(int)config('pos.max_counted_cents',100000000);
            if (!is_int($value) || $value<0) $fail('El monto contado debe ser un entero de centavos mayor o igual a cero.');
            elseif ($value>$max) $fail('El monto contado no puede superar Bs '.number_format($max/100,0,',','.').'. Revisa el conteo.');
        };
    }
}

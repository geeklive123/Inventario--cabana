<?php
namespace App\Http\Controllers;

use App\Models\User;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Equipos autorizados y entrada con PIN (solo cajeras, solo desde un equipo autorizado). */
class DeviceController extends Controller {
    public const COOKIE='cabana_device';
    private const PIN_ATTEMPTS_PER_MINUTE=5;
    private const PIN_ATTEMPTS_PER_HOUR=20;

    /** Equipo vigente de esta petición, por la cookie; null si no está autorizado. */
    public static function current(Request $request): ?object {
        $token=$request->cookie(self::COOKIE);
        if (!is_string($token) || strlen($token) < 40 || strlen($token) > 128) return null;
        return DB::table('pos_devices')->where('token_hash',hash('sha256',$token))->whereNull('revoked_at')->first();
    }

    private function deviceData(object $d, ?int $currentId=null): array {
        return ['id'=>(int)$d->id,'name'=>$d->name,'is_current'=>$currentId !== null && (int)$d->id === $currentId,
            'created_by_name'=>$d->created_by_name ?? null,
            'created_at'=>\Illuminate\Support\Carbon::parse($d->created_at)->toIso8601String(),
            'last_used_at'=>$d->last_used_at ? \Illuminate\Support\Carbon::parse($d->last_used_at)->toIso8601String() : null];
    }

    /** Público: la pantalla de ingreso pregunta si este equipo admite PIN. */
    public function status(Request $request) {
        $d=self::current($request);
        return response()->json(['authorized'=>$d !== null,'name'=>$d?->name]);
    }

    public function index(Request $request) {
        $current=self::current($request);
        $rows=DB::table('pos_devices as d')->leftJoin('users as u','u.id','=','d.created_by')->whereNull('d.revoked_at')
            ->orderBy('d.name')->select('d.*','u.name as created_by_name')->get();
        return response()->json($rows->map(fn($d)=>$this->deviceData($d,$current ? (int)$current->id : null))->values());
    }

    /** Autoriza el navegador desde el que se llama (no se puede autorizar otro equipo a distancia). */
    public function authorizeThis(Request $request) {
        if (is_string($request->input('name'))) $request->merge(['name'=>TextInput::trim($request->input('name'))]);
        $data=$request->validate(['name'=>['required','string','max:80',TextInput::plain()]],['name.required'=>'Ponle un nombre al equipo, por ejemplo «Caja 1 Central».']);
        if ($existing=self::current($request))
            throw ValidationException::withMessages(['name'=>'Este equipo ya está autorizado como «'.$existing->name.'».']);
        if (DB::table('pos_devices')->whereNull('revoked_at')->whereRaw('lower(name) = ?',[mb_strtolower($data['name'])])->exists())
            throw ValidationException::withMessages(['name'=>'Ya hay un equipo autorizado con ese nombre. Usa otro o quita primero el anterior.']);
        $token=Str::random(64);
        $id=DB::table('pos_devices')->insertGetId(['name'=>$data['name'],'token_hash'=>hash('sha256',$token),
            'created_by'=>$request->user()->id,'created_at'=>now()]);
        $d=DB::table('pos_devices')->where('id',$id)->first();
        // 5 años; httpOnly para que el script de la página no pueda leerlo.
        return response()->json($this->deviceData($d,$id),201)
            ->cookie(self::COOKIE,$token,60*24*365*5,'/',null,$request->isSecure(),true,false,'lax');
    }

    public function revoke(Request $request, int $device) {
        $updated=DB::table('pos_devices')->where('id',$device)->whereNull('revoked_at')->update(['revoked_at'=>now()]);
        abort_unless($updated,404);
        return response()->noContent();
    }

    /** Asigna o quita el PIN de una cajera. */
    public function setPin(Request $request, int $user) {
        $target=User::find($user); abort_unless($target,404);
        if ($target->role !== 'cashier') throw ValidationException::withMessages(['pin'=>'El PIN es solo para cajeras; administración entra con su contraseña.']);
        $data=$request->validate(['pin'=>['present','nullable','string']]);
        $pin=$data['pin'];
        if ($pin === null || $pin === '') {
            $target->forceFill(['pin_hash'=>null])->save();
            return response()->json(['has_pin'=>false]);
        }
        if (!preg_match('/^\d{4,6}$/',$pin)) throw ValidationException::withMessages(['pin'=>'El PIN debe tener de 4 a 6 números.']);
        if (preg_match('/^(\d)\1+$/',$pin) || str_contains('0123456789',$pin) || str_contains('9876543210',$pin))
            throw ValidationException::withMessages(['pin'=>'Elige un PIN menos obvio (no repetido ni seguido, como 1111 o 1234).']);
        $clash=User::where('id','!=',$target->id)->whereNotNull('pin_hash')->get()->first(fn($u)=>Hash::check($pin,$u->pin_hash));
        if ($clash) throw ValidationException::withMessages(['pin'=>'Ese PIN ya lo usa otra persona. Elige otro.']);
        $target->forceFill(['pin_hash'=>Hash::make($pin)])->save();
        return response()->json(['has_pin'=>true]);
    }

    public function loginWithPin(Request $request) {
        $device=self::current($request);
        if (!$device) throw ValidationException::withMessages(['pin'=>'Este equipo no está autorizado para entrar con PIN. Entra con tu correo.']);
        $data=$request->validate(['pin'=>'required|string|max:12']);
        $minute='pin-login:m:'.$device->id; $hour='pin-login:h:'.$device->id;
        if (RateLimiter::tooManyAttempts($minute,self::PIN_ATTEMPTS_PER_MINUTE) || RateLimiter::tooManyAttempts($hour,self::PIN_ATTEMPTS_PER_HOUR))
            return response()->json(['message'=>'Demasiados intentos con PIN en este equipo. Espera unos minutos o entra con tu correo.'],429);
        $user=null;
        if (preg_match('/^\d{4,6}$/',$data['pin'])) {
            $user=User::where('active',true)->where('role','cashier')->whereNotNull('pin_hash')->orderBy('id')->get()
                ->first(fn($u)=>Hash::check($data['pin'],$u->pin_hash));
        } else {
            password_verify($data['pin'],'$2y$12$'.str_repeat('a',53));
        }
        if (!$user) {
            RateLimiter::hit($minute,60); RateLimiter::hit($hour,3600);
            throw ValidationException::withMessages(['pin'=>'PIN incorrecto.']);
        }
        RateLimiter::clear($minute);
        DB::table('pos_devices')->where('id',$device->id)->update(['last_used_at'=>now()]);
        Auth::login($user);
        $request->session()->regenerate();
        return response()->json(['user'=>['id'=>$user->id,'name'=>$user->name,'role'=>$user->role]]);
    }
}

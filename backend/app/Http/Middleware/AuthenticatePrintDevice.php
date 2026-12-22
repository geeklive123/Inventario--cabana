<?php
namespace App\Http\Middleware;
use App\Services\PrintDeviceSecurity;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
class AuthenticatePrintDevice {
    public function __construct(private PrintDeviceSecurity $security) {}
    public function handle(Request $request, Closure $next) {
        abort_unless($request->secure() || app()->environment(['local','testing']),403,'Se requiere HTTPS.');
        $token=$request->bearerToken(); $device=$this->security->authenticate($token);
        abort_unless($device,401,'Credencial de dispositivo inválida.');
        $request->attributes->set('print_device_id',(int)$device->id);
        $request->attributes->set('print_credential_hash',hash('sha256',$token));
        DB::table('print_devices')->where('id',$device->id)->update(['last_seen_at'=>now()]);
        return $next($request)->header('Cache-Control','no-store');
    }
}

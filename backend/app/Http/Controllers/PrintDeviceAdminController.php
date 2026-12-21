<?php
namespace App\Http\Controllers;
use App\Services\PrintDeviceSecurity;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
class PrintDeviceAdminController extends Controller {
    private function identify(Request $request): void {
        abort_unless($request->secure() || app()->environment(['local','testing']),403,'Se requiere HTTPS.');
        if (!is_string($request->input('current_password')) || !Hash::check($request->input('current_password'),$request->user()->password))
            throw ValidationException::withMessages(['current_password'=>'No se pudo confirmar la identidad.']);
    }
    public function index(Request $request) {
        $devices=DB::table('print_devices')->join('registers','registers.id','=','print_devices.register_id')
            ->join('branch_user','branch_user.branch_id','=','registers.branch_id')->where('branch_user.user_id',$request->user()->id)
            ->select('print_devices.id','print_devices.name','print_devices.register_id','registers.branch_id','print_devices.revoked_at','print_devices.last_seen_at')->get();
        return response()->json($devices)->header('Cache-Control','no-store');
    }
    public function store(Request $request, PrintDeviceSecurity $security) {
        $data=$request->validate(['register_id'=>'required|integer|min:1','name'=>'required|string|max:100','current_password'=>'required|string']);
        $this->identify($request);
        return response()->json($security->provision((int)$request->user()->id,(int)$data['register_id'],$data['name']),201)->header('Cache-Control','no-store');
    }
    public function change(Request $request,int $device,string $action,PrintDeviceSecurity $security) {
        $request->validate(['current_password'=>'required|string']); $this->identify($request);
        $token=$security->change((int)$request->user()->id,$device,$action);
        return response()->json($token ? ['credential'=>$token] : ['revoked'=>true])->header('Cache-Control','no-store');
    }
}

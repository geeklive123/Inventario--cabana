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
    public function jobs(Request $request) {
        $jobs=DB::table('online_print_jobs')->join('registers','registers.id','=','online_print_jobs.register_id')
            ->join('branch_user','branch_user.branch_id','=','registers.branch_id')->where('branch_user.user_id',$request->user()->id)
            ->select('online_print_jobs.id','online_print_jobs.sale_id','online_print_jobs.kind','online_print_jobs.status',
                'online_print_jobs.register_id','online_print_jobs.device_id','online_print_jobs.updated_at')
            ->orderByDesc('online_print_jobs.id')->limit(100)->get();
        return response()->json($jobs)->header('Cache-Control','no-store');
    }
    public function reprint(Request $request,int $job) {
        $data=$request->validate(['current_password'=>'required|string','reason'=>'required|string|min:5|max:255']);
        $this->identify($request);
        $data['reason']=trim($data['reason']);
        abort_if(mb_strlen($data['reason'])<5,422,'Indique un motivo de al menos cinco caracteres.');
        $key=$request->header('Idempotency-Key');
        abort_unless(is_string($key) && preg_match('/\A[A-Za-z0-9_-]{16,100}\z/',$key),422,'Falta clave de idempotencia.');
        $hash=hash('sha256',$key); $user=(int)$request->user()->id;
        $result=DB::transaction(function () use ($job,$user,$hash,$data) {
            $original=DB::table('online_print_jobs')->where('id',$job)->where('kind','sale_original')->lockForUpdate()->first();
            abort_unless($original,404);
            abort_unless(in_array($original->status,['spooled','uncertain'],true),409,'La impresión original sigue pendiente o en proceso.');
            $allowed=DB::table('registers')->join('branch_user','branch_user.branch_id','=','registers.branch_id')
                ->where('registers.id',$original->register_id)->where('branch_user.user_id',$user)->exists();
            abort_unless($allowed,403);
            $prior=DB::table('online_print_reprints')->where('user_id',$user)->where('request_hash',$hash)->first();
            if ($prior) { abort_unless((int)$prior->original_job_id===$job && $prior->reason===$data['reason'],409); return (int)$prior->job_id; }
            $new=DB::table('online_print_jobs')->insertGetId(['sale_id'=>$original->sale_id,'register_id'=>$original->register_id,
                'kind'=>'reprint:'.substr(hash('sha256',$user.'|'.$hash),0,24),'status'=>'pending','created_at'=>now(),'updated_at'=>now()]);
            DB::table('online_print_reprints')->insert(['original_job_id'=>$job,'job_id'=>$new,'user_id'=>$user,'request_hash'=>$hash,'reason'=>$data['reason'],'created_at'=>now()]);
            return (int)$new;
        },3);
        return response()->json(['id'=>$result,'status'=>'pending'],201)->header('Cache-Control','no-store');
    }

}

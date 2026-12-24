<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\SaleReturnService;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class SaleReturnController extends Controller {
    /** Ventas de la sucursal, de la más nueva a la más vieja. La cajera solo ve las de sus turnos. */
    public function index(Request $request, SaleReturnService $returns, int $branch) {
        $user=$request->user();
        abort_unless(DB::table('branch_user')->where('user_id',$user->id)->where('branch_id',$branch)->exists(),403);
        $data=$request->validate(['number'=>'sometimes|integer|min:1','page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $query=DB::table('sales as s')->join('register_sessions as rs','rs.id','=','s.register_session_id')->join('registers as r','r.id','=','rs.register_id')
            ->join('users as u','u.id','=','rs.user_id')->where('r.branch_id',$branch);
        if ($user->role !== 'admin') $query->where('rs.user_id',$user->id);
        if (isset($data['number'])) $query->where('s.id',$data['number']);
        $page=$query->orderByDesc('s.id')->paginate((int)($data['per_page'] ?? 25),
            ['s.id','s.total_cents','s.payment_method','s.created_at','r.name as register_name','u.name as cashier_name'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $states=$returns->summaries($page->getCollection()->pluck('id')->all());
        $page->setCollection($page->getCollection()->map(function ($row) use ($states) {
            $row->id=(int)$row->id; $row->total_cents=(int)$row->total_cents;
            $row->return_status=$states[$row->id]['status']; $row->returned_cents=$states[$row->id]['returned_cents'];
            return $row;
        }));
        return response()->json($page);
    }
    public function store(Request $request, SaleReturnService $returns, PosIdempotency $idempotency, int $sale) {
        $user=(int)$request->user()->id;
        $returns->authorize($user,$sale);
        $exchange=$request->input('kind')==='exchange';
        $integer=function ($attribute,$value,$fail) { if (!is_int($value) || $value<1) $fail('Debe ser un entero positivo.'); };
        $data=$request->validate([
            'kind'=>'required|in:void,return,exchange',
            // En un cambio depende de la diferencia: si paga el cliente no hay nada que devolver.
            'refund_method'=>[$exchange ? 'nullable' : 'required','in:cash,external'],
            'register_session_id'=>['nullable','required_if:refund_method,cash','required_if:kind,exchange',$exchange ? 'sometimes' : 'prohibited_if:refund_method,external',$integer],
            'payment_method'=>'nullable|prohibited_unless:kind,exchange|in:cash,card',
            'received_cents'=>['nullable','prohibited_unless:kind,exchange',$integer],
            'expected_total_cents'=>['required_if:kind,exchange','prohibited_unless:kind,exchange',$integer],
            'reason'=>['required','string','max:200',TextInput::plain(),TextInput::meaningful(3)],
            'items'=>'required_unless:kind,void|prohibited_if:kind,void|array|max:200',
            'items.*.sale_line_id'=>['required','distinct',$integer],
            'items.*.units'=>['required',$integer],
            'items.*.restock'=>['required',fn($attribute,$value,$fail)=>is_bool($value) ? null : $fail('Debe ser verdadero o falso.')],
        ]);
        if ($exchange) $data['new_items']=$request->validate($this->newItemRules())['new_items'];
        $items=array_map(fn($i)=>['sale_line_id'=>$i['sale_line_id'],'units'=>$i['units'],'restock'=>$i['restock']],array_values($data['items'] ?? []));
        $payload=['sale_id'=>$sale,'kind'=>$data['kind'],'refund_method'=>$data['refund_method'] ?? null,'register_session_id'=>$data['register_session_id'] ?? null,
            'reason'=>(string)TextInput::trim($data['reason']),'items'=>$items];
        if ($exchange) $payload+=['new_items'=>$data['new_items'],'expected_total_cents'=>$data['expected_total_cents'],
            'payment_method'=>$data['payment_method'] ?? null,'received_cents'=>$data['received_cents'] ?? null];
        $response=$idempotency->execute($request,'sale_return',$payload,201,fn()=>$returns->register($user,$sale,$payload));
        if ($exchange && $response->headers->get('Idempotent-Replay') === 'false') {
            try { app(\App\Services\LocalPrintPilot::class)->process((int)$response->getData(true)['new_sale_id']); }
            catch (\Throwable $e) { \Illuminate\Support\Facades\Log::error('No se pudo imprimir la venta del cambio.',['exception'=>get_class($e)]); }
        }
        return $response;
    }

    /** Precio de un cambio antes de registrarlo. No guarda nada. */
    public function quote(Request $request, SaleReturnService $returns, int $sale) {
        $user=(int)$request->user()->id;
        $returns->authorize($user,$sale);
        $integer=function ($attribute,$value,$fail) { if (!is_int($value) || $value<1) $fail('Debe ser un entero positivo.'); };
        $data=$request->validate(['items'=>'present|array|max:200','items.*'=>'array','items.*.sale_line_id'=>['required','distinct',$integer],'items.*.units'=>['required',$integer]]
            +$this->newItemRules());
        return response()->json($returns->previewExchange($user,$sale,array_values($data['items']),$data['new_items']));
    }

    /** Mismas reglas de líneas que una venta. */
    private function newItemRules(): array {
        $rules=[];
        foreach (PosController::itemRules() as $field=>$rule) $rules['new_'.$field]=$rule;
        return $rules;
    }
}

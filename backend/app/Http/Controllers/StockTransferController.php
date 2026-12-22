<?php
namespace App\Http\Controllers;

use App\Services\PosIdempotency;
use App\Services\StockTransferService;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Traslados entre sucursales (solo administración). */
class StockTransferController extends Controller {
    private function branch(Request $request, int $branch): void {
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }
    private function query() {
        return DB::table('stock_transfers as t')->join('branches as f','f.id','=','t.from_branch_id')->join('branches as d','d.id','=','t.to_branch_id')
            ->join('users as u','u.id','=','t.user_id')->select('t.*','f.name as from_name','d.name as to_name','u.name as user_name')
            ->selectSub(DB::table('stock_transfer_lines')->selectRaw('count(*)')->whereColumn('stock_transfer_id','t.id'),'line_count');
    }
    private function row(object $t): array {
        return ['id'=>(int)$t->id,'from_branch_id'=>(int)$t->from_branch_id,'from_branch_name'=>$t->from_name,'to_branch_id'=>(int)$t->to_branch_id,
            'to_branch_name'=>$t->to_name,'user_name'=>$t->user_name,'note'=>$t->note,'total_units'=>(int)$t->total_units,
            'line_count'=>(int)$t->line_count,'created_at'=>$t->created_at];
    }
    private function detail(int $id): array {
        $lines=DB::table('stock_transfer_lines as l')->join('products as p','p.id','=','l.product_id')->where('l.stock_transfer_id',$id)
            ->orderBy('l.name')->select('l.*','p.image_urls')->get()->map(function ($l) {
                $images=$l->image_urls === null ? [] : (json_decode($l->image_urls,true) ?: []);
                return ['product_id'=>(int)$l->product_id,'sku'=>$l->sku,'name'=>$l->name,'units'=>(int)$l->units,'image_url'=>is_string($images[0] ?? null) ? $images[0] : null];
            })->all();
        return $this->row($this->query()->where('t.id',$id)->first())+['lines'=>$lines];
    }
    /** Traslados que salieron de la sucursal o llegaron a ella. */
    public function index(Request $request, int $branch) {
        $this->branch($request,$branch);
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $page=$this->query()->where(fn($q)=>$q->where('t.from_branch_id',$branch)->orWhere('t.to_branch_id',$branch))
            ->orderByDesc('t.id')->paginate((int)($data['per_page'] ?? 25),['*'],'page',(int)($data['page'] ?? 1));
        $page->setCollection($page->getCollection()->map(fn($t)=>$this->row($t)));
        return response()->json($page);
    }
    public function show(Request $request, int $branch, int $transfer) {
        $this->branch($request,$branch);
        abort_unless(DB::table('stock_transfers')->where('id',$transfer)->where(fn($q)=>$q->where('from_branch_id',$branch)->orWhere('to_branch_id',$branch))->exists(),404);
        return response()->json($this->detail($transfer));
    }
    public function store(Request $request, StockTransferService $transfers, PosIdempotency $idempotency, int $branch) {
        $this->branch($request,$branch);
        $data=$request->validate([
            'to_branch_id'=>'required|integer|min:1',
            'note'=>['nullable','string','max:255',TextInput::plain()],
            'lines'=>'required|array|list|min:1|max:'.StockTransferService::MAX_LINES,
            'lines.*'=>'required|array',
            'lines.*.sku'=>['required','string','max:255',TextInput::plain()],
            'lines.*.units'=>['required',function ($attribute,$value,$fail) { if (!is_int($value) || $value < 1) $fail('Debe ser un número entero mayor a 0.'); },InventoryController::saneUnits()],
        ],['lines.required'=>'Agrega al menos un producto.']);
        $this->branch($request,(int)$data['to_branch_id']);
        $lines=array_map(fn($l)=>['sku'=>(string)TextInput::trim($l['sku']),'units'=>$l['units']],$data['lines']);
        $note=isset($data['note']) ? ((string)TextInput::trim($data['note']) ?: null) : null;
        $payload=['branch_id'=>$branch,'to_branch_id'=>(int)$data['to_branch_id'],'note'=>$note,'lines'=>$lines];
        return $idempotency->execute($request,'stock_transfer',$payload,201,
            fn()=>$this->detail($transfers->transfer($request->user()->id,$branch,$payload['to_branch_id'],$note,$lines)));
    }
}

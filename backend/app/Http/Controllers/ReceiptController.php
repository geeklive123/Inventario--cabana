<?php
namespace App\Http\Controllers;

use App\Services\ReceiptService;
use App\Support\TextInput;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Recepciones de mercadería de una sucursal (solo administración). */
class ReceiptController extends Controller {
    private function branch(Request $request, int $branch): void {
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        abort_unless(DB::table('branch_user')->where('user_id',$request->user()->id)->where('branch_id',$branch)->exists(),403);
    }

    private function summary(object $r): array {
        return ['id'=>(int)$r->id,'branch_id'=>(int)$r->branch_id,'supplier'=>$r->supplier,'container'=>$r->container,
            'document'=>$r->document,'note'=>$r->note,'source'=>$r->source,'total_units'=>(int)$r->total_units,
            'total_cost_cents'=>$r->total_cost_cents === null ? null : (int)$r->total_cost_cents,
            'line_count'=>(int)($r->line_count ?? 0),'user_name'=>$r->user_name ?? null,
            'received_at'=>\Illuminate\Support\Carbon::parse($r->received_at)->toIso8601String()];
    }

    public function index(Request $request, int $branch) {
        $this->branch($request,$branch);
        $data=$request->validate(['q'=>'sometimes|nullable|string|max:255','page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $query=DB::table('purchase_receipts as r')->leftJoin('users as u','u.id','=','r.user_id')->where('r.branch_id',$branch)
            ->select('r.*','u.name as user_name')
            ->selectSub(DB::table('purchase_receipt_lines')->selectRaw('count(*)')->whereColumn('purchase_receipt_id','r.id'),'line_count');
        if (isset($data['q']) && $data['q'] !== '') {
            $pattern='%'.str_replace(['!','%','_'],['!!','!%','!_'],$data['q']).'%';
            $query->where(function ($q) use ($pattern) {
                $q->whereRaw("r.container LIKE ? ESCAPE '!'",[$pattern])->orWhereRaw("r.supplier LIKE ? ESCAPE '!'",[$pattern])
                    ->orWhereRaw("r.document LIKE ? ESCAPE '!'",[$pattern])
                    ->orWhereExists(fn($l)=>$l->from('purchase_receipt_lines')->whereColumn('purchase_receipt_id','r.id')
                        ->where(fn($x)=>$x->whereRaw("sku LIKE ? ESCAPE '!'",[$pattern])->orWhereRaw("name LIKE ? ESCAPE '!'",[$pattern])));
            });
        }
        $page=$query->orderByDesc('r.received_at')->orderByDesc('r.id')->paginate((int)($data['per_page'] ?? 25),['*'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(fn($r)=>$this->summary($r)));
        // Totales del periodo completo de la sucursal, para la cabecera.
        $totals=DB::table('purchase_receipts')->where('branch_id',$branch)->selectRaw('count(*) c, coalesce(sum(total_units),0) u, count(distinct container) k')->first();
        return response()->json($page->toArray()+['totals'=>['receipts'=>(int)$totals->c,'units'=>(int)$totals->u,'containers'=>(int)$totals->k]]);
    }

    public function show(Request $request, int $branch, int $receipt) {
        $this->branch($request,$branch);
        $r=DB::table('purchase_receipts as r')->leftJoin('users as u','u.id','=','r.user_id')->where('r.branch_id',$branch)->where('r.id',$receipt)
            ->select('r.*','u.name as user_name')->first();
        abort_unless($r,404);
        $lines=DB::table('purchase_receipt_lines as l')->leftJoin('products as p','p.id','=','l.product_id')->where('purchase_receipt_id',$receipt)
            ->orderBy('l.name')->select('l.*','p.image_urls')->get()->map(function ($l) {
                $images=$l->image_urls === null ? [] : (json_decode($l->image_urls,true) ?: []);
                return ['product_id'=>(int)$l->product_id,'sku'=>$l->sku,'name'=>$l->name,'units'=>(int)$l->units,
                    'unit_cost_cents'=>$l->unit_cost_cents === null ? null : (int)$l->unit_cost_cents,
                    'image_url'=>is_string($images[0] ?? null) ? $images[0] : null];
            });
        $summary=$this->summary($r); $summary['line_count']=$lines->count();
        return response()->json($summary+['lines'=>$lines->values()]);
    }

    public function store(Request $request, ReceiptService $receipts, \App\Services\PosIdempotency $idempotency, int $branch) {
        $this->branch($request,$branch);
        foreach (['supplier','container','document','note'] as $field)
            if (is_string($request->input($field))) $request->merge([$field=>TextInput::trim($request->input($field))]);
        $integer=fn($min)=>function ($attribute,$value,$fail) use ($min) {
            if ($value !== null && (!is_int($value) || $value < $min || $value > 100000000000)) $fail('Debe ser un número entero válido.');
        };
        $data=$request->validate([
            'supplier'=>['nullable','string','max:255',TextInput::plain()],
            'container'=>['nullable','string','max:255',TextInput::plain()],
            'document'=>['nullable','string','max:255',TextInput::plain()],
            'note'=>['nullable','string','max:500',TextInput::plain()],
            'update_cost'=>'sometimes|boolean',
            'lines'=>'required|array|list|min:1|max:'.ReceiptService::MAX_LINES,
            'lines.*'=>'required|array',
            'lines.*.sku'=>['required','string','max:255',TextInput::plain()],
            'lines.*.units'=>['required',$integer(1),InventoryController::saneUnits()],
            'lines.*.unit_cost_cents'=>['nullable',$integer(0)],
        ],['lines.required'=>'Agrega al menos un producto.','lines.min'=>'Agrega al menos un producto.']);
        $lines=array_map(fn($l)=>['sku'=>(string)TextInput::trim($l['sku']),'units'=>$l['units'],'unit_cost_cents'=>$l['unit_cost_cents'] ?? null],$data['lines']);
        $header=['supplier'=>($data['supplier'] ?? null) ?: null,'container'=>($data['container'] ?? null) ?: null,
            'document'=>($data['document'] ?? null) ?: null,'note'=>($data['note'] ?? null) ?: null];
        $updateCost=(bool)($data['update_cost'] ?? false);
        abort_if($updateCost && !app(\App\Services\RoleSections::class)->userAllows($request->user(),'edit-prices'),403,'Tu rol no puede cambiar costos ni precios.');
        // Un doble clic o un reintento de red con la misma clave no vuelve a sumar stock.
        $payload=['branch_id'=>$branch,'header'=>$header,'lines'=>$lines,'update_cost'=>$updateCost];
        return $idempotency->execute($request,'receipt',$payload,201,function () use ($request,$receipts,$branch,$header,$lines,$updateCost) {
            $id=$receipts->receive($request->user()->id,$branch,$header,$lines,$updateCost);
            return $this->show($request,$branch,$id)->getData(true);
        });
    }
}

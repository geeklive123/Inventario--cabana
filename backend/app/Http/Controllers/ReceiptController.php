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
        $corrections=DB::table('purchase_receipt_corrections as c')->leftJoin('users as u','u.id','=','c.user_id')
            ->where('c.purchase_receipt_id',$receipt)->orderByDesc('c.id')->select('c.*','u.name as user_name')->get();
        $correctionLines=DB::table('purchase_receipt_correction_lines')->whereIn('purchase_receipt_correction_id',$corrections->pluck('id'))
            ->orderBy('name')->get()->groupBy('purchase_receipt_correction_id');
        $files=DB::table('purchase_receipt_files as f')->leftJoin('users as u','u.id','=','f.user_id')
            ->where('f.purchase_receipt_id',$receipt)->orderBy('f.id')->select('f.*','u.name as user_name')->get();
        return response()->json($summary+[
            'lines'=>$lines->values(),
            'corrections'=>$corrections->map(fn($c)=>['id'=>(int)$c->id,'reason'=>$c->reason,'delta_units'=>(int)$c->delta_units,
                'user_name'=>$c->user_name,'created_at'=>\Illuminate\Support\Carbon::parse($c->created_at)->toIso8601String(),
                'lines'=>($correctionLines->get($c->id) ?? collect())->map(fn($l)=>['sku'=>$l->sku,'name'=>$l->name,
                    'units_before'=>(int)$l->units_before,'units_after'=>(int)$l->units_after,
                    'cost_before_cents'=>$l->cost_before_cents === null ? null : (int)$l->cost_before_cents,
                    'cost_after_cents'=>$l->cost_after_cents === null ? null : (int)$l->cost_after_cents])->values()])->values(),
            'files'=>$files->map(fn($f)=>$this->fileData($branch,$receipt,$f))->values(),
        ]);
    }

    public function store(Request $request, ReceiptService $receipts, int $branch) {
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
            'lines.*.units'=>['required',$integer(1)],
            'lines.*.unit_cost_cents'=>['nullable',$integer(0)],
        ],['lines.required'=>'Agrega al menos un producto.','lines.min'=>'Agrega al menos un producto.']);
        $lines=array_map(fn($l)=>['sku'=>(string)TextInput::trim($l['sku']),'units'=>$l['units'],'unit_cost_cents'=>$l['unit_cost_cents'] ?? null],$data['lines']);
        $id=$receipts->receive($request->user()->id,$branch,[
            'supplier'=>($data['supplier'] ?? null) ?: null,'container'=>($data['container'] ?? null) ?: null,
            'document'=>($data['document'] ?? null) ?: null,'note'=>($data['note'] ?? null) ?: null,
        ],$lines,(bool)($data['update_cost'] ?? false));
        return $this->show($request,$branch,$id)->setStatusCode(201);
    }

    public function correct(Request $request, ReceiptService $receipts, int $branch, int $receipt) {
        $this->branch($request,$branch);
        if (is_string($request->input('reason'))) $request->merge(['reason'=>TextInput::trim($request->input('reason'))]);
        $integer=fn($min)=>function ($attribute,$value,$fail) use ($min) {
            if ($value !== null && (!is_int($value) || $value < $min || $value > 100000000000)) $fail('Debe ser un número entero válido.');
        };
        $data=$request->validate([
            'reason'=>['required','string','max:500',TextInput::plain()],
            'lines'=>'required|array|list|min:1|max:'.ReceiptService::MAX_LINES,
            'lines.*'=>'required|array',
            'lines.*.sku'=>['required','string','max:255'],
            'lines.*.units'=>['required',$integer(0)],
            'lines.*.unit_cost_cents'=>['nullable',$integer(0)],
        ],['reason.required'=>'Indica el motivo de la corrección.']);
        $lines=array_map(function ($l) {
            $line=['sku'=>(string)$l['sku'],'units'=>$l['units']];
            if (array_key_exists('unit_cost_cents',$l)) $line['unit_cost_cents']=$l['unit_cost_cents'];
            return $line;
        },$data['lines']);
        $receipts->correct($request->user()->id,$branch,$receipt,$data['reason'],$lines);
        return $this->show($request,$branch,$receipt);
    }

    private const FILE_TYPES=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp','application/pdf'=>'pdf'];
    public const MAX_FILES=12;

    private function fileData(int $branch, int $receipt, object $f): array {
        return ['id'=>(int)$f->id,'name'=>$f->original_name,'mime'=>$f->mime,'size_bytes'=>(int)$f->size_bytes,
            'is_image'=>str_starts_with($f->mime,'image/'),'user_name'=>$f->user_name ?? null,
            'url'=>"/api/admin/branches/{$branch}/receipts/{$receipt}/files/{$f->id}",
            'created_at'=>\Illuminate\Support\Carbon::parse($f->created_at)->toIso8601String()];
    }

    private function receiptOf(int $branch, int $receipt): object {
        $r=DB::table('purchase_receipts')->where('id',$receipt)->where('branch_id',$branch)->first();
        abort_unless($r,404);
        return $r;
    }

    public function uploadFile(Request $request, int $branch, int $receipt) {
        $this->branch($request,$branch); $this->receiptOf($branch,$receipt);
        $data=$request->validate(['file'=>['required','file','mimes:jpg,jpeg,png,webp,pdf','max:'.(int)config('pos.receipt_file_max_kb',10240)]],
            ['file.mimes'=>'Sube una foto (JPG, PNG o WebP) o un PDF.','file.max'=>'El archivo supera los 10 MB.']);
        $file=$data['file'];
        // El tipo se decide por el contenido, no por la extensión que manda el navegador.
        $mime=(string)$file->getMimeType();
        $ext=self::FILE_TYPES[$mime] ?? null;
        if ($ext === null) throw \Illuminate\Validation\ValidationException::withMessages(['file'=>'Sube una foto (JPG, PNG o WebP) o un PDF.']);
        if (DB::table('purchase_receipt_files')->where('purchase_receipt_id',$receipt)->count() >= self::MAX_FILES)
            throw \Illuminate\Validation\ValidationException::withMessages(['file'=>'Una recepción admite hasta '.self::MAX_FILES.' archivos.']);
        $stored=\Illuminate\Support\Str::uuid()->toString().'.'.$ext;
        \Illuminate\Support\Facades\Storage::disk('local')->putFileAs('receipt-files',$file,$stored);
        $name=mb_strimwidth((string)preg_replace('/[\p{Cc}\p{Cf}\/\\\\]/u','',$file->getClientOriginalName()) ?: 'archivo.'.$ext,0,200,'…');
        $id=DB::table('purchase_receipt_files')->insertGetId(['purchase_receipt_id'=>$receipt,'user_id'=>$request->user()->id,
            'original_name'=>$name,'stored_name'=>$stored,'mime'=>$mime,'size_bytes'=>(int)$file->getSize(),'created_at'=>now()]);
        $f=DB::table('purchase_receipt_files as f')->leftJoin('users as u','u.id','=','f.user_id')->where('f.id',$id)->select('f.*','u.name as user_name')->first();
        return response()->json($this->fileData($branch,$receipt,$f),201);
    }

    public function file(Request $request, int $branch, int $receipt, int $file) {
        $this->branch($request,$branch); $this->receiptOf($branch,$receipt);
        $f=DB::table('purchase_receipt_files')->where('id',$file)->where('purchase_receipt_id',$receipt)->first();
        abort_unless($f,404);
        $path='receipt-files/'.$f->stored_name;
        abort_unless(\Illuminate\Support\Facades\Storage::disk('local')->exists($path),404);
        $ascii=preg_replace('/[^A-Za-z0-9._-]/','_',$f->original_name) ?: 'archivo';
        return response(\Illuminate\Support\Facades\Storage::disk('local')->get($path),200,[
            'Content-Type'=>$f->mime,
            'Content-Disposition'=>'inline; filename="'.$ascii.'"; filename*=UTF-8\'\''.rawurlencode($f->original_name),
            'Cache-Control'=>'private, max-age=3600','X-Content-Type-Options'=>'nosniff',
            'Content-Security-Policy'=>"sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
        ]);
    }

    public function deleteFile(Request $request, int $branch, int $receipt, int $file) {
        $this->branch($request,$branch); $this->receiptOf($branch,$receipt);
        $f=DB::table('purchase_receipt_files')->where('id',$file)->where('purchase_receipt_id',$receipt)->first();
        abort_unless($f,404);
        DB::table('purchase_receipt_files')->where('id',$file)->delete();
        \Illuminate\Support\Facades\Storage::disk('local')->delete('receipt-files/'.$f->stored_name);
        return response()->noContent();
    }
}

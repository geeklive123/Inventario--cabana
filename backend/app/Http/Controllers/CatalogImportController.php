<?php
namespace App\Http\Controllers;

use App\Services\CatalogImportPreview;
use App\Services\CatalogImportReport;
use App\Services\CatalogImportSource;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\ValidationException;

class CatalogImportController extends Controller {
    private function batch(int $import): object {
        $batch=DB::table('catalog_imports')->where('id',$import)->first(); abort_unless($batch,404);
        if (!$batch->source_sha256 || !$batch->staging_sha256) throw ValidationException::withMessages(['import'=>'El lote anterior no tiene una fuente verificada.']);
        return $batch;
    }
    public function index() {
        return response()->json(DB::table('catalog_imports')->select('id','source_name','source_sha256','staging_sha256','status','created_by','created_at')->orderByDesc('id')->get());
    }
    public function stage(Request $request, CatalogImportSource $source) {
        $result=$source->stage($request->user()->id);
        return response()->json($result,$result['reused'] ? 200 : 201);
    }
    public function preview(Request $request, CatalogImportPreview $preview, int $import) {
        $this->batch($import);
        $params=$request->validate(['classification'=>'sometimes|in:new,exact_match,conflict',
            'review'=>'sometimes|in:code,price,presentation,image,stock','q'=>'sometimes|nullable|string|max:255',
            'page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $built=$preview->build($import); $rows=$built['rows'];
        $rows=array_values(array_filter($rows,function ($row) use ($params) {
            if (isset($params['classification']) && $row['classification']!==$params['classification']) return false;
            if (isset($params['review'])) {
                $types=['price'=>'prices','presentation'=>'presentations','image'=>'images','stock'=>'stock'];
                if ($params['review']==='code' ? !$row['code_warnings'] : !$row['review'][$types[$params['review']]]['issues']) return false;
            }
            $q=$params['q'] ?? null;
            if ($q!==null && $q!=='' && mb_stripos($row['sku'],$q,0,'UTF-8')===false
                && mb_stripos((string)($row['raw']['NOMBRE_PRODUCTO'] ?? ''),$q,0,'UTF-8')===false) return false;
            return true;
        }));
        $total=count($rows); $per=(int)($params['per_page'] ?? 25); $page=(int)($params['page'] ?? 1);
        $slice=array_slice($rows,($page-1)*$per,$per);
        $counts=DB::table('catalog_import_stock_proposals')->whereIn('catalog_import_row_id',array_column($slice,'id'))
            ->select('catalog_import_row_id',DB::raw('COUNT(*) as count'))->groupBy('catalog_import_row_id')->pluck('count','catalog_import_row_id');
        foreach ($slice as &$row) $row['proposal_events']=(int)($counts[$row['id']] ?? 0);
        unset($row);
        unset($built['rows']);
        return response()->json($built+['generated_at'=>now()->toIso8601String(),'data'=>$slice,'current_page'=>$page,'per_page'=>$per,'total_filtered'=>$total,'last_page'=>max(1,(int)ceil($total/$per))]);
    }
    public function showRow(CatalogImportPreview $preview,int $import,int $row) {
        $this->batch($import); $built=$preview->build($import); $selected=null;
        foreach ($built['rows'] as $item) if ($item['id']===$row) { $selected=$item; break; }
        abort_unless($selected,404);
        $events=DB::table('catalog_import_stock_proposals')->where('catalog_import_row_id',$row)->orderByDesc('id')
            ->select('id','branch_id','user_id','quantity_units','note','created_at')->get();
        $selected['proposals']=$events->map(function ($event) {
            foreach (['id','branch_id','user_id','quantity_units'] as $field) if ($event->$field!==null) $event->$field=(int)$event->$field;
            return $event;
        });
        return response()->json(['batch'=>$built['batch'],'collation'=>$built['collation'],'row'=>$selected]);
    }
    public function reports(Request $request,int $import) {
        $this->batch($import);
        abort_unless(Schema::hasTable('catalog_import_reports'),503,'La migración de reportes aún no está aplicada.');
        $data=$request->validate(['page'=>'sometimes|integer|min:1|max:10000','per_page'=>'sometimes|integer|min:1|max:100']);
        $page=DB::table('catalog_import_reports')->where('catalog_import_id',$import)->orderByDesc('id')
            ->paginate((int)($data['per_page'] ?? 25),['id','catalog_import_id','user_id','catalog_sha256','result_sha256','collation_name','collation_verified','summary','created_at'],'page',(int)($data['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($row) {
            foreach (['id','catalog_import_id','user_id'] as $field) if ($row->$field!==null) $row->$field=(int)$row->$field;
            $row->collation_verified=(bool)$row->collation_verified;
            $row->summary=json_decode($row->summary,true,512,JSON_THROW_ON_ERROR);
            return $row;
        }));
        return response()->json($page);
    }
    public function saveReport(Request $request,CatalogImportReport $reports,int $import) {
        $this->batch($import);
        abort_unless(Schema::hasTable('catalog_import_reports'),503,'La migración de reportes aún no está aplicada.');
        $result=$reports->create($import,$request->user()->id);
        return response()->json($result,$result['reused'] ? 200 : 201);
    }
    public function propose(Request $request,int $import,int $row,int $branch) {
        $this->batch($import);
        abort_unless(DB::table('branches')->where('id',$branch)->exists(),404);
        $data=$request->validate(['quantity_units'=>['present','nullable',function ($attribute,$value,$fail) {
            if (!is_int($value) || $value<0 || $value>4294967295) $fail('Debe ser un entero JSON no negativo o null.');
        }], 'note'=>['required','string','max:255',\App\Support\TextInput::plain()],'mode'=>'prohibited','approved'=>'prohibited']);
        $result=DB::transaction(function () use ($request,$import,$row,$branch,$data) {
            $source=DB::table('catalog_import_rows')->where('catalog_import_id',$import)->where('id',$row)->lockForUpdate()->first();
            abort_unless($source,404);
            $previous=DB::table('catalog_import_stock_proposals')->where('catalog_import_row_id',$row)->where('branch_id',$branch)->orderByDesc('id')->first();
            $quantity=$data['quantity_units'];
            if ($previous && (int)$previous->user_id===(int)$request->user()->id && ($previous->quantity_units === null ? null : (int)$previous->quantity_units)===$quantity && $previous->note===$data['note'])
                return ['id'=>(int)$previous->id,'reused'=>true];
            $id=DB::table('catalog_import_stock_proposals')->insertGetId(['catalog_import_row_id'=>$row,'branch_id'=>$branch,
                'user_id'=>$request->user()->id,'quantity_units'=>$quantity,'note'=>$data['note'],'created_at'=>now()]);
            return ['id'=>$id,'reused'=>false];
        },3);
        return response()->json($result+['status'=>'pending_review'],$result['reused'] ? 200 : 201);
    }
    public function confirm(int $import) {
        $this->batch($import);
        return response()->json(['message'=>'La carga al catálogo está deshabilitada; conciliación y política pendientes.'],409);
    }
}

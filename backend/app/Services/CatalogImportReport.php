<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;

class CatalogImportReport {
    public function create(int $import, ?int $user): array {
        $preview=app(CatalogImportPreview::class)->build($import);
        return DB::transaction(function () use ($preview,$import,$user) {
            $batch=DB::table('catalog_imports')->where('id',$import)->lockForUpdate()->first(); abort_unless($batch,404);
            $previous=DB::table('catalog_import_reports')->where('catalog_import_id',$import)->where('user_id',$user)->orderByDesc('id')->first();
            if ($previous && $previous->catalog_sha256===$preview['catalog_sha256'] && $previous->result_sha256===$preview['result_sha256']
                && $previous->collation_name===$preview['collation']['name'] && (bool)$previous->collation_verified===$preview['collation']['verified'])
                return ['id'=>(int)$previous->id,'reused'=>true,'status'=>'preview'];
            $id=DB::table('catalog_import_reports')->insertGetId(['catalog_import_id'=>$import,'user_id'=>$user,
                'catalog_sha256'=>$preview['catalog_sha256'],'result_sha256'=>$preview['result_sha256'],
                'collation_name'=>$preview['collation']['name'],'collation_verified'=>$preview['collation']['verified'],
                'summary'=>json_encode($preview['summary'],JSON_THROW_ON_ERROR),'created_at'=>now()]);
            return ['id'=>$id,'reused'=>false,'status'=>'preview'];
        },3);
    }
}

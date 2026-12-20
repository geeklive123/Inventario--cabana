<?php
namespace App\Services;

use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Symfony\Component\Process\Process;

class CatalogImportSource {
    private function canonical($value) {
        if (!is_array($value)) return $value;
        if (!array_is_list($value)) ksort($value);
        foreach ($value as $key=>$part) $value[$key]=$this->canonical($part);
        return $value;
    }
    private function reused(object $batch,array $rows): array {
        $stored=DB::table('catalog_import_rows')->where('catalog_import_id',$batch->id)->orderBy('source_row')->get();
        if ($stored->count()!==count($rows)) throw ValidationException::withMessages(['source'=>'El lote guardado está incompleto; no se reutilizó.']);
        foreach ($rows as $i=>$source) {
            $row=$stored[$i];
            $raw=$this->canonical(json_decode($row->raw,true,512,JSON_THROW_ON_ERROR|JSON_BIGINT_AS_STRING));
            $original=$this->canonical(json_decode($source['raw'],true,512,JSON_THROW_ON_ERROR|JSON_BIGINT_AS_STRING));
            $issues=$this->canonical(json_decode($row->issues,true,512,JSON_THROW_ON_ERROR));
            $originalIssues=$this->canonical(json_decode($source['issues'],true,512,JSON_THROW_ON_ERROR));
            if ((int)$row->source_row!==$source['source_row'] || $row->sku!==$source['sku'] || $raw!==$original || $issues!==$originalIssues)
                throw ValidationException::withMessages(['source'=>'El lote guardado difiere de la fuente; no se reutilizó.']);
        }
        return ['id'=>(int)$batch->id,'reused'=>true,'status'=>$batch->status,'rows'=>count($rows)];
    }
    public function verify(string $source,string $staging): array {
        $process=new Process([config('catalog_import.python'),base_path('tools/verificar_catalogo_fuente.py'),$source,$staging],base_path());
        $process->setTimeout(120);
        try { $process->run(); } catch (\Throwable $e) { abort(503,'No se pudo iniciar el verificador Python con openpyxl.'); }
        $result=json_decode($process->getOutput(),true);
        if (!$process->isSuccessful() || !is_array($result) || !($result['ok'] ?? false)) {
            if (is_array($result) && isset($result['error'])) throw ValidationException::withMessages(['source'=>(string)$result['error']]);
            abort(503,'No se pudo verificar el Excel; configure Python con openpyxl.');
        }
        return $result;
    }
    public function stage(?int $user): array {
        $source=(string)config('catalog_import.source'); $staging=(string)config('catalog_import.staging');
        $proof=$this->verify($source,$staging);
        if (!isset($proof['source_sha256'],$proof['staging_sha256'],$proof['rows']) || !preg_match('/\A[a-f0-9]{64}\z/D',$proof['source_sha256'])
            || !preg_match('/\A[a-f0-9]{64}\z/D',$proof['staging_sha256']) || !is_int($proof['rows']) || $proof['rows']<1 || $proof['rows']>10000)
            throw ValidationException::withMessages(['source'=>'Resultado de verificación inválido o lote vacío.']);
        if (hash_file('sha256',$source)!==$proof['source_sha256'] || hash_file('sha256',$staging)!==$proof['staging_sha256'])
            throw ValidationException::withMessages(['source'=>'Los archivos cambiaron durante la revisión.']);
        try {
            $db=new \SQLite3($staging,SQLITE3_OPEN_READONLY); $db->enableExceptions(true);
            try {
                $rows=[]; $result=$db->query('SELECT source_row, sku, raw_json, issues_json FROM staging_rows ORDER BY source_row');
                while ($row=$result->fetchArray(SQLITE3_ASSOC)) {
                    $raw=json_decode($row['raw_json'],true,512,JSON_THROW_ON_ERROR|JSON_BIGINT_AS_STRING);
                    $issues=json_decode($row['issues_json'],true,512,JSON_THROW_ON_ERROR);
                    if (!is_array($raw) || !is_array($issues) || !is_string($row['sku']) || (int)$row['source_row']<1) throw new \RuntimeException('Fila temporal inválida.');
                    $rows[]=['source_row'=>(int)$row['source_row'],'sku'=>$row['sku'],'raw'=>$row['raw_json'],'issues'=>$row['issues_json']];
                    if (count($rows)>10000) throw new \RuntimeException('El lote supera 10000 filas.');
                }
            } finally { $db->close(); }
        } catch (\Throwable $e) { throw ValidationException::withMessages(['source'=>'No se pudo leer la zona temporal verificada.']); }
        if (count($rows)!==$proof['rows'] || hash_file('sha256',$source)!==$proof['source_sha256'] || hash_file('sha256',$staging)!==$proof['staging_sha256'])
            throw ValidationException::withMessages(['source'=>'Los archivos cambiaron durante la preparación.']);
        $find=fn()=>DB::table('catalog_imports')->where('source_sha256',$proof['source_sha256'])->where('staging_sha256',$proof['staging_sha256'])->first();
        if ($existing=$find()) return $this->reused($existing,$rows);
        try {
            $id=DB::transaction(function () use ($user,$source,$proof,$rows) {
                $id=DB::table('catalog_imports')->insertGetId(['source_name'=>basename($source),'source_sha256'=>$proof['source_sha256'],
                    'staging_sha256'=>$proof['staging_sha256'],'created_by'=>$user,'status'=>'review','created_at'=>now()]);
                foreach (array_chunk($rows,250) as $chunk) {
                    foreach ($chunk as &$row) $row['catalog_import_id']=$id;
                    unset($row); DB::table('catalog_import_rows')->insert($chunk);
                }
                return $id;
            },3);
        } catch (QueryException $e) {
            if ((string)($e->errorInfo[0] ?? '')==='23000' && ($existing=$find()))
                return $this->reused($existing,$rows);
            throw $e;
        }
        return ['id'=>$id,'reused'=>false,'status'=>'review','rows'=>count($rows)];
    }
}

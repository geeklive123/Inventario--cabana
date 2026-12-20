<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;

class CatalogImportPreview {
    private function weights(array $values): array {
        if (DB::getDriverName() !== 'mysql') {
            return [array_map(fn($value)=>mb_strtolower(rtrim($value,' '),'UTF-8'),$values),false,'aproximación SQLite; no valida colación MariaDB'];
        }
        $column=DB::selectOne("SELECT COLLATION_NAME AS name, CHARACTER_SET_NAME AS charset FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='products' AND COLUMN_NAME='sku'");
        $collation=$column->name ?? ''; $charset=$column->charset ?? '';
        if (!preg_match('/\A[a-zA-Z0-9_]+\z/D',$collation) || !preg_match('/\A[a-zA-Z0-9_]+\z/D',$charset))
            throw new \RuntimeException('No se pudo determinar la colación real del SKU.');
        $result=[];
        foreach (array_chunk($values,128,true) as $chunk) {
            $parts=[]; $bindings=[];
            foreach ($chunk as $index=>$value) {
                $parts[]="SELECT ? AS row_index, HEX(WEIGHT_STRING(RTRIM(CONVERT(? USING $charset)) COLLATE $collation)) AS weight";
                $bindings[]=$index; $bindings[]=$value;
            }
            foreach (DB::select(implode(' UNION ALL ',$parts),$bindings) as $item) $result[(int)$item->row_index]=$item->weight;
        }
        ksort($result); return [array_values($result),true,$collation];
    }
    private function cents($value): ?int {
        if (is_bool($value) || (!is_string($value) && !is_int($value) && !is_float($value))) return null;
        $text=(string)$value;
        if (!preg_match('/\A(\d+)(?:\.(\d{1,2}))?\z/D',$text,$m)) return null;
        $whole=ltrim($m[1],'0'); $whole=$whole === '' ? '0' : $whole;
        if (strlen($whole)>10) return null;
        $amount=(int)$whole*100+(int)str_pad($m[2] ?? '',2,'0');
        return $amount<=100000000000 ? $amount : null;
    }
    private function review(array $raw, ?object $match): array {
        $price=[]; $parsed=[];
        foreach (['PRECIO_PUBLICO_BS'=>'retail_cents','PRECIO_MAYORISTA_BS'=>'wholesale_cents'] as $field=>$destination) {
            $value=$raw[$field] ?? null; $parsed[$destination]=$this->cents($value);
            if ($parsed[$destination]===null) $price[]='precio_invalido:'.$field;
            elseif ($parsed[$destination]===0) $price[]='precio_cero:'.$field;
            if ($match && $parsed[$destination]!==null && (int)$match->$destination!==$parsed[$destination]) $price[]='precio_distinto:'.$field;
        }
        if (isset($raw['COSTO_COMPRA_BS']) && $raw['COSTO_COMPRA_BS']!=='') {
            $cost=$this->cents($raw['COSTO_COMPRA_BS']);
            if ($cost===null) $price[]='costo_invalido';
            elseif ($match && $match->cost_cents !== null && (int)$match->cost_cents!==$cost) $price[]='costo_distinto_catalogo';
            $price[]='costo_unidad_y_moneda_por_confirmar';
        }
        foreach (['PRECIO_VIP_BS','PRECIO_OFERTA_BS (Opcional)'] as $field)
            if (isset($raw[$field]) && $raw[$field]!=='' && $raw[$field]!==0 && $raw[$field]!=='0') $price[]='precio_sin_destino:'.$field;
        $presentations=[]; $enabled=[];
        foreach (['VENTA_UNIDAD (SI/NO)','VENTA_DOCENA (SI/NO)','VENTA_CAJA (SI/NO)'] as $field) {
            $value=mb_strtoupper(trim((string)($raw[$field] ?? '')),'UTF-8');
            if (!in_array($value,['SI','NO'],true)) $presentations[]='presentacion_invalida:'.$field;
            $enabled[$field]=$value==='SI';
        }
        $factor=$raw['UNIDADES_POR_CAJA'] ?? null;
        if ($enabled['VENTA_CAJA (SI/NO)'] && (!is_int($factor) || $factor<1 || $factor>100000)) $presentations[]='equivalencia_caja_invalida';
        if (!in_array(true,$enabled,true)) $presentations[]='sin_presentacion_habilitada';
        if ($enabled['VENTA_CAJA (SI/NO)'] || $enabled['VENTA_DOCENA (SI/NO)']) $presentations[]='precio_presentacion_por_confirmar';
        if ($match) {
            foreach (['VENTA_UNIDAD (SI/NO)'=>'sell_unit','VENTA_DOCENA (SI/NO)'=>'sell_dozen','VENTA_CAJA (SI/NO)'=>'sell_box'] as $field=>$destination)
                if ($enabled[$field] !== (bool)$match->$destination) $presentations[]='presentacion_distinta:'.$field;
            if ($enabled['VENTA_CAJA (SI/NO)'] && (int)$factor !== (int)$match->units_per_box) $presentations[]='equivalencia_caja_distinta';
        }
        $images=[]; $urls=trim((string)($raw['URL_IMAGENES (Comas)'] ?? ''));
        if ($urls==='') $images[]='sin_imagen';
        else {
            $images[]='acceso_imagen_no_verificado';
            $parts=array_map('trim',explode(',',$urls));
            if (count($parts)>10) $images[]='demasiadas_imagenes';
            foreach ($parts as $url) if (!filter_var($url,FILTER_VALIDATE_URL) || !in_array(strtolower((string)parse_url($url,PHP_URL_SCHEME)),['http','https'],true)) { $images[]='url_imagen_invalida'; break; }
        }
        if ($match) {
            $current=$match->image_urls === null ? [] : json_decode($match->image_urls,true,512,JSON_THROW_ON_ERROR);
            if (($urls==='' ? [] : array_map('trim',explode(',',$urls))) !== $current) $images[]='imagenes_distintas_catalogo';
        }
        $text=(string)($raw['STOCK_POR_SUCURSAL'] ?? ''); $candidates=[]; $stockIssues=['stock_sucursal_pendiente'];
        if (preg_match('/\A\s*([^:;,|]+):\s*(\d+)\s*u\.?\s*\z/iu',$text,$m)) {
            $quantity=ltrim($m[2],'0'); $quantity=$quantity==='' ? '0' : $quantity;
            $candidates[]=['source_branch'=>trim($m[1]),'quantity_text'=>$quantity];
        }
        if (!$candidates) $stockIssues[]='sucursal_sin_identificar';
        $total=$raw['STOCK_TOTAL_UNIDADES'] ?? null;
        if ((!is_int($total) && !is_string($total)) || !preg_match('/\A\d+\z/D',(string)$total)) $stockIssues[]='stock_total_invalido_o_desconocido';
        else {
            $totalText=ltrim((string)$total,'0'); $totalText=$totalText==='' ? '0' : $totalText;
            if ($candidates && $candidates[0]['quantity_text']!==$totalText) $stockIssues[]='desglose_distinto_total';
        }
        if ($candidates && (strlen($candidates[0]['quantity_text'])>10 || (strlen($candidates[0]['quantity_text'])===10 && strcmp($candidates[0]['quantity_text'],'4294967295')>0))) $stockIssues[]='stock_fuera_de_rango';
        return ['prices'=>['issues'=>array_values(array_unique($price)), 'public'=>$raw['PRECIO_PUBLICO_BS'] ?? null,
                'wholesale'=>$raw['PRECIO_MAYORISTA_BS'] ?? null,'cost'=>$raw['COSTO_COMPRA_BS'] ?? null,
                'vip'=>$raw['PRECIO_VIP_BS'] ?? null,'offer'=>$raw['PRECIO_OFERTA_BS (Opcional)'] ?? null],
            'presentations'=>['issues'=>$presentations,'unit'=>$enabled['VENTA_UNIDAD (SI/NO)'],'dozen'=>$enabled['VENTA_DOCENA (SI/NO)'],
                'box'=>$enabled['VENTA_CAJA (SI/NO)'],'units_per_box'=>$factor],
            'images'=>['issues'=>$images,'raw'=>$urls],
            'stock'=>['issues'=>$stockIssues,'raw'=>$text,'total'=>$total,'candidates'=>$candidates]];
    }
    public function build(int $import): array {
        $batch=DB::table('catalog_imports')->where('id',$import)->first(); abort_unless($batch,404);
        $rows=DB::table('catalog_import_rows')->where('catalog_import_id',$import)->orderBy('source_row')->get();
        $products=DB::table('products')->select('id','sku','name','factory_code','description','category','brand','active','image_urls','cost_cents','retail_cents','wholesale_cents','sell_unit','sell_dozen','sell_box','units_per_box')->orderBy('id')->get();
        $values=[];
        foreach ($rows as $row) { $sku=(string)$row->sku; $values[]=$sku; $values[]=trim($sku,' '); }
        foreach ($products as $product) { $values[]=$product->sku; $values[]=trim($product->sku,' '); }
        [$weights,$verified,$collation]=$this->weights($values);
        $sourceGroups=[]; $softGroups=[]; $targets=[]; $softTargets=[]; $sourceRefs=[]; $targetRefs=[]; $cursor=0;
        foreach ($rows as $index=>$row) {
            $key=$weights[$cursor++]; $soft=$weights[$cursor++]; $sourceGroups[$key][]=$index; $softGroups[$soft][]=$index;
            $raw=json_decode($row->raw,true,512,JSON_THROW_ON_ERROR|JSON_BIGINT_AS_STRING); $ref=$raw['CODIGO_FABRICA (Opcional)'] ?? null;
            if ($ref!==null && (string)$ref!=='') $sourceRefs[(string)$ref][]=$index;
        }
        foreach ($products as $product) {
            $key=$weights[$cursor++]; $soft=$weights[$cursor++]; $targets[$key][]=$product; $softTargets[$soft][]=$product;
            if ($product->factory_code!==null && $product->factory_code!=='') $targetRefs[$product->factory_code][]=$product;
        }
        $cursor=0; $result=[]; $summary=['rows'=>count($rows),'new'=>0,'exact_match'=>0,'conflict'=>0,'code_review'=>0,'price_review'=>0,'presentation_review'=>0,'image_review'=>0,'stock_pending'=>0];
        foreach ($rows as $index=>$row) {
            $key=$weights[$cursor++]; $soft=$weights[$cursor++]; $sku=(string)$row->sku;
            $raw=json_decode($row->raw,true,512,JSON_THROW_ON_ERROR|JSON_BIGINT_AS_STRING);
            $issues=json_decode($row->issues,true,512,JSON_THROW_ON_ERROR); $conflicts=[]; $matches=[]; $exact=null; $codeWarnings=[];
            foreach ($targets[$key] ?? [] as $p) { $relation=$p->sku === $sku ? 'exact' : 'collation'; if ($relation==='exact') $exact=$p; else $conflicts[]='colision_colacion_catalogo'; $matches[$p->id]=['id'=>(int)$p->id,'sku'=>$p->sku,'name'=>$p->name,'factory_code'=>$p->factory_code,'retail_cents'=>(int)$p->retail_cents,'wholesale_cents'=>(int)$p->wholesale_cents,'relation'=>$relation]; }
            foreach ($softTargets[$soft] ?? [] as $p) if (!isset($matches[$p->id])) { $matches[$p->id]=['id'=>(int)$p->id,'sku'=>$p->sku,'name'=>$p->name,'factory_code'=>$p->factory_code,'retail_cents'=>(int)$p->retail_cents,'wholesale_cents'=>(int)$p->wholesale_cents,'relation'=>'possible_spaces']; $conflicts[]='posible_conflicto_espacios_catalogo'; }
            $sourceConflicts=[];
            foreach ($softGroups[$soft] ?? [] as $other) if ($other!==$index) {
                $otherSku=(string)$rows[$other]->sku;
                $conflicts[]=$otherSku===$sku ? 'sku_duplicado_origen' : (in_array($other,$sourceGroups[$key] ?? [],true) ? 'colision_colacion_origen' : 'posible_conflicto_espacios_origen');
                if (count($sourceConflicts)<50) $sourceConflicts[]=(int)$rows[$other]->source_row;
            }
            if (in_array('sku_no_texto_o_formula_revisar_ceros',$issues,true)) $conflicts[]='sku_no_texto_o_formula';
            if (in_array('formula_sin_evaluar',$issues,true)) $conflicts[]='formula_sin_evaluar';
            if (in_array('sku_espacios_revisar',$issues,true)) $conflicts[]='sku_espacios_revisar';
            if (in_array('nombre_vacio',$issues,true)) $conflicts[]='nombre_vacio';
            if (mb_strlen($sku,'UTF-8')>255) $conflicts[]='sku_demasiado_largo';
            if (mb_strlen((string)($raw['NOMBRE_PRODUCTO'] ?? ''),'UTF-8')>255) $conflicts[]='nombre_demasiado_largo';
            if ($exact && (string)($raw['NOMBRE_PRODUCTO'] ?? '') !== $exact->name) $conflicts[]='nombre_distinto_catalogo';
            if ($exact) {
                foreach (['DESCRIPCION (Opcional)'=>'description','CATEGORIA'=>'category','MARCA'=>'brand'] as $field=>$destination) {
                    $from=$raw[$field] ?? null; $current=$exact->$destination;
                    if (($from===null || $from==='' ? null : (string)$from) !== ($current===null || $current==='' ? null : (string)$current)) $conflicts[]='campo_distinto:'.$field;
                }
                $status=mb_strtolower(trim((string)($raw['ESTADO'] ?? '')),'UTF-8');
                if ($status!=='' && !in_array($status,['activo','inactivo'],true)) $conflicts[]='estado_desconocido';
                elseif ($status!=='' && ($status==='activo') !== (bool)$exact->active) $conflicts[]='estado_distinto_catalogo';
            } elseif (isset($raw['ESTADO']) && $raw['ESTADO']!=='' && !in_array(mb_strtolower(trim((string)$raw['ESTADO']),'UTF-8'),['activo','inactivo'],true)) $conflicts[]='estado_desconocido';
            $ref=$raw['CODIGO_FABRICA (Opcional)'] ?? null;
            if ($ref!==null && $ref!=='' && !is_string($ref)) $codeWarnings[]='referencia_no_texto_revisar_ceros';
            $ref=$ref===null || (string)$ref==='' ? null : (string)$ref; $relatedRows=[]; $relatedProducts=[];
            if ($exact && $ref !== ($exact->factory_code === '' ? null : $exact->factory_code)) $conflicts[]='referencia_fabrica_distinta';
            if ($ref!==null) {
                foreach ($sourceRefs[$ref] ?? [] as $other) if ($other!==$index && (string)$rows[$other]->sku!==$sku) { $codeWarnings[]='referencia_compartida_en_origen'; if(count($relatedRows)<50) $relatedRows[]=(int)$rows[$other]->source_row; }
                foreach ($targetRefs[$ref] ?? [] as $p) if ($p->sku!==$sku) { $codeWarnings[]='referencia_compartida_en_catalogo'; if(count($relatedProducts)<50) $relatedProducts[]=['id'=>(int)$p->id,'sku'=>$p->sku]; }
            }
            $review=$this->review($raw,$exact);
            foreach ($review['prices']['issues'] as $issue)
                if (str_starts_with($issue,'precio_distinto:') || str_starts_with($issue,'precio_invalido:') || in_array($issue,['costo_invalido','costo_distinto_catalogo'],true)) $conflicts[]=$issue;
            foreach ($review['presentations']['issues'] as $issue)
                if (str_starts_with($issue,'presentacion_distinta:') || str_starts_with($issue,'presentacion_invalida:')
                    || in_array($issue,['equivalencia_caja_distinta','equivalencia_caja_invalida','sin_presentacion_habilitada'],true)) $conflicts[]=$issue;
            if (in_array('url_imagen_invalida',$review['images']['issues'],true) || in_array('demasiadas_imagenes',$review['images']['issues'],true)) $conflicts[]='imagenes_invalidas';
            if (in_array('imagenes_distintas_catalogo',$review['images']['issues'],true)) $conflicts[]='imagenes_distintas_catalogo';
            $classification=$conflicts ? 'conflict' : ($exact ? 'exact_match' : 'new');
            $summary[$classification]++; if ($codeWarnings) $summary['code_review']++;
            foreach (['prices'=>'price_review','presentations'=>'presentation_review','images'=>'image_review','stock'=>'stock_pending'] as $keyName=>$countName)
                if ($review[$keyName]['issues']) $summary[$countName]++;
            $result[]=['id'=>(int)$row->id,'source_row'=>(int)$row->source_row,'sku'=>$sku,'classification'=>$classification,
                'matches'=>array_values($matches),'conflicts'=>array_values(array_unique($conflicts)),'code_warnings'=>array_values(array_unique($codeWarnings)),
                'code_related_source_rows'=>$relatedRows,'code_related_products'=>$relatedProducts,'source_conflict_rows'=>$sourceConflicts,
                'source_conflict_count'=>max(0,count($softGroups[$soft] ?? [])-1),'source_issues'=>$issues,'review'=>$review,'raw'=>$raw];
        }
        $catalogHash=hash('sha256',json_encode($products->all(),JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_PRESERVE_ZERO_FRACTION));
        $resultHash=hash('sha256',json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_PRESERVE_ZERO_FRACTION));
        return ['batch'=>['id'=>(int)$batch->id,'source_name'=>$batch->source_name,'source_sha256'=>$batch->source_sha256,
            'staging_sha256'=>$batch->staging_sha256,'status'=>$batch->status,'created_by'=>$batch->created_by === null ? null : (int)$batch->created_by,'created_at'=>$batch->created_at],
            'collation'=>['name'=>$collation,'verified'=>$verified],'catalog_sha256'=>$catalogHash,'result_sha256'=>$resultHash,'summary'=>$summary,'rows'=>$result];
    }
}

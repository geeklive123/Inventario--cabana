<?php
namespace Tests\Feature;

use App\Models\User;
use App\Services\CatalogImportSource;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class CatalogImportTest extends TestCase {
    use RefreshDatabase;
    private array $paths=[];
    private function raw($sku,string $name,array $changes=[]): array {
        return array_replace(['SKU (Obligatorio)'=>$sku,'CODIGO_FABRICA (Opcional)'=>'','NOMBRE_PRODUCTO'=>$name,
            'COSTO_COMPRA_BS'=>3,'PRECIO_PUBLICO_BS'=>10,'PRECIO_MAYORISTA_BS'=>8,'UNIDADES_POR_CAJA'=>null,
            'VENTA_CAJA (SI/NO)'=>'NO','VENTA_DOCENA (SI/NO)'=>'NO','VENTA_UNIDAD (SI/NO)'=>'SI',
            'URL_IMAGENES (Comas)'=>'https://example.test/foto.png','STOCK_TOTAL_UNIDADES'=>0,'STOCK_POR_SUCURSAL'=>'Sin stock fisico (0 u.)'],$changes);
    }
    private function prepareFixtures(): array {
        $source=tempnam(sys_get_temp_dir(),'mj-source-'); $stage=tempnam(sys_get_temp_dir(),'mj-stage-'); $this->paths=[$source,$stage];
        file_put_contents($source,'archivo ficticio de prueba');
        $db=new \SQLite3($stage); $db->exec('CREATE TABLE staging_rows (source_row INTEGER PRIMARY KEY, sku TEXT NOT NULL, raw_json TEXT NOT NULL, issues_json TEXT NOT NULL)');
        $rows=[
            ['EXACT',$this->raw('EXACT','Exacto',['CODIGO_FABRICA (Opcional)'=>'REFEX']),[]],
            ['NUEVO',$this->raw('NUEVO','Nuevo',['CODIGO_FABRICA (Opcional)'=>'REPETIDA','STOCK_POR_SUCURSAL'=>'Sucursal Central: 5 u.']),[]],
            ['abc',$this->raw('abc','Nombre'),[]],
            [' SPACE',$this->raw(' SPACE','Espacio'),['sku_espacios_revisar']],
            ['SPACE',$this->raw('SPACE','Otro'),[]],
            ['123',$this->raw(123,'Numérico'),['sku_no_texto_o_formula_revisar_ceros']],
            ['ERR',$this->raw('ERR','Error',['PRECIO_PUBLICO_BS'=>'malo','VENTA_CAJA (SI/NO)'=>'SI','UNIDADES_POR_CAJA'=>0,'URL_IMAGENES (Comas)'=>'file:///tmp/no']),[]],
        ];
        $stmt=$db->prepare('INSERT INTO staging_rows VALUES (:row,:sku,:raw,:issues)');
        foreach ($rows as $i=>[$sku,$raw,$issues]) {
            $stmt->bindValue(':row',$i+2,SQLITE3_INTEGER); $stmt->bindValue(':sku',$sku,SQLITE3_TEXT);
            $stmt->bindValue(':raw',json_encode($raw,JSON_UNESCAPED_UNICODE),SQLITE3_TEXT); $stmt->bindValue(':issues',json_encode($issues),SQLITE3_TEXT); $stmt->execute();
        }
        $db->close();
        config(['catalog_import.source'=>$source,'catalog_import.staging'=>$stage]);
        $proof=['source_sha256'=>hash_file('sha256',$source),'staging_sha256'=>hash_file('sha256',$stage),'rows'=>count($rows)];
        $this->app->instance(CatalogImportSource::class,new class($proof) extends CatalogImportSource {
            public function __construct(private array $proof) {}
            public function verify(string $source,string $staging): array { return $this->proof; }
        });
        return [$source,$stage];
    }
    protected function tearDown(): void {
        foreach ($this->paths as $path) if (is_file($path)) unlink($path);
        parent::tearDown();
    }
    public function test_stages_repeatedly_previews_conflicts_and_never_imports_products(): void {
        [$source,$stage]=$this->prepareFixtures(); $sourceHash=hash_file('sha256',$source); $stageHash=hash_file('sha256',$stage);
        $admin=User::factory()->create(['role'=>'admin']); $cashier=User::factory()->create(['role'=>'cashier']);
        DB::table('products')->insert(['sku'=>'EXACT','name'=>'Exacto','factory_code'=>'REFEX','retail_cents'=>1000,'wholesale_cents'=>800,'image_urls'=>json_encode(['https://example.test/foto.png'])]);
        DB::table('products')->insert(['sku'=>'ABC','name'=>'Catálogo','factory_code'=>'REPETIDA','retail_cents'=>1000,'wholesale_cents'=>800]);
        $this->getJson('/api/admin/catalog-imports')->assertUnauthorized();
        $this->actingAs($cashier)->postJson('/api/admin/catalog-imports')->assertForbidden();
        $created=$this->actingAs($admin)->postJson('/api/admin/catalog-imports')->assertCreated()->assertJsonPath('rows',7)->assertJsonPath('reused',false);
        $id=$created->json('id');
        $this->postJson('/api/admin/catalog-imports')->assertOk()->assertJsonPath('id',$id)->assertJsonPath('reused',true);
        $preview=$this->getJson("/api/admin/catalog-imports/$id/preview?per_page=20")->assertOk()
            ->assertJsonPath('collation.verified',false)->assertJsonPath('summary.rows',7)->assertJsonPath('summary.new',1)
            ->assertJsonPath('summary.exact_match',1)->assertJsonPath('summary.conflict',5)->assertJsonPath('summary.code_review',1)->assertJsonPath('summary.stock_pending',7);
        $data=collect($preview->json('data'))->keyBy('sku');
        $this->assertSame('exact_match',$data['EXACT']['classification']);
        $this->assertSame('collation',$data['abc']['matches'][0]['relation']);
        $this->assertContains('colision_colacion_catalogo',$data['abc']['conflicts']);
        $this->assertContains('posible_conflicto_espacios_origen',$data['SPACE']['conflicts']);
        $this->assertContains('sku_no_texto_o_formula',$data['123']['conflicts']);
        $this->assertContains('precio_invalido:PRECIO_PUBLICO_BS',$data['ERR']['conflicts']);
        $this->assertContains('equivalencia_caja_invalida',$data['ERR']['conflicts']);
        $this->assertContains('imagenes_invalidas',$data['ERR']['conflicts']);
        $this->assertSame('Sucursal Central',$data['NUEVO']['review']['stock']['candidates'][0]['source_branch']);
        $this->assertSame('5',$data['NUEVO']['review']['stock']['candidates'][0]['quantity_text']);
        $this->assertSame('ABC',$data['NUEVO']['code_related_products'][0]['sku']);
        $this->assertContains('desglose_distinto_total',$data['NUEVO']['review']['stock']['issues']);
        $this->assertContains('sucursal_sin_identificar',$data['EXACT']['review']['stock']['issues']);
        $this->getJson("/api/admin/catalog-imports/$id/preview?classification=conflict")->assertJsonPath('total_filtered',5);
        $saved=$this->postJson("/api/admin/catalog-imports/$id/reports")->assertCreated()->assertJsonPath('status','preview')->json('id');
        $this->postJson("/api/admin/catalog-imports/$id/reports")->assertOk()->assertJsonPath('id',$saved)->assertJsonPath('reused',true);
        $this->postJson("/api/admin/catalog-imports/$id/confirm")->assertStatus(409);
        $this->assertDatabaseCount('catalog_imports',1); $this->assertDatabaseCount('catalog_import_rows',7);
        $this->assertDatabaseCount('products',2); $this->assertDatabaseCount('stocks',0);
        DB::table('products')->where('sku','EXACT')->update(['name'=>'Distinto','retail_cents'=>1100]);
        $changed=collect($this->getJson("/api/admin/catalog-imports/$id/preview?per_page=20")->assertOk()->json('data'))->keyBy('sku');
        $this->assertSame('conflict',$changed['EXACT']['classification']);
        $this->assertContains('nombre_distinto_catalogo',$changed['EXACT']['conflicts']);
        $this->assertContains('precio_distinto:PRECIO_PUBLICO_BS',$changed['EXACT']['conflicts']);
        $this->postJson("/api/admin/catalog-imports/$id/reports")->assertCreated()->assertJsonPath('reused',false);
        $this->getJson("/api/admin/catalog-imports/$id/reports")->assertOk()->assertJsonPath('total',2)
            ->assertJsonPath('data.0.summary.conflict',6)->assertJsonPath('data.1.summary.conflict',5)->assertJsonPath('data.1.user_id',$admin->id);
        DB::table('catalog_import_rows')->where('catalog_import_id',$id)->where('sku','NUEVO')->update(['sku'=>'ALTERADO']);
        $this->postJson('/api/admin/catalog-imports')->assertUnprocessable();
        $this->assertDatabaseCount('catalog_imports',1);
        $this->assertSame($sourceHash,hash_file('sha256',$source)); $this->assertSame($stageHash,hash_file('sha256',$stage));
    }
    public function test_stock_proposals_are_append_only_review_only_and_authorized(): void {
        $this->prepareFixtures(); $admin=User::factory()->create(['role'=>'admin']); $cashier=User::factory()->create(['role'=>'cashier']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        $batch=$this->actingAs($admin)->postJson('/api/admin/catalog-imports')->assertCreated()->json('id');
        $row=DB::table('catalog_import_rows')->where('catalog_import_id',$batch)->where('sku','NUEVO')->value('id');
        $url="/api/admin/catalog-imports/$batch/rows/$row/stock-proposals/$branch";
        $this->putJson($url,['quantity_units'=>null,'note'=>'Sucursal por conciliar'])->assertCreated()->assertJsonPath('status','pending_review');
        $this->putJson($url,['quantity_units'=>null,'note'=>'Sucursal por conciliar'])->assertOk()->assertJsonPath('reused',true);
        $this->putJson($url,['quantity_units'=>0,'note'=>'Conteo por confirmar'])->assertCreated();
        $this->putJson($url,['quantity_units'=>-1,'note'=>'No'])->assertUnprocessable();
        $this->putJson($url,['quantity_units'=>1,'note'=>'No','mode'=>'unlimited'])->assertUnprocessable();
        $this->getJson("/api/admin/catalog-imports/$batch/rows/$row")->assertOk()->assertJsonCount(2,'row.proposals')
            ->assertJsonPath('row.proposals.0.quantity_units',0)->assertJsonPath('row.proposals.1.quantity_units',null);
        $this->assertDatabaseCount('catalog_import_stock_proposals',2); $this->assertDatabaseCount('stocks',0); $this->assertDatabaseCount('products',0);
        $this->actingAs($cashier)->putJson($url,['quantity_units'=>4,'note'=>'No'])->assertForbidden();
    }

    public function test_real_python_verifier_stages_a_fictitious_workbook(): void {
        $python = getenv('MUNDO_JUGUETE_IMPORT_PYTHON') ?: 'python';
        $check = new Process([$python, '-c', 'import openpyxl']);
        try { $check->run(); } catch (\Throwable $e) { $this->markTestSkipped('Python con openpyxl no está disponible.'); }
        if (! $check->isSuccessful()) $this->markTestSkipped('Python con openpyxl no está disponible.');
        $name = sys_get_temp_dir().DIRECTORY_SEPARATOR.'mj-ficticio-'.bin2hex(random_bytes(12));
        $source = $name.'.xlsx'; $staging = $name.'.sqlite'; $this->paths = [$source,$staging];
        $script = <<<'PY'
import sys, openpyxl
sys.path.insert(0, sys.argv[1])
from importar_prueba import REQUIRED, run
book=openpyxl.Workbook(); sheet=book.active; sheet.title='Diccionario_Maestro'; sheet.append(REQUIRED)
row=dict.fromkeys(REQUIRED,''); row.update({'SKU (Obligatorio)':'000A','NOMBRE_PRODUCTO':'Ficticio','PRECIO_PUBLICO_BS':10,'PRECIO_MAYORISTA_BS':8})
sheet.append([row[h] for h in REQUIRED]); book.save(sys.argv[2]); book.close(); run(sys.argv[2],sys.argv[3])
PY;
        $generate = new Process([$python,'-c',$script,base_path('tools'),$source,$staging]); $generate->mustRun();
        $hashes = [hash_file('sha256',$source),hash_file('sha256',$staging)];
        config(['catalog_import.python'=>$python,'catalog_import.source'=>$source,'catalog_import.staging'=>$staging]);
        $admin=User::factory()->create(['role'=>'admin']);
        $id=$this->actingAs($admin)->postJson('/api/admin/catalog-imports')->assertCreated()->assertJsonPath('rows',1)->json('id');
        $this->getJson("/api/admin/catalog-imports/$id/preview")->assertOk()->assertJsonPath('data.0.sku','000A')
            ->assertJsonPath('collation.verified',false)->assertJsonPath('summary.stock_pending',1);
        $this->postJson("/api/admin/catalog-imports/$id/reports")->assertCreated();
        $this->postJson("/api/admin/catalog-imports/$id/confirm")->assertStatus(409);
        $this->assertSame($hashes,[hash_file('sha256',$source),hash_file('sha256',$staging)]);
        $this->assertDatabaseCount('products',0); $this->assertDatabaseCount('stocks',0);
    }
}

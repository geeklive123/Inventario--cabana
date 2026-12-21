<?php
namespace Tests\Security;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class InputHardeningTest extends TestCase {
    use RefreshDatabase;

    // Attack: a hostile site frames the SPA (clickjacking) or a browser MIME-sniffs a response; no security headers are sent.
    public function test_spa_sends_anti_framing_and_nosniff_headers(): void {
        $this->withoutVite();
        $response=$this->get('/')->assertOk();
        $csp=(string)$response->headers->get('Content-Security-Policy');
        $this->assertTrue($response->headers->get('X-Frame-Options')==='DENY' || str_contains($csp,"frame-ancestors 'none'"),'Sin protección anti-clickjacking');
        $this->assertSame('nosniff',$response->headers->get('X-Content-Type-Options'));
        $this->assertNotEmpty($response->headers->get('Referrer-Policy'));
        $this->assertSame('nosniff',$this->getJson('/api/me')->headers->get('X-Content-Type-Options'));
    }

    // Attack: an admin stores a bidi override (U+202E) in a stock-mode reason, spoofing the audit trail text.
    public function test_stock_mode_reason_rejects_bidi_controls(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        DB::table('branch_user')->insert(['branch_id'=>$branch,'user_id'=>$admin->id]);
        $product=DB::table('products')->insertGetId(['sku'=>'000A','name'=>'Prueba','retail_cents'=>100,'wholesale_cents'=>80]);
        DB::table('stocks')->insert(['branch_id'=>$branch,'product_id'=>$product,'units'=>1,'mode'=>'controlled']);
        $this->actingAs($admin)->putJson("/api/branches/$branch/stocks/$product/mode",['mode'=>'unlimited','reason'=>"Ajuste \u{202E}0001 sB"])
            ->assertUnprocessable();
    }

    // Attack: a catalog-import stock proposal note carries control/bidi characters that are stored and shown to reviewers.
    public function test_catalog_proposal_note_rejects_control_characters(): void {
        $admin=User::factory()->create(['role'=>'admin']);
        $branch=DB::table('branches')->insertGetId(['name'=>'Prueba']);
        $import=DB::table('catalog_imports')->insertGetId(['source_name'=>'x.xlsx','source_sha256'=>str_repeat('a',64),'staging_sha256'=>str_repeat('b',64),'status'=>'review','created_at'=>now()]);
        $row=DB::table('catalog_import_rows')->insertGetId(['catalog_import_id'=>$import,'source_row'=>2,'sku'=>'A1','raw'=>'{}','issues'=>'[]']);
        $this->actingAs($admin)->putJson("/api/admin/catalog-imports/$import/rows/$row/stock-proposals/$branch",['quantity_units'=>1,'note'=>"Nota\u{202E}\u{0007}"])
            ->assertUnprocessable();
    }
}

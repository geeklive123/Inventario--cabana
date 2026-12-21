<?php
namespace Tests\Feature;

use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class BankDiagnosticTest extends TestCase {
    public function test_local_diagnostic_validates_without_disclosing_or_network(): void {
        Http::preventStrayRequests(); Http::fake();
        config(['baneco.base_url'=>'https://apimkt.baneco.com.bo/ApiGateway/', 'baneco.username'=>'usuario-ficticio',
            'baneco.password'=>'secreto-ficticio','baneco.aes_key'=>'clave-ficticia','baneco.account_credit'=>'cuenta-ficticia','baneco.branch_code'=>'A001']);
        \Illuminate\Support\Facades\Artisan::call('baneco:diagnostico');
        $output=\Illuminate\Support\Facades\Artisan::output();
        $this->assertStringContainsString('ambiente: producción',$output);
        foreach (['usuario-ficticio','secreto-ficticio','clave-ficticia','cuenta-ficticia'] as $secret) $this->assertStringNotContainsString($secret,$output);
        Http::assertNothingSent();
        $this->artisan('baneco:diagnostico',['--autenticar'=>true])->assertExitCode(1);
        Http::assertNothingSent();
    }
    public function test_rejects_urls_with_sensitive_query_or_untrusted_domain(): void {
        Http::preventStrayRequests(); Http::fake();
        config(['baneco.base_url'=>'https://apimkt.baneco.com.bo/ApiGateway/?secret=example']);
        $this->artisan('baneco:diagnostico')->expectsOutputToContain('no coincide exactamente')->assertExitCode(1);
        Http::assertNothingSent();
    }
}
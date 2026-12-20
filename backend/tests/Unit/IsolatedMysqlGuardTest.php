<?php
namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
require_once __DIR__.'/../mysql_concurrency/bootstrap.php';

class IsolatedMysqlGuardTest extends TestCase {
    public function test_requires_explicit_confirmation_and_rejects_other_visible_schemas(): void {
        foreach ([[['mysql'],null],[['mysql','mundo_juguete_dev'],'1'],[['mysql','otro_proyecto'],'1']] as [$schemas,$confirmation]) {
            try { \validateTestServerSchemas($schemas,$confirmation); $this->fail('Instancia compartida aceptada.'); }
            catch (\RuntimeException $exception) { $this->assertNotSame('',$exception->getMessage()); }
        }
        \validateTestServerSchemas(['mysql','information_schema','mundo_juguete_test_0123456789abcdef'],'1');
        $this->assertTrue(true);
    }
}

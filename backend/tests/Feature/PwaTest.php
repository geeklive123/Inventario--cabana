<?php
namespace Tests\Feature;

use Tests\TestCase;

class PwaTest extends TestCase {
    public function test_el_manifiesto_apunta_a_iconos_que_existen_con_su_tamano(): void {
        $manifest=json_decode(file_get_contents(public_path('manifest.webmanifest')),true);
        $this->assertSame('standalone',$manifest['display']);
        foreach ($manifest['icons'] as $icon) {
            $file=public_path(ltrim($icon['src'],'/'));
            $this->assertFileExists($file);
            [$w,$h]=getimagesize($file);
            $this->assertSame($icon['sizes'],$w.'x'.$h);
        }
    }

    public function test_el_service_worker_no_guarda_datos_del_negocio(): void {
        $sw=file_get_contents(public_path('sw.js'));
        $this->assertStringNotContainsString('/api',$sw);
        $this->assertStringNotContainsString('/media',$sw);
        $this->assertFileExists(public_path('offline.html'));
    }
}

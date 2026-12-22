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

    public function test_los_accesos_directos_llevan_a_pantallas_que_existen(): void {
        $manifest=json_decode(file_get_contents(public_path('manifest.webmanifest')),true);
        $this->assertSame(['/#/vender','/#/productos','/#/reportes'],array_column($manifest['shortcuts'],'url'));
        foreach ($manifest['shortcuts'] as $shortcut) $this->assertFileExists(public_path(ltrim($shortcut['icons'][0]['src'],'/')));
        $this->assertFileExists(public_path('brand/pwa-badge-96.png'));
    }

    public function test_la_version_se_consulta_sin_abrir_ni_prolongar_una_sesion(): void {
        $response=$this->getJson('/api/version')->assertOk()->assertJsonStructure(['version']);
        $this->assertSame([],$response->headers->getCookies());
        $this->assertStringContainsString('no-store',$response->headers->get('Cache-Control'));
    }

    public function test_la_camara_solo_se_permite_al_propio_sistema(): void {
        $this->assertStringContainsString('camera=(self), microphone=()',$this->get('/')->headers->get('Permissions-Policy'));
    }
}

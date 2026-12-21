<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    // Las pruebas de flujos existentes usan una clave distinta por operación.
    // Los casos de idempotencia y de ausencia de clave usan json() directamente.
    public function postJson($uri, array $data = [], array $headers = [], $options = 0)
    {
        if (preg_match('~^/api/(sales|register-sessions(?:/[^/]+/(?:close|movements))?|branches/[^/]+/stocks/[^/]+/movements|admin/branches/[^/]+/receipts|admin/register-sessions/[^/]+/force-close)$~',(string)$uri)
            && !array_key_exists('Idempotency-Key',$headers)) {
            $headers['Idempotency-Key']=(string) \Illuminate\Support\Str::uuid();
        }
        return parent::postJson($uri,$data,$headers,$options);
    }
    public function createApplication()
    {
        $app = parent::createApplication();
        $db = $app['config']->get('database.connections.sqlite');
        if (! $app->environment('testing') || $app['config']->get('database.default') !== 'sqlite'
            || ($db['database'] ?? null) !== ':memory:' || ! empty($db['url'])) {
            throw new \RuntimeException('Las pruebas requieren exclusivamente SQLite en memoria y APP_ENV=testing.');
        }

        // Clave efímera para cookies de prueba, nunca compartida con desarrollo.
        $app['config']->set('app.key', 'base64:'.base64_encode(random_bytes(32)));

        return $app;
    }
}

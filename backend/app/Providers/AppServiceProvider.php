<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /** Correo normalizado para los contadores; cualquier valor que no sea texto cuenta como vacío. */
    private static function loginEmail(Request $request): string
    {
        $email = $request->input('email');
        return is_string($email) ? mb_strtolower(trim($email), 'UTF-8') : '';
    }

    /** Clave del contador de intentos fallidos: correo en minúsculas + IP. */
    public static function loginKey(Request $request): string
    {
        return 'failed|'.self::loginEmail($request).'|'.$request->ip();
    }

    /** Marca «desde esta IP ya se entró a esta cuenta»: la guarda el login correcto. */
    public static function knownLoginKey(Request $request): string
    {
        return 'login-conocido:'.hash('sha256', self::loginEmail($request).'|'.$request->ip());
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        if ($this->app->environment('production') && config('app.debug')) {
            // No se detiene el arranque: se deja constancia para corregir el .env cuanto antes.
            Log::critical('APP_DEBUG=true en producción: las respuestas de error pueden exponer trazas y configuración. Defina APP_DEBUG=false.');
        }

        // Detrás de un proxy (Nginx, Cloudflare) la IP real y el HTTPS llegan en cabeceras: solo se aceptan de los proxies declarados.
        if (($proxies = (string) config('app.trusted_proxies')) !== '') {
            TrustProxies::at($proxies === '*' ? '*' : array_values(array_filter(array_map('trim', explode(',', $proxies)))));
        }

        // Freno general de escrituras por usuario: muy por encima del uso real de una caja, corta los programas automáticos.
        RateLimiter::for('escrituras', fn (Request $request) => $request->isMethodSafe() ? Limit::none()
            : Limit::perMinute((int) config('pos.writes_per_minute', 300))->by('u|'.$request->user()?->id));

        // Cada caja comparte IP de tienda; limitar por credencial sin guardar su valor.
        // La cota de IP también frena intentos con credenciales cambiantes.
        RateLimiter::for('print-agent', function (Request $request) {
            $token=$request->bearerToken() ?? '';
            return [Limit::perMinute(90)->by('device|'.hash('sha256',$token)),
                Limit::perMinute(600)->by('ip|'.$request->ip())];
        });

        RateLimiter::for('login', function (Request $request) {
            $failedKey = self::loginKey($request);
            $tooMany = fn (Request $request, array $headers) => response()->json([
                'message' => 'Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.',
            ], 429, $headers);
            return [
                // Solo cuentan los intentos fallidos por correo + IP; un acceso correcto reinicia el contador.
                Limit::perMinute((int) config('pos.login_failed_per_minute', 5))->by($failedKey)
                    ->after(function ($response) use ($failedKey) {
                        if ($response->getStatusCode() === 200) {
                            RateLimiter::clear(md5('login'.$failedKey));
                            return false;
                        }
                        return $response->getStatusCode() === 422;
                    })->response($tooMany),
                // Techo amplio por IP: varias cajeras pueden compartir la IP de la tienda.
                Limit::perMinute((int) config('pos.login_ip_per_minute', 60))->by('ip|'.$request->ip())->response($tooMany),
                // Por cuenta y desde cualquier IP: frena la fuerza bruta repartida. Solo suman los fallos.
                Limit::perHour((int) config('pos.login_account_failed_per_hour', 30))
                    // Desde una IP donde ya se entró a la cuenta el conteo va aparte: un extraño no puede dejar afuera a la tienda.
                    ->by('acct|'.self::loginEmail($request).(Cache::has(self::knownLoginKey($request)) ? '|'.$request->ip() : ''))
                    ->after(fn ($response) => $response->getStatusCode() === 422)->response($tooMany),
            ];
        });

        // Simulador QR local: solo con CABANA_QR_BROWSER_DEMO=1 y su base aislada.
        if (getenv('CABANA_QR_BROWSER_DEMO') !== '1') return;
        $expected=realpath(base_path('runtime/sqlite-qr-simulado/catalogo.sqlite'));
        $actual=realpath((string)config('database.connections.sqlite.database'));

        if (!app()->environment('testing') || PHP_SAPI!=='cli-server' || config('database.default')!=='sqlite' || config('database.connections.sqlite.url')
            || !$expected || $actual!==$expected || !in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1','::1'],true)) {
            throw new \RuntimeException('Simulador QR no permitido en este entorno.');
        }
        $this->app->afterResolving(\Illuminate\Http\Client\Factory::class, function ($http) { $http->preventStrayRequests(); });
        $this->app->bind(\App\Services\BancoEconomicoAdapter::class,\App\Services\LocalBrowserQrBank::class);
        $this->app->bind(\App\Services\LocalPrintPilot::class,fn()=>new class extends \App\Services\LocalPrintPilot {
            public function enabled(): bool { return true; }
            public function process(int $sale): void { /* Encola para revisión; nunca imprime. */ }
        });
    }
}

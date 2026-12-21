<?php

namespace App\Providers;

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

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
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

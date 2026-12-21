<?php
namespace App\Services;

use App\Models\BankSetting;

class QrRuntimeGate {
    protected function isAllowedDatabase(): bool {
        $defaultDb = (string) config('database.default');
        if (app()->environment('production') && $defaultDb === 'mysql') {
            return true;
        }
        if (app()->environment('local')
            && getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL') === '1'
            && $defaultDb === 'sqlite'
            && !config('database.connections.sqlite.url')) {
            $expected = realpath(base_path('runtime/sqlite-temporal/catalogo.sqlite'));
            $actual = realpath((string) config('database.connections.sqlite.database'));
            return $expected !== false && $actual !== false && $actual === $expected;
        }
        return false;
    }

    public function isRealPilotAuthorized(): bool {
        if (config('baneco.real_pilot_authorized') !== true) return false;
        if (config('app.debug') !== false) return false;
        if (getenv('CABANA_QR_BROWSER_DEMO') === '1' || getenv('CABANA_QR_SIMULATION_DB') === '1') return false;
        if (!in_array(config('cache.default'), ['database', 'redis'], true)) return false;
        return $this->isAllowedDatabase();
    }

    public function isRealQrActive(): bool {
        if (!$this->isRealPilotAuthorized()) return false;
        try {
            $setting = BankSetting::find(1);
            return $setting !== null
                && $setting->enabled === true
                && $setting->validation_status === 'success'
                && in_array($setting->environment, ['production', 'certification'], true);
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Permite consultar, cancelar, finalizar y conciliar intentos QR ya emitidos
     * incluso después de deshabilitar nuevos cobros QR (enabled = false), siempre que
     * la configuración bancaria validada y el entorno autorizado sigan vigentes.
     */
    public function isRealQrResolutionAllowed(): bool {
        if (!$this->isRealPilotAuthorized()) return false;
        try {
            $setting = BankSetting::find(1);
            return $setting !== null
                && $setting->validation_status === 'success'
                && in_array($setting->environment, ['production', 'certification'], true);
        } catch (\Throwable) {
            return false;
        }
    }

    public function isPosQrEnabled(): bool {
        if (app()->environment('testing')) {
            return (bool) config('baneco.enabled') && (bool) config('baneco.pos_enabled');
        }
        return $this->isRealQrActive();
    }

    public function isPosQrResolutionEnabled(): bool {
        if (app()->environment('testing')) {
            return (bool) config('baneco.enabled');
        }
        return $this->isRealQrResolutionAllowed();
    }
}

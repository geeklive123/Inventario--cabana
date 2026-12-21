<?php
namespace App\Console\Commands;

use App\Http\Controllers\AdminController;
use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;

/** Revisión previa a publicar: solo lee. Termina con código 1 si algo debe corregirse. */
class RevisarSeguridad extends Command {
    protected $signature='cabana:seguridad';
    protected $description='Revisa la configuración y las cuentas antes de publicar el sistema (no modifica nada)';

    public function handle(): int {
        $problems=[];
        $need=function (bool $ok, string $problem) use (&$problems) { if (!$ok) $problems[]=$problem; };
        $need(app()->environment('production'),'APP_ENV no es «production».');
        $need(!config('app.debug'),'APP_DEBUG está activo: los errores mostrarían código y configuración.');
        $need((string)config('app.key') !== '','Falta APP_KEY (php artisan key:generate).');
        $need(str_starts_with((string)config('app.url'),'https://'),'APP_URL no usa https://.');
        $need((bool)config('session.secure'),'La cookie de sesión no exige HTTPS (SESSION_SECURE_COOKIE).');
        $need((bool)config('session.encrypt'),'Las sesiones no se guardan cifradas (SESSION_ENCRYPT).');
        $need(config('session.driver') === 'database','SESSION_DRIVER no es «database»: cambiar una contraseña no cerraría las otras sesiones.');
        $need(!is_file(public_path('hot')),'Existe public/hot: la protección CSP queda apagada. Bórralo y ejecuta npm run build.');
        $need(config('logging.channels.single.level') !== 'debug','LOG_LEVEL está en «debug»: usa «warning».');
        foreach (['audit_logs'=>'la bitácora','bank_settings'=>'la configuración bancaria','stock_transfers'=>'los traslados'] as $table=>$what)
            $need(Schema::hasTable($table),"Falta la tabla $table ($what): hay migraciones pendientes.");
        if (!Schema::hasTable('users')) $problems[]='No existe la tabla de usuarios.';
        else foreach (User::where('active',true)->orderBy('id')->get() as $user) {
            foreach ([AdminController::PUBLIC_DEMO_PASSWORD,'password'] as $known)
                if (Hash::check($known,$user->password)) { $problems[]="La cuenta activa #{$user->id} usa una contraseña publicada en el repositorio."; break; }
            if (preg_match('/@example\.(test|com|org|net)$/i',$user->email)) $problems[]="La cuenta activa #{$user->id} es de demostración ({$user->email}).";
        }
        if ($problems === []) { $this->info('Todo en orden.'); return self::SUCCESS; }
        $this->error(count($problems).' punto(s) por corregir:');
        foreach ($problems as $problem) $this->line(' - '.$problem);
        return self::FAILURE;
    }
}

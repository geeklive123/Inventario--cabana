<?php
namespace App\Console\Commands;

use Illuminate\Console\Command;
use Minishlink\WebPush\VAPID;

/** Crea las claves que identifican al servidor ante los navegadores. Se guardan solo en .env, nunca se muestran. */
class CrearClavesDeAvisos extends Command {
    protected $signature='cabana:avisos-claves {--reemplazar : Cambia las claves actuales; cada equipo tendrá que activar los avisos otra vez}';
    protected $description='Crea las claves de los avisos al celular y las guarda en .env';

    public function handle(): int {
        $path=app()->environmentFilePath();
        $env=is_file($path) ? file_get_contents($path) : false;
        if ($env === false) { $this->error('No se encontró el archivo .env.'); return self::FAILURE; }
        if (preg_match('/^VAPID_PRIVATE_KEY=\S+/m',$env) && !$this->option('reemplazar')) {
            $this->info('Las claves ya existen. No se cambió nada.');
            return self::SUCCESS;
        }
        $keys=VAPID::createVapidKeys();
        foreach (['VAPID_PUBLIC_KEY'=>$keys['publicKey'],'VAPID_PRIVATE_KEY'=>$keys['privateKey']] as $name=>$value) {
            $env=preg_match("/^$name=.*$/m",$env) ? preg_replace("/^$name=.*$/m","$name=$value",$env) : rtrim($env)."\n$name=$value\n";
        }
        if (file_put_contents($path,$env,LOCK_EX) === false) { $this->error('No se pudo escribir en .env.'); return self::FAILURE; }
        $this->info('Claves guardadas en .env. Si usas config:cache, vuelve a ejecutarlo.');
        return self::SUCCESS;
    }
}

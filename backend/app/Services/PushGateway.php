<?php
namespace App\Services;

use GuzzleHttp\Client;
use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\WebPush;

/** Entrega avisos cifrados al servicio de notificaciones de cada navegador (Google, Apple, Mozilla, Microsoft). */
class PushGateway {
    public static function configured(): bool {
        return (string)config('services.webpush.public_key') !== '' && (string)config('services.webpush.private_key') !== '';
    }

    /**
     * El navegador entrega la dirección a la que el servidor va a escribir: solo se aceptan los servicios conocidos,
     * para que nadie use el sistema para llamar a otra dirección.
     */
    public static function acceptsEndpoint(string $endpoint): bool {
        $url=parse_url($endpoint);
        if (!is_array($url) || ($url['scheme'] ?? '') !== 'https' || isset($url['port']) || isset($url['user']) || isset($url['pass'])) return false;
        return preg_match('/\A(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)\z/',$url['host'] ?? '') === 1;
    }

    /** @return bool|null true si se entregó, false si falló, null si ese navegador ya no recibe avisos. */
    public function send(object $subscription, array $message): ?bool {
        // Sin redirecciones y con poco tiempo: un servicio lento no puede dejar ocupado al servidor.
        $client=new Client(['connect_timeout'=>2,'timeout'=>4,'allow_redirects'=>false,'http_errors'=>false]);
        $push=new WebPush(['VAPID'=>['subject'=>(string)config('services.webpush.subject'),'publicKey'=>(string)config('services.webpush.public_key'),
            'privateKey'=>(string)config('services.webpush.private_key')]],['TTL'=>43200,'urgency'=>'high'],$client);
        $report=$push->sendOneNotification(new Subscription($subscription->endpoint,$subscription->public_key,$subscription->auth_token,'aes128gcm'),
            json_encode($message,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE));
        if ($report->isSuccess()) return true;
        return in_array($report->getResponse()?->getStatusCode(),[404,410],true) ? null : false;
    }
}

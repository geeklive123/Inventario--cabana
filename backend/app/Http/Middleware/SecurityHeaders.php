<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Cabeceras de seguridad para toda respuesta: sin iframes ajenos, sin adivinar tipos y con CSP. */
class SecurityHeaders {
    public function handle(Request $request, Closure $next): Response {
        $response=$next($request);
        $headers=$response->headers;
        $headers->set('X-Frame-Options','DENY');
        $headers->set('X-Content-Type-Options','nosniff');
        $headers->set('Referrer-Policy','same-origin');
        // La cámara lee códigos de barras; el navegador igual pide permiso a cada persona.
        $headers->set('Permissions-Policy','camera=(self), microphone=(), geolocation=(), payment=()');
        $headers->set('Cross-Origin-Opener-Policy','same-origin');
        // Con el servidor de Vite (archivo public/hot) los scripts vienen de otro origen: ahí no se aplica CSP.
        // Se habilita https: en img-src para preservar las fotografías por URL externa del catálogo importado.
        if (!$headers->has('Content-Security-Policy') && !is_file(public_path('hot'))) {
            $headers->set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
        }
        // Datos del negocio: que no queden en el disco de una computadora compartida ni en un proxy.
        if ($request->is('api/*')) $headers->set('Cache-Control','no-store, private');
        $headers->remove('X-Powered-By');
        if (!headers_sent()) header_remove('X-Powered-By');
        if ($request->isSecure()) $headers->set('Strict-Transport-Security','max-age=31536000');
        return $response;
    }
}

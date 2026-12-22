<?php

use Illuminate\Auth\AuthenticationException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // Los SKU también se recortan: la búsqueda respeta ceros a la izquierda porque el SKU es texto.
        $middleware->trimStrings(except: ['password', 'password_confirmation', 'current_password']);
        // No existe una ruta "login" de servidor: la SPA muestra su propio acceso.
        $middleware->redirectGuestsTo(fn () => '/');
        $middleware->append(\App\Http\Middleware\SecurityHeaders::class);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->dontFlash(['username','password','aes_key','account_credit','current_password']);
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
        // Sin sesión siempre 401 JSON (incluye <img src="/media/products/..."> sin cookie), nunca una redirección a "login".
        $exceptions->render(fn (AuthenticationException $e, Request $request) => response()->json(['message' => 'Tu sesión expiró o no has iniciado sesión.'], 401));
        // Mensajes HTTP genéricos en español cuando el código no trae uno propio.
        $exceptions->render(function (HttpExceptionInterface $e, Request $request) {
            if (! ($request->is('api/*') || $request->is('media/*') || $request->expectsJson())) return null;
            $status = $e->getStatusCode();
            $generic = ['', 'Not Found', 'Forbidden', 'Unauthorized', 'Too Many Attempts.', 'Method Not Allowed', 'Conflict', 'This action is unauthorized.', 'CSRF token mismatch.', 'Payload Too Large', 'Server Error', 'Service Unavailable'];
            $message = $e->getMessage();
            if (in_array($message, $generic, true) || (str_starts_with($message, 'The route ') && $status === 404)) {
                $message = match ($status) {
                    400 => 'Solicitud inválida.',
                    401 => 'Tu sesión expiró o no has iniciado sesión.',
                    403 => 'No tienes permiso para realizar esta acción.',
                    404 => 'No se encontró el recurso solicitado.',
                    405 => 'Método no permitido.',
                    409 => 'Conflicto: el recurso cambió. Actualiza e inténtalo de nuevo.',
                    413 => 'El archivo o la solicitud es demasiado grande.',
                    419 => 'La sesión expiró. Recarga la página e inténtalo de nuevo.',
                    429 => 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
                    503 => 'Servicio no disponible temporalmente.',
                    default => $status >= 500 ? 'Error interno del servidor.' : 'No se pudo procesar la solicitud.',
                };
            }
            return response()->json(['message' => $message], $status, $e->getHeaders());
        });
    })->create();

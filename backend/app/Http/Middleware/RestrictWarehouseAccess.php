<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

/**
 * El rol almacén solo crea y edita productos. Es una lista de lo permitido: cualquier ruta
 * nueva de la API queda cerrada para este rol hasta agregarla aquí.
 */
class RestrictWarehouseAccess {
    private const ALLOWED = [
        'POST api/logout',
        'GET api/me',
        'PUT api/me/password',
        'GET api/pos-capabilities',
        // Solo lectura: el formulario de producto calcula los precios en Bs a partir de USD.
        'GET api/admin/exchange-rates',
        'GET api/admin/product-categories',
        'GET api/admin/products',
        'GET api/admin/products/{product}',
        'POST api/admin/products',
        'PUT api/admin/products/{product}',
        'POST api/admin/product-images',
    ];

    public function handle(Request $request, Closure $next) {
        if ($request->user()?->role === 'warehouse') {
            $method=$request->isMethod('HEAD') ? 'GET' : $request->method();
            abort_unless(in_array($method.' '.$request->route()->uri(), self::ALLOWED, true), 403);
        }
        return $next($request);
    }
}

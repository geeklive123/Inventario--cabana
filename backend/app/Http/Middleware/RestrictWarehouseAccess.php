<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

/**
 * El rol almacén crea y edita productos (sin tocar costo ni precios) y carga su stock inicial.
 * Es una lista de lo permitido: cualquier ruta nueva de la API queda cerrada para este rol
 * hasta agregarla aquí.
 */
class RestrictWarehouseAccess {
    private const ALLOWED = [
        'POST api/logout',
        'GET api/me',
        'PUT api/me/password',
        'GET api/pos-capabilities',
        // Solo lectura: lo consulta la pantalla de Productos.
        'GET api/admin/exchange-rates',
        'GET api/admin/product-categories',
        'GET api/admin/product-labels/{type}',
        'GET api/admin/products',
        'GET api/admin/products/{product}',
        'POST api/admin/products',
        'PUT api/admin/products/{product}',
        'POST api/admin/product-images',
        'GET api/admin/products/{product}/audit-logs',
        // Stock inicial en sus sucursales: una sola vez por producto. Corregirlo es de inventario o administración.
        'GET api/branches',
        'GET api/admin/products/{product}/stocks',
        'PUT api/branches/{branch}/stocks/{product}/configure',
    ];

    public function handle(Request $request, Closure $next) {
        if ($request->user()?->role === 'warehouse') {
            $method=$request->isMethod('HEAD') ? 'GET' : $request->method();
            abort_unless(in_array($method.' '.$request->route()->uri(), self::ALLOWED, true), 403);
        }
        return $next($request);
    }
}

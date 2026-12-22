<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

/**
 * El rol almacén maneja productos y stock de sus sucursales. Costos y precios dependen de sus permisos.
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
        // Stock de sus sucursales: cargar, corregir, contar, recibir y trasladar.
        'GET api/branches',
        'GET api/admin/products/{product}/stocks',
        'GET api/branches/{branch}/inventory',
        'GET api/branches/{branch}/stocks/{product}',
        'PUT api/branches/{branch}/stocks/{product}/configure',
        'PUT api/branches/{branch}/stocks/{product}/mode',
        'GET api/branches/{branch}/stocks/{product}/movements',
        'POST api/branches/{branch}/stocks/{product}/movements',
        'GET api/branches/{branch}/stocks/{product}/sales',
        'GET api/branches/{branch}/stocks/{product}/mode-changes',
        'GET api/branches/{branch}/reports/inventory-movements',
        'GET api/admin/branches/{branch}/receipts',
        'POST api/admin/branches/{branch}/receipts',
        'GET api/admin/branches/{branch}/receipts/{receipt}',
        'GET api/admin/branches/{branch}/stock-count',
        'POST api/admin/branches/{branch}/stock-count',
        'GET api/admin/branches/{branch}/transfers',
        'POST api/admin/branches/{branch}/transfers',
        'GET api/admin/branches/{branch}/transfers/{transfer}',
    ];
    /** Además exigen tener activa la vista: lo comprueba RequireSection en la ruta, o ReportController. */
    private const BY_SECTION = [
        'GET api/branches/{branch}/reports/sales',
        'GET api/branches/{branch}/reports/products',
        'GET api/branches/{branch}/reports/stagnant-products',
        'GET api/branches/{branch}/reports/cash',
        'POST api/admin/product-labels/{type}',
        'PUT api/admin/product-labels/{type}',
        'POST api/admin/product-labels/{type}/remove',
        'POST api/admin/exchange-rates/preview',
        'PUT api/admin/exchange-rates',
        'GET api/admin/audit-logs',
        'GET api/admin/product-prices',
        'PUT api/admin/product-prices/bulk',
        'GET api/admin/product-price-audits',
        'GET api/admin/product-prices/export',
        'POST api/admin/product-prices/import/preview',
        'POST api/admin/product-prices/import/confirm',
    ];

    public function handle(Request $request, Closure $next) {
        if ($request->user()?->role === 'warehouse') {
            $method=$request->isMethod('HEAD') ? 'GET' : $request->method();
            $route=$method.' '.$request->route()->uri();
            abort_unless(in_array($route, self::ALLOWED, true) || in_array($route, self::BY_SECTION, true), 403);
        }
        return $next($request);
    }
}

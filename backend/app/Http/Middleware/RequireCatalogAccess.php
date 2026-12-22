<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

class RequireCatalogAccess {
    public function handle(Request $request, Closure $next, ?string $section=null) {
        // Con $section entra también el rol que la tenga activa (una cajera a la que se le dio Tipos de cambio).
        abort_unless(in_array($request->user()?->role, ['admin', 'warehouse'], true)
            || ($section !== null && app(\App\Services\RoleSections::class)->userAllows($request->user(), $section)), 403);
        return $next($request);
    }
}

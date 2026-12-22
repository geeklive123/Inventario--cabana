<?php
namespace App\Http\Middleware;

use App\Services\RoleSections;
use Closure;
use Illuminate\Http\Request;

/** Exige que el rol tenga activa alguna de esas vistas: lo que se apaga en «Usuarios y roles» también lo rechaza el servidor. */
class RequireSection {
    public function __construct(private readonly RoleSections $sections) {}

    public function handle(Request $request, Closure $next, string ...$sections) {
        abort_unless($this->sections->userAllows($request->user(),...$sections),403,'Tu rol no tiene activada esta sección.');
        return $next($request);
    }
}

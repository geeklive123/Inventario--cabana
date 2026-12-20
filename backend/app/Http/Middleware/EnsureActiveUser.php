<?php
namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class EnsureActiveUser {
    public function handle(Request $request, Closure $next) {
        if (! $request->user()->active) {
            Auth::logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
            return response()->json(['message'=>'Cuenta inactiva.'], 401);
        }
        return $next($request);
    }
}

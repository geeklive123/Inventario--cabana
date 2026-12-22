<?php
use Illuminate\Support\Facades\Route;
use App\Http\Middleware\AuthenticatePrintDevice;
use App\Http\Controllers\PrintAgentController;
// Versión publicada del sistema. Sin sesión a propósito: consultarla cada pocos minutos no debe mantener abierta una sesión olvidada.
Route::get('/version', fn () => response()->json(['version' => \Illuminate\Support\Facades\Vite::manifestHash()]));
Route::middleware(['throttle:print-agent',AuthenticatePrintDevice::class])->prefix('print-agent')->group(function () {
    Route::get('/connection',[PrintAgentController::class,'heartbeat']);
    Route::get('/jobs',[PrintAgentController::class,'jobs']);
    Route::post('/claim',[PrintAgentController::class,'claim']);
    Route::post('/jobs/{job}/document',[PrintAgentController::class,'document'])->whereNumber('job');
    Route::post('/jobs/{job}/transition',[PrintAgentController::class,'transition'])->whereNumber('job');
});

<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\PosController;
use App\Http\Controllers\AdminController;
use App\Http\Controllers\ProductController;
use App\Http\Controllers\InventoryController;
use App\Http\Controllers\RegisterSessionController;
use App\Http\Controllers\CatalogImportController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\QrAttemptController;
use App\Http\Controllers\QrIncidentController;
use App\Http\Middleware\EnsureActiveUser;
use App\Http\Middleware\RequireAdmin;

// IDs numéricos en todas las rutas (los intentos QR usan un identificador público UUID): un valor no válido responde 404, no 500.
Route::patterns(['id'=>'[A-Za-z0-9\-]{1,64}','session'=>'[0-9]{1,18}','sale'=>'[0-9]{1,18}','branch'=>'[0-9]{1,18}','product'=>'[0-9]{1,18}',
    'import'=>'[0-9]{1,18}','row'=>'[0-9]{1,18}','register'=>'[0-9]{1,18}','user'=>'[0-9]{1,18}','receipt'=>'[0-9]{1,18}','file'=>'[0-9]{1,18}','device'=>'[0-9]{1,18}']);

Route::get('/', function () {
    return view('pos');
});

Route::get('/api/csrf', fn () => response()->json(['csrf_token'=>csrf_token()]));
Route::get('/api/sqlite-temporal-health', function () {
    $expected = base_path('runtime/sqlite-temporal/catalogo.sqlite');
    abort_unless(app()->environment('local') && getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL') === '1'
        && config('database.default') === 'sqlite' && !config('database.connections.sqlite.url')
        && is_file($expected) && realpath((string) config('database.connections.sqlite.database')) === realpath($expected), 404);
    \Illuminate\Support\Facades\DB::select('SELECT 1');
    return response()->json(['service'=>'mundo-juguete','environment'=>'sqlite-temporal','database'=>'sqlite','ok'=>true]);
});
Route::post('/api/login', [PosController::class, 'login'])->middleware('throttle:login');
Route::get('/api/device', [\App\Http\Controllers\DeviceController::class, 'status']);
Route::post('/api/login-pin', [\App\Http\Controllers\DeviceController::class, 'loginWithPin'])->middleware('throttle:30,1');
Route::middleware(['auth', EnsureActiveUser::class])->get('/media/products/{filename}', [ProductController::class, 'serveImage'])->where('filename', '[a-f0-9\-]+\.(jpg|jpeg|png|webp)');
Route::middleware(['auth', EnsureActiveUser::class])->prefix('api')->group(function () {
    Route::post('/logout', [PosController::class, 'logout']);
    Route::get('/me', [PosController::class, 'me']);
    Route::put('/me/password', [AdminController::class, 'changeOwnPassword'])->middleware('throttle:10,1');
    Route::get('/pos-capabilities', fn () => response()->json(['qr_checkout_enabled' => app()->environment('testing') && (bool) config('baneco.enabled') && (bool) config('baneco.pos_enabled'), 'qr_simulated'=>app()->environment('testing') && getenv('CABANA_QR_BROWSER_DEMO')==='1']));
    Route::get('/branches', [PosController::class, 'branches']);
    Route::get('/registers', [PosController::class, 'registers']);
    Route::get('/products', [PosController::class, 'product']);
    Route::get('/catalog/products', [ProductController::class, 'catalog']);
    Route::post('/quotes', [PosController::class, 'quote']);
    Route::post('/qr-attempts', [QrAttemptController::class, 'store']);
    Route::get('/qr-attempts/{id}', [QrAttemptController::class, 'show']);
    Route::get('/qr-attempts/{id}/events', [QrAttemptController::class, 'events']);
    Route::post('/qr-attempts/{id}/generate', [QrAttemptController::class, 'generate'])->middleware('throttle:10,1');
    Route::post('/qr-attempts/{id}/check', [QrAttemptController::class, 'check'])->middleware('throttle:20,1');
    Route::get('/qr-attempts/{id}/image', [QrAttemptController::class, 'image']);
    Route::post('/qr-attempts/{id}/cancel', [QrAttemptController::class, 'cancelPrepared']);
    Route::post('/qr-attempts/{id}/cancel-bank', [QrAttemptController::class, 'cancelBank'])->middleware('throttle:10,1');
    Route::get('/register-sessions/{session}/qr-attempts', [QrAttemptController::class, 'index']);
    Route::post('/register-sessions', [PosController::class, 'open']);
    Route::get('/register-sessions/current', [RegisterSessionController::class, 'current']);
    Route::get('/register-sessions/{session}', [RegisterSessionController::class, 'show']);
    Route::get('/register-sessions/{session}/movements', [RegisterSessionController::class, 'movements']);
    Route::post('/register-sessions/{session}/movements', [RegisterSessionController::class, 'addMovement']);
    Route::get('/register-sessions/{session}/sales', [RegisterSessionController::class, 'sales']);
    Route::get('/sales/{sale}', [RegisterSessionController::class, 'sale']);
    Route::get('/branches/{branch}/register-sessions', [RegisterSessionController::class, 'index']);
    Route::post('/sales', [PosController::class, 'sell']);
    Route::post('/register-sessions/{session}/close', [PosController::class, 'close']);
    Route::get('/branches/{branch}/inventory', [InventoryController::class, 'index']);
    Route::get('/branches/{branch}/reports/sales', [ReportController::class, 'sales']);
    Route::get('/branches/{branch}/reports/products', [ReportController::class, 'products']);
    Route::get('/branches/{branch}/reports/cash', [ReportController::class, 'cash']);
    Route::get('/branches/{branch}/reports/inventory-movements', [ReportController::class, 'inventoryMovements']);
    Route::get('/branches/{branch}/stocks/{product}', [InventoryController::class, 'show']);
    Route::put('/branches/{branch}/stocks/{product}/configure', [InventoryController::class, 'configure']);
    Route::put('/branches/{branch}/stocks/{product}/mode', [InventoryController::class, 'mode']);
    Route::get('/branches/{branch}/stocks/{product}/movements', [InventoryController::class, 'history']);
    Route::post('/branches/{branch}/stocks/{product}/movements', [InventoryController::class, 'move']);
    Route::get('/branches/{branch}/stocks/{product}/sales', [InventoryController::class, 'sales']);
    Route::get('/branches/{branch}/stocks/{product}/mode-changes', [InventoryController::class, 'modeHistory']);
    Route::middleware(RequireAdmin::class)->prefix('admin')->group(function () {
        Route::get('/bank-settings', [\App\Http\Controllers\BankSettingController::class, 'show']);
        Route::put('/bank-settings', [\App\Http\Controllers\BankSettingController::class, 'save'])->middleware('throttle:5,1');
        Route::post('/bank-settings/test', [\App\Http\Controllers\BankSettingController::class, 'testConnection'])->middleware('throttle:5,1');
        Route::post('/bank-settings/enable', [\App\Http\Controllers\BankSettingController::class, 'enable'])->middleware('throttle:5,1');
        Route::get('/branches/{branch}/qr-incidents', [QrIncidentController::class, 'index']);
        Route::post('/branches/{branch}/qr-reconciliations', [QrIncidentController::class, 'reconcile']);
        Route::get('/qr-incidents/{id}', [QrIncidentController::class, 'show']);
        Route::post('/qr-incidents/{id}/retry', [QrIncidentController::class, 'retry']);
        Route::get('/catalog-imports', [CatalogImportController::class, 'index']);
        Route::post('/catalog-imports', [CatalogImportController::class, 'stage']);
        Route::get('/catalog-imports/{import}/preview', [CatalogImportController::class, 'preview']);
        Route::get('/catalog-imports/{import}/reports', [CatalogImportController::class, 'reports']);
        Route::post('/catalog-imports/{import}/reports', [CatalogImportController::class, 'saveReport']);
        Route::get('/catalog-imports/{import}/rows/{row}', [CatalogImportController::class, 'showRow']);
        Route::put('/catalog-imports/{import}/rows/{row}/stock-proposals/{branch}', [CatalogImportController::class, 'propose']);
        Route::post('/catalog-imports/{import}/confirm', [CatalogImportController::class, 'confirm']);
        Route::get('/branches/{branch}/receipts', [\App\Http\Controllers\ReceiptController::class, 'index']);
        Route::post('/branches/{branch}/receipts', [\App\Http\Controllers\ReceiptController::class, 'store'])->middleware('throttle:30,1');
        Route::get('/branches/{branch}/receipts/{receipt}', [\App\Http\Controllers\ReceiptController::class, 'show']);
        Route::post('/branches/{branch}/receipts/{receipt}/corrections', [\App\Http\Controllers\ReceiptController::class, 'correct'])->middleware('throttle:30,1');
        Route::post('/branches/{branch}/receipts/{receipt}/files', [\App\Http\Controllers\ReceiptController::class, 'uploadFile'])->middleware('throttle:30,1');
        Route::get('/branches/{branch}/receipts/{receipt}/files/{file}', [\App\Http\Controllers\ReceiptController::class, 'file']);
        Route::delete('/branches/{branch}/receipts/{receipt}/files/{file}', [\App\Http\Controllers\ReceiptController::class, 'deleteFile']);
        Route::get('/products', [ProductController::class, 'index']);
        Route::get('/products/{product}', [ProductController::class, 'show']);
        Route::get('/products/{product}/changes', [ProductController::class, 'changes']);
        Route::post('/products', [ProductController::class, 'create']);
        Route::put('/products/{product}', [ProductController::class, 'update']);
        Route::post('/product-images', [ProductController::class, 'uploadImage']);
        Route::get('/users', [AdminController::class, 'users']);
        Route::put('/users/{user}/pin', [\App\Http\Controllers\DeviceController::class, 'setPin'])->middleware('throttle:20,1');
        Route::get('/devices', [\App\Http\Controllers\DeviceController::class, 'index']);
        Route::post('/devices', [\App\Http\Controllers\DeviceController::class, 'authorizeThis'])->middleware('throttle:10,1');
        Route::delete('/devices/{device}', [\App\Http\Controllers\DeviceController::class, 'revoke']);
        Route::post('/users', [AdminController::class, 'createUser']);
        Route::put('/users/{user}', [AdminController::class, 'updateUser']);
        Route::put('/users/{user}/branches', [AdminController::class, 'assignBranches']);
        Route::put('/users/{user}/password', [AdminController::class, 'resetPassword']);
        Route::post('/register-sessions/{session}/force-close', [PosController::class, 'forceClose']);
        Route::get('/branches', [AdminController::class, 'branches']);
        Route::post('/branches', [AdminController::class, 'createBranch']);
        Route::put('/branches/{branch}', [AdminController::class, 'updateBranch']);
        Route::get('/branches/{branch}/registers', [AdminController::class, 'registers']);
        Route::post('/branches/{branch}/registers', [AdminController::class, 'createRegister']);
        Route::put('/branches/{branch}/registers/{register}', [AdminController::class, 'updateRegister']);
    });
});

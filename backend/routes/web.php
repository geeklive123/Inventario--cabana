<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\PosController;
use App\Http\Controllers\AdminController;
use App\Http\Controllers\ProductController;
use App\Http\Controllers\InventoryController;
use App\Http\Controllers\RegisterSessionController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\QrAttemptController;
use App\Http\Controllers\QrIncidentController;
use App\Http\Middleware\EnsureActiveUser;
use App\Http\Middleware\RequireAdmin;
use App\Http\Middleware\RequireCatalogAccess;
use App\Http\Middleware\RequireSection;
use App\Http\Middleware\RestrictWarehouseAccess;

// IDs numéricos en todas las rutas (los intentos QR usan un identificador público UUID): un valor no válido responde 404, no 500.
Route::patterns(['id'=>'[A-Za-z0-9\-]{1,64}','session'=>'[0-9]{1,18}','sale'=>'[0-9]{1,18}','branch'=>'[0-9]{1,18}','product'=>'[0-9]{1,18}',
    'register'=>'[0-9]{1,18}','user'=>'[0-9]{1,18}','receipt'=>'[0-9]{1,18}','transfer'=>'[0-9]{1,18}','role'=>'[0-9]{1,18}']);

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
Route::middleware(['auth', EnsureActiveUser::class])->get('/media/products/{filename}', [ProductController::class, 'serveImage'])->where('filename', '[a-f0-9\-]+\.(jpg|jpeg|png|webp)');
Route::middleware(['auth', EnsureActiveUser::class, RestrictWarehouseAccess::class, 'throttle:escrituras'])->prefix('api')->group(function () {
    Route::post('/logout', [PosController::class, 'logout']);
    Route::get('/me', [PosController::class, 'me']);
    Route::put('/me/password', [AdminController::class, 'changeOwnPassword'])->middleware('throttle:10,1,clave|');
    Route::get('/pos-capabilities', fn () => response()->json([
        'qr_checkout_enabled' => app(\App\Services\QrRuntimeGate::class)->isPosQrEnabled(),
        'qr_reconciliation_enabled' => app(\App\Services\QrRuntimeGate::class)->isPosQrResolutionEnabled(),
        'qr_simulated' => app()->environment('testing') && getenv('CABANA_QR_BROWSER_DEMO') === '1',
        'pos_quick_price_enabled' => app(\App\Services\PosQuickPriceGate::class)->isEnabled(),
    ]));
    Route::get('/branches', [PosController::class, 'branches']);
    Route::get('/registers', [PosController::class, 'registers']);
    Route::get('/products', [PosController::class, 'product']);
    Route::get('/catalog/products', [ProductController::class, 'catalog']);
    Route::get('/pos/quick-price-preview', [\App\Http\Controllers\PosQuickPriceController::class, 'preview'])->middleware(RequireSection::class.':pos-quick-price');
    Route::post('/pos/products/{product}/quick-price', [\App\Http\Controllers\PosQuickPriceController::class, 'assign'])->middleware(RequireSection::class.':pos-quick-price');
    Route::post('/quotes', [PosController::class, 'quote']);
    Route::post('/qr-attempts', [QrAttemptController::class, 'store']);
    Route::get('/qr-attempts/{id}', [QrAttemptController::class, 'show']);
    Route::get('/qr-attempts/{id}/events', [QrAttemptController::class, 'events']);
    Route::post('/qr-attempts/{id}/generate', [QrAttemptController::class, 'generate'])->middleware('throttle:10,1,qr-generar|');
    Route::post('/qr-attempts/{id}/check', [QrAttemptController::class, 'check'])->middleware('throttle:20,1,qr-consultar|');
    Route::get('/qr-attempts/{id}/image', [QrAttemptController::class, 'image']);
    Route::post('/qr-attempts/{id}/cancel', [QrAttemptController::class, 'cancelPrepared']);
    Route::post('/qr-attempts/{id}/cancel-bank', [QrAttemptController::class, 'cancelBank'])->middleware('throttle:10,1,qr-anular|');
    Route::get('/register-sessions/{session}/qr-attempts', [QrAttemptController::class, 'index']);
    Route::post('/register-sessions', [PosController::class, 'open']);
    Route::get('/register-sessions/current', [RegisterSessionController::class, 'current']);
    Route::get('/register-sessions/{session}', [RegisterSessionController::class, 'show']);
    Route::get('/register-sessions/{session}/movements', [RegisterSessionController::class, 'movements']);
    Route::post('/register-sessions/{session}/movements', [RegisterSessionController::class, 'addMovement']);
    Route::get('/register-sessions/{session}/sales', [RegisterSessionController::class, 'sales']);
    Route::get('/sales/{sale}', [RegisterSessionController::class, 'sale']);
    Route::post('/sales/{sale}/returns', [\App\Http\Controllers\SaleReturnController::class, 'store'])->middleware(RequireSection::class.':returns');
    Route::post('/sales/{sale}/exchange-quote', [\App\Http\Controllers\SaleReturnController::class, 'quote'])->middleware(RequireSection::class.':returns');
    Route::get('/branches/{branch}/sales', [\App\Http\Controllers\SaleReturnController::class, 'index'])->middleware(RequireSection::class.':returns');
    Route::get('/branches/{branch}/register-sessions', [RegisterSessionController::class, 'index']);
    Route::post('/sales', [PosController::class, 'sell']);
    Route::post('/register-sessions/{session}/close', [PosController::class, 'close']);
    Route::get('/branches/{branch}/inventory', [InventoryController::class, 'index']);
    Route::get('/branches/{branch}/reports/sales', [ReportController::class, 'sales']);
    Route::get('/branches/{branch}/reports/products', [ReportController::class, 'products']);
    Route::get('/branches/{branch}/reports/stagnant-products', [ReportController::class, 'stagnantProducts']);
    Route::get('/branches/{branch}/reports/cash', [ReportController::class, 'cash']);
    Route::get('/branches/{branch}/reports/inventory-movements', [ReportController::class, 'inventoryMovements']);
    Route::get('/branches/{branch}/stocks/{product}', [InventoryController::class, 'show']);
    Route::put('/branches/{branch}/stocks/{product}/configure', [InventoryController::class, 'configure']);
    Route::put('/branches/{branch}/stocks/{product}/mode', [InventoryController::class, 'mode']);
    Route::get('/branches/{branch}/stocks/{product}/movements', [InventoryController::class, 'history']);
    Route::post('/branches/{branch}/stocks/{product}/movements', [InventoryController::class, 'move']);
    Route::get('/branches/{branch}/stocks/{product}/sales', [InventoryController::class, 'sales']);
    Route::get('/branches/{branch}/stocks/{product}/mode-changes', [InventoryController::class, 'modeHistory']);
    Route::middleware(RequireCatalogAccess::class)->prefix('admin')->group(function () {
        Route::get('/branches/{branch}/receipts', [\App\Http\Controllers\ReceiptController::class, 'index']);
        Route::post('/branches/{branch}/receipts', [\App\Http\Controllers\ReceiptController::class, 'store'])->middleware('throttle:30,1,recepcion|');
        Route::get('/branches/{branch}/receipts/{receipt}', [\App\Http\Controllers\ReceiptController::class, 'show']);
        Route::get('/branches/{branch}/stock-count', [\App\Http\Controllers\BranchOverviewController::class, 'countProgress']);
        Route::post('/branches/{branch}/stock-count', [\App\Http\Controllers\BranchOverviewController::class, 'count']);
        Route::get('/branches/{branch}/transfers', [\App\Http\Controllers\StockTransferController::class, 'index']);
        Route::post('/branches/{branch}/transfers', [\App\Http\Controllers\StockTransferController::class, 'store'])->middleware('throttle:30,1,traslado|');
        Route::get('/branches/{branch}/transfers/{transfer}', [\App\Http\Controllers\StockTransferController::class, 'show']);
        Route::get('/product-prices', [\App\Http\Controllers\AdminBulkPriceController::class, 'index'])->middleware(RequireSection::class.':bulk-prices');
        Route::put('/product-prices/bulk', [\App\Http\Controllers\AdminBulkPriceController::class, 'bulkUpdate'])->middleware(RequireSection::class.':bulk-prices');
        Route::get('/product-price-audits', [\App\Http\Controllers\AdminBulkPriceController::class, 'audits'])->middleware(RequireSection::class.':bulk-prices');
        Route::get('/product-prices/export', [\App\Http\Controllers\AdminPriceExcelController::class, 'export'])->middleware(RequireSection::class.':bulk-prices');
        Route::post('/product-prices/import/preview', [\App\Http\Controllers\AdminPriceExcelController::class, 'previewImport'])->middleware(RequireSection::class.':bulk-prices');
        Route::post('/product-prices/import/confirm', [\App\Http\Controllers\AdminPriceExcelController::class, 'confirmImport'])->middleware(RequireSection::class.':bulk-prices');
        Route::get('/product-categories', [ProductController::class, 'categories']);
        Route::get('/product-labels/{type}', [\App\Http\Controllers\ProductLabelController::class, 'index'])->whereIn('type',['category','brand']);
        Route::post('/product-labels/{type}', [\App\Http\Controllers\ProductLabelController::class, 'store'])->whereIn('type',['category','brand'])->middleware(RequireSection::class.':product-labels');
        Route::put('/product-labels/{type}', [\App\Http\Controllers\ProductLabelController::class, 'rename'])->whereIn('type',['category','brand'])->middleware(RequireSection::class.':product-labels');
        Route::post('/product-labels/{type}/remove', [\App\Http\Controllers\ProductLabelController::class, 'remove'])->whereIn('type',['category','brand'])->middleware(RequireSection::class.':product-labels');
        Route::get('/products', [ProductController::class, 'index']);
        Route::get('/products/{product}', [ProductController::class, 'show']);
        Route::get('/products/{product}/stocks', [ProductController::class, 'stocks']);
        Route::get('/products/{product}/audit-logs', [\App\Http\Controllers\AuditLogController::class, 'product']);
        Route::post('/products', [ProductController::class, 'create']);
        Route::put('/products/{product}', [ProductController::class, 'update']);
        Route::post('/product-images', [ProductController::class, 'uploadImage'])->middleware('throttle:60,1,imagen|');
    });
    // Administración, y el rol al que se le active la vista.
    Route::get('/admin/exchange-rates', [\App\Http\Controllers\ExchangeRateController::class, 'show'])->middleware(RequireCatalogAccess::class.':exchange-rates');
    Route::post('/admin/exchange-rates/preview', [\App\Http\Controllers\ExchangeRateController::class, 'preview'])->middleware(RequireSection::class.':exchange-rates');
    Route::put('/admin/exchange-rates', [\App\Http\Controllers\ExchangeRateController::class, 'update'])->middleware(RequireSection::class.':exchange-rates');
    Route::get('/admin/audit-logs', [\App\Http\Controllers\AuditLogController::class, 'index'])->middleware(RequireSection::class.':audit-log');
    Route::middleware(RequireAdmin::class)->prefix('admin')->group(function () {
        Route::get('/print-jobs', [\App\Http\Controllers\PrintDeviceAdminController::class, 'jobs'])->middleware(RequireSection::class.':print');
        Route::post('/print-jobs/{job}/reprints', [\App\Http\Controllers\PrintDeviceAdminController::class, 'reprint'])->whereNumber('job')->middleware('throttle:5,1,impresion|')->middleware(RequireSection::class.':print');
        Route::get('/print-devices', [\App\Http\Controllers\PrintDeviceAdminController::class, 'index'])->middleware(RequireSection::class.':print');
        Route::post('/print-devices', [\App\Http\Controllers\PrintDeviceAdminController::class, 'store'])->middleware('throttle:5,1,impresion|')->middleware(RequireSection::class.':print');
        Route::post('/print-devices/{device}/{action}', [\App\Http\Controllers\PrintDeviceAdminController::class, 'change'])->whereNumber('device')->whereIn('action',['rotate','revoke'])->middleware('throttle:5,1,impresion|')->middleware(RequireSection::class.':print');
        Route::get('/bank-settings', [\App\Http\Controllers\BankSettingController::class, 'show'])->middleware(RequireSection::class.':qr-review');
        Route::put('/bank-settings', [\App\Http\Controllers\BankSettingController::class, 'save'])->middleware('throttle:5,1,banco|')->middleware(RequireSection::class.':qr-review');
        Route::post('/bank-settings/test', [\App\Http\Controllers\BankSettingController::class, 'testConnection'])->middleware('throttle:5,1,banco|')->middleware(RequireSection::class.':qr-review');
        Route::post('/bank-settings/enable', [\App\Http\Controllers\BankSettingController::class, 'enable'])->middleware('throttle:5,1,banco|')->middleware(RequireSection::class.':qr-review');
        Route::get('/branches/{branch}/qr-incidents', [QrIncidentController::class, 'index'])->middleware(RequireSection::class.':qr-review');
        Route::post('/branches/{branch}/qr-reconciliations', [QrIncidentController::class, 'reconcile'])->middleware('throttle:10,1,qr-conciliar|')->middleware(RequireSection::class.':qr-review');
        Route::get('/qr-incidents/{id}', [QrIncidentController::class, 'show'])->middleware(RequireSection::class.':qr-review');
        Route::post('/qr-incidents/{id}/retry', [QrIncidentController::class, 'retry'])->middleware('throttle:10,1,qr-reintentar|')->middleware(RequireSection::class.':qr-review');
        Route::post('/qr-incidents/{id}/dismiss', [QrIncidentController::class, 'dismiss'])->middleware('throttle:20,1,qr-cerrar|')->middleware(RequireSection::class.':qr-review');
        Route::get('/branches/{branch}/attention', [\App\Http\Controllers\BranchOverviewController::class, 'attention'])->middleware(RequireSection::class.':dashboard');
        Route::get('/push', [\App\Http\Controllers\PushSubscriptionController::class, 'show']);
        Route::post('/push', [\App\Http\Controllers\PushSubscriptionController::class, 'store'])->middleware('throttle:30,1,avisos|');
        Route::post('/push/remove', [\App\Http\Controllers\PushSubscriptionController::class, 'destroy']);
        Route::post('/push/test', [\App\Http\Controllers\PushSubscriptionController::class, 'test'])->middleware('throttle:5,1,avisos-prueba|');
        Route::get('/pos-quick-price-setting', [\App\Http\Controllers\PosQuickPriceController::class, 'showSetting'])->middleware(RequireSection::class.':users');
        Route::put('/pos-quick-price-setting', [\App\Http\Controllers\PosQuickPriceController::class, 'updateSetting'])->middleware(RequireSection::class.':users');
        Route::get('/role-sections', [\App\Http\Controllers\RoleSectionController::class, 'index'])->middleware(RequireSection::class.':users');
        Route::put('/role-sections', [\App\Http\Controllers\RoleSectionController::class, 'update'])->middleware(RequireSection::class.':users');
        Route::post('/role-sections/reset', [\App\Http\Controllers\RoleSectionController::class, 'reset'])->middleware(RequireSection::class.':users');
        Route::post('/roles', [\App\Http\Controllers\RoleSectionController::class, 'store'])->middleware(RequireSection::class.':users');
        Route::put('/roles/{role}', [\App\Http\Controllers\RoleSectionController::class, 'rename'])->middleware(RequireSection::class.':users');
        Route::delete('/roles/{role}', [\App\Http\Controllers\RoleSectionController::class, 'destroy'])->middleware(RequireSection::class.':users');
        Route::get('/users', [AdminController::class, 'users']);
        Route::post('/users', [AdminController::class, 'createUser'])->middleware('throttle:20,1,usuarios|')->middleware(RequireSection::class.':users');
        Route::put('/users/{user}', [AdminController::class, 'updateUser'])->middleware(RequireSection::class.':users');
        Route::put('/users/{user}/branches', [AdminController::class, 'assignBranches'])->middleware(RequireSection::class.':users');
        Route::put('/users/{user}/password', [AdminController::class, 'resetPassword'])->middleware('throttle:20,1,usuarios|')->middleware(RequireSection::class.':users');
        Route::post('/register-sessions/{session}/force-close', [PosController::class, 'forceClose'])->middleware(RequireSection::class.':branches');
        Route::get('/branches', [AdminController::class, 'branches']);
        Route::post('/branches', [AdminController::class, 'createBranch'])->middleware(RequireSection::class.':branches');
        Route::put('/branches/{branch}', [AdminController::class, 'updateBranch'])->middleware(RequireSection::class.':branches');
        Route::get('/branches/{branch}/registers', [AdminController::class, 'registers']);
        Route::post('/branches/{branch}/registers', [AdminController::class, 'createRegister'])->middleware(RequireSection::class.':branches');
        Route::put('/branches/{branch}/registers/{register}', [AdminController::class, 'updateRegister'])->middleware(RequireSection::class.':branches');
    });
});

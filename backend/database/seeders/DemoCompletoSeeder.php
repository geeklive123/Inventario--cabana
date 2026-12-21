<?php

namespace Database\Seeders;

use App\Services\InventoryService;
use App\Services\PosService;
use App\Services\QrAttemptService;
use Carbon\CarbonImmutable;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
use RuntimeException;

/**
 * Datos ficticios completos para la base SQLite temporal: catálogo variado, segunda
 * sucursal, usuarios en distintos estados y dos semanas de cajas, ventas, movimientos
 * de efectivo e inventario. Usa los servicios reales con la hora simulada, para que
 * stock, totales y cierres sean coherentes. Solo se ejecuta una vez por base.
 *
 * MUNDO_JUGUETE_SQLITE_TEMPORAL=1 MUNDO_JUGUETE_DEMO_PASSWORD=... php artisan db:seed --class=DemoCompletoSeeder
 */
class DemoCompletoSeeder extends Seeder
{
    private const TZ = 'America/La_Paz';
    private const DIAS = 14;

    private PosService $pos;
    private InventoryService $inv;
    private int $admin;
    private int $central;
    private int $quilla;
    /** @var array<string,int> */
    private array $users = [];
    private int $qrCount = 0;
    private CarbonImmutable $ahora;

    public function run(): void
    {
        $expected = base_path('runtime/sqlite-temporal/catalogo.sqlite');
        if (! app()->environment('local') || config('database.default') !== 'sqlite'
            || realpath((string) config('database.connections.sqlite.database')) !== realpath($expected)
            || getenv('MUNDO_JUGUETE_SQLITE_TEMPORAL') !== '1') {
            throw new RuntimeException('DemoCompletoSeeder requiere la base SQLite temporal del proyecto.');
        }
        $password = getenv('MUNDO_JUGUETE_DEMO_PASSWORD');
        if (! is_string($password) || strlen($password) < 12) {
            throw new RuntimeException('Defina MUNDO_JUGUETE_DEMO_PASSWORD con al menos 12 caracteres.');
        }
        if (DB::table('sales')->exists()) {
            throw new RuntimeException('La base ya tiene ventas; este seeder solo se aplica sobre una base sin historial.');
        }

        mt_srand(2026);
        $this->pos = app(PosService::class);
        $this->inv = app(InventoryService::class);

        $this->ahora = CarbonImmutable::now(self::TZ);
        $today = $this->ahora->startOfDay();
        $start = $today->subDays(self::DIAS);

        $this->at($start->setTime(7, 30));
        $this->estructura($password);
        $this->catalogo();
        $this->cerrarSesionesPrevias();

        for ($d = $start; $d->lt($today); $d = $d->addDay()) {
            if ($d->dayOfWeek === CarbonImmutable::SUNDAY) continue;
            $this->reposicion($d);
            $this->jornada($d, false);
            if ($d->equalTo($today->subDays(3))) $this->eventosInventario($d);
        }
        $this->reposicion($today, true);
        $this->jornada($today, true);
        $this->stockBajo();

        Carbon::setTestNow();
        CarbonImmutable::setTestNow();
    }

    private function at(CarbonImmutable $local): void
    {
        $utc = Carbon::instance($local->utc()->toDateTime());
        Carbon::setTestNow($utc);
        CarbonImmutable::setTestNow($local->utc());
    }

    // ---------------------------------------------------------------- estructura

    private function estructura(string $password): void
    {
        $this->central = (int) DB::table('branches')->where('name', 'Sucursal Central')->value('id');
        if (! $this->central) throw new RuntimeException('Falta la Sucursal Central; ejecute antes SqliteTemporalSeeder.');

        $this->quilla = (int) (DB::table('branches')->where('name', 'Sucursal Quillacollo')->value('id')
            ?: DB::table('branches')->insertGetId(['name' => 'Sucursal Quillacollo', 'created_at' => now(), 'updated_at' => now()]));
        foreach (['Caja 1', 'Caja 2'] as $name) {
            if (! DB::table('registers')->where('branch_id', $this->quilla)->where('name', $name)->exists()) {
                DB::table('registers')->insert(['branch_id' => $this->quilla, 'name' => $name]);
            }
        }

        foreach (DB::table('users')->get(['id', 'email']) as $u) $this->users[$u->email] = (int) $u->id;
        $this->admin = $this->users['admin.demo@example.test'];

        // [correo, nombre, rol, activo, sucursales]
        $nuevos = [
            ['cajera5.demo@example.test', 'Cajera 5', 'cashier', true, [$this->central, $this->quilla]],
            ['cajera6.demo@example.test', 'Cajera 6', 'cashier', true, [$this->quilla]],
            ['cajera7.demo@example.test', 'Cajera 7', 'cashier', false, [$this->central]],
            ['cajera8.demo@example.test', 'Cajera 8', 'cashier', true, []],
            ['supervision.demo@example.test', 'Supervisión', 'admin', true, [$this->central]],
        ];
        foreach ($nuevos as [$email, $name, $role, $active, $branches]) {
            $id = $this->users[$email] ?? DB::table('users')->insertGetId([
                'name' => $name, 'email' => $email, 'role' => $role, 'active' => $active,
                'password' => Hash::make($password), 'created_at' => now(), 'updated_at' => now(),
            ]);
            $this->users[$email] = (int) $id;
            foreach ($branches as $b) {
                DB::table('branch_user')->insertOrIgnore(['branch_id' => $b, 'user_id' => $id]);
            }
        }
        DB::table('branch_user')->insertOrIgnore(['branch_id' => $this->quilla, 'user_id' => $this->admin]);
    }

    // ---------------------------------------------------------------- catálogo

    private function catalogo(): void
    {
        // Detalles de los 10 productos con foto.
        $detalles = [
            'JG-1001' => ['Aire libre', 'Sunny Toys', 520],
            'JG-1002' => ['Construcción', 'BrickFun', 760],
            'JG-1003' => ['Peluches', 'Teddy Land', 2300],
            'JG-1004' => ['Vehículos', 'MetalRoad', 1700],
            'JG-1005' => ['Muñecas', null, 2900],
            'JG-1006' => ['Juegos de mesa', 'PuzzlePro', 3100],
            'JG-1007' => ['Aire libre', null, 450],
            'JG-1008' => ['Juego de roles', 'Mi Casita', 1900],
            'JG-1009' => ['Juegos tradicionales', null, 280],
            'JG-1010' => ['Bebés', 'Baby Fun', 190],
        ];
        foreach ($detalles as $sku => [$cat, $brand, $cost]) {
            DB::table('products')->where('sku', $sku)->update(['category' => $cat, 'brand' => $brand, 'cost_cents' => $cost]);
        }

        // [sku, ref fábrica, nombre, categoría, marca, público, mayorista, costo, docena, caja, u/caja, activo, stock central, stock quillacollo]
        // stock: número = controlado, 'u' = ilimitado, null = sin configurar
        $productos = [
            ['JG-1011', 'REF-5520', 'Carro a control remoto 1:18', 'Vehículos', 'MetalRoad', 12000, 9800, 6100, false, true, 12, true, 14, 6],
            ['JG-1012', 'REF-5531', 'Pista de autos con 2 carros', 'Vehículos', 'MetalRoad', 18500, 15500, 9800, false, true, 6, true, 8, null],
            ['JG-1013', 'REF-7710', 'Muñeca articulada con accesorios', 'Muñecas', 'Bella', 7500, 6200, 3600, false, true, 24, true, 40, 12],
            ['JG-1014', 'REF-7724', 'Casa de muñecas de madera', 'Muñecas', 'Bella', 32000, 27500, 17000, false, false, null, true, 4, 2],
            ['JG-1015', 'REF-3301', 'Set de bloques 500 piezas', 'Construcción', 'BrickFun', 9500, 7900, 4700, false, true, 8, true, 22, 10],
            ['JG-1016', null, 'Bolsa de canicas x50', 'Juegos tradicionales', null, 1000, 700, 380, true, true, 72, true, 'u', 'u'],
            ['JG-1017', 'REF-9902', 'Yoyo luminoso', 'Juegos tradicionales', 'GlowUp', 1500, 1100, 520, true, true, 96, true, 180, 60],
            ['JG-1018', 'REF-6610', 'Pelota de fútbol N.º 5', 'Deportes', 'GolKids', 6500, 5400, 3100, false, true, 20, true, 35, 15],
            ['JG-1019', 'REF-6622', 'Raqueta de bádminton par', 'Deportes', 'GolKids', 4800, 3900, 2200, false, true, 24, true, 3, null],
            ['JG-1020', 'REF-4471', 'Ludo y serpientes 2 en 1', 'Juegos de mesa', 'PuzzlePro', 2500, 1900, 980, true, true, 48, true, 64, 24],
            ['JG-1021', 'REF-4480', 'Juego de memoria 48 fichas', 'Juegos de mesa', 'PuzzlePro', 3000, 2400, 1250, true, true, 36, true, 0, 6],
            ['JG-1022', 'REF-2210', 'Peluche unicornio 45 cm', 'Peluches', 'Teddy Land', 8500, 7000, 4100, false, true, 12, true, 18, 4],
            ['JG-1023', 'REF-2234', 'Peluche llama andina 25 cm', 'Peluches', 'Teddy Land', 4500, 3600, 1900, true, true, 48, true, 52, 20],
            ['JG-1024', 'REF-8830', 'Sonajero musical para bebé', 'Bebés', 'Baby Fun', 2200, 1700, 820, true, true, 60, true, 75, 30],
            ['JG-1025', 'REF-8845', 'Gimnasio de actividades para bebé', 'Bebés', 'Baby Fun', 21000, 18000, 11500, false, false, null, true, 5, null],
            ['JG-1026', 'REF-1180', 'Kit de plastilina 12 colores', 'Arte y manualidades', 'ColorKid', 1800, 1400, 650, true, true, 120, true, 150, 48],
            ['JG-1027', 'REF-1192', 'Set de pintura con atril', 'Arte y manualidades', 'ColorKid', 9000, 7500, 4300, false, false, null, true, 9, 3],
            ['JG-1028', 'REF-3390', 'Burbujero con líquido 120 ml', 'Aire libre', 'Sunny Toys', 800, 550, 210, true, true, 144, true, 'u', 72],
            ['JG-1029', 'REF-3402', 'Pistola de agua 30 cm', 'Aire libre', 'Sunny Toys', 2800, 2200, 1100, true, true, 48, true, 60, 0],
            ['JG-1030', 'REF-5050', 'Dinosaurio con sonido', 'Figuras', 'DinoWorld', 5500, 4500, 2500, false, true, 24, true, 28, 9],
            ['JG-1031', 'REF-5068', 'Set de figuras de granja x12', 'Figuras', null, 3200, 2600, 1350, true, true, 36, true, 2, null],
            ['JG-1032', 'REF-6001', 'Cocinita de juguete con luces', 'Juego de roles', 'Mi Casita', 26000, 22000, 13800, false, false, null, true, 6, null],
            ['JG-1033', 'REF-6015', 'Maletín de doctor 15 piezas', 'Juego de roles', 'Mi Casita', 5200, 4300, 2350, false, true, 24, true, 26, 8],
            ['000457', null, 'Globos surtidos x25', 'Cotillón', null, 1200, 900, 400, true, true, 100, true, 'u', 'u'],
            ['PZ-77A', 'PZ77A', 'Rompecabezas infantil 48 piezas', 'Juegos de mesa', 'PuzzlePro', 2000, 1600, 750, true, true, 48, true, 44, 16],
            ['JG-1034', 'REF-7790', 'Muñeca bebé con biberón', 'Muñecas', 'Bella', 6000, 4900, 2800, false, true, 24, false, 12, null],
            ['JG-1035', 'REF-9100', 'Patineta infantil 60 cm', 'Deportes', 'GolKids', 15000, 12800, 7600, false, false, null, true, null, null],
            ['JG-1036', 'REF-9120', 'Monopatín plegable con luces', 'Deportes', 'GolKids', 24000, 20500, 12900, false, false, null, true, null, 3],
        ];

        foreach ($productos as $p) {
            [$sku, $ref, $name, $cat, $brand, $retail, $wholesale, $cost, $dozen, $box, $perBox, $active, $stC, $stQ] = $p;
            $id = DB::table('products')->where('sku', $sku)->value('id') ?: DB::table('products')->insertGetId([
                'sku' => $sku, 'factory_code' => $ref, 'name' => $name, 'category' => $cat, 'brand' => $brand,
                'retail_cents' => $retail, 'wholesale_cents' => $wholesale, 'cost_cents' => $cost,
                'sell_unit' => true, 'sell_dozen' => $dozen, 'sell_box' => $box, 'units_per_box' => $perBox,
                'active' => true, 'image_urls' => null, 'created_at' => now(), 'updated_at' => now(),
            ]);
            foreach ([[$this->central, $stC], [$this->quilla, $stQ]] as [$branch, $stock]) {
                if ($stock === null || DB::table('stocks')->where('branch_id', $branch)->where('product_id', $id)->exists()) continue;
                $this->inv->configure($this->admin, $branch, (int) $id, $stock === 'u' ? 'unlimited' : 'controlled',
                    $stock === 'u' ? null : $stock, $stock === 'u' ? 'Producto de reposición continua' : 'Conteo inicial de apertura');
            }
            // Se desactiva después de configurar su stock: conserva historial pero ya no se vende.
            if (! $active) DB::table('products')->where('id', $id)->update(['active' => false, 'updated_at' => now()]);
        }

        // Los 10 productos originales también se ofrecen en Quillacollo.
        foreach (['JG-1001' => 12, 'JG-1003' => 10, 'JG-1004' => 24, 'JG-1006' => 8, 'JG-1009' => 'u', 'JG-1010' => 30] as $sku => $stock) {
            $id = (int) DB::table('products')->where('sku', $sku)->value('id');
            if (DB::table('stocks')->where('branch_id', $this->quilla)->where('product_id', $id)->exists()) continue;
            $this->inv->configure($this->admin, $this->quilla, $id, $stock === 'u' ? 'unlimited' : 'controlled',
                $stock === 'u' ? null : $stock, 'Conteo inicial de apertura');
        }
    }

    private function cerrarSesionesPrevias(): void
    {
        foreach (DB::table('register_sessions')->whereNull('closed_at')->get() as $s) {
            $this->at(CarbonImmutable::parse($s->opened_at, 'UTC')->addMinutes(20)->setTimezone(self::TZ));
            $this->pos->close((int) $s->user_id, (int) $s->id, (int) $s->opening_cents);
        }
    }

    // ---------------------------------------------------------------- operación diaria

    /** Turnos del día: [correo, sucursal, nombre de caja, efectivo inicial en Bs]. */
    private function turnos(CarbonImmutable $day, bool $hoy): array
    {
        $t = [
            ['cajera1.demo@example.test', $this->central, 'Caja 1', 300],
            ['cajera2.demo@example.test', $this->central, 'Caja 2', 250],
            ['cajera4.demo@example.test', $this->central, 'Caja 4', 200],
            ['cajera6.demo@example.test', $this->quilla, 'Caja 1', 150],
        ];
        if (! $hoy) $t[] = ['cajera3.demo@example.test', $this->central, 'Caja 3', 250];
        // Cajera 5 alterna entre las dos sucursales.
        if (! $hoy && $day->dayOfWeek !== CarbonImmutable::SATURDAY) {
            $t[] = $day->day % 2 === 0
                ? ['cajera5.demo@example.test', $this->central, 'Caja 5', 200]
                : ['cajera5.demo@example.test', $this->quilla, 'Caja 2', 150];
        }
        if ($hoy) $t[] = ['cajera5.demo@example.test', $this->quilla, 'Caja 2', 150];
        return $t;
    }

    private function jornada(CarbonImmutable $day, bool $hoy): void
    {
        $limite = $hoy ? $this->ahora->subMinutes(5) : $day->setTime(19, 30);
        $sabado = $day->dayOfWeek === CarbonImmutable::SATURDAY;

        foreach ($this->turnos($day, $hoy) as $i => [$email, $branch, $registerName, $opening]) {
            $user = $this->users[$email];
            $register = (int) DB::table('registers')->where('branch_id', $branch)->where('name', $registerName)->value('id');
            $open = $day->setTime(8, 0)->addMinutes($i * 7 + mt_rand(0, 20));
            if ($open->gte($limite)) continue;
            $this->at($open);
            $session = $this->pos->open($user, $register, $opening * 100);

            $closeAt = $sabado ? $day->setTime(13, 30)->addMinutes(mt_rand(0, 30)) : $day->setTime(18, 30)->addMinutes(mt_rand(0, 50));
            $end = $hoy ? $limite : $closeAt;
            $ventas = $hoy ? mt_rand(3, 7) : ($sabado ? mt_rand(5, 9) : mt_rand(8, 16));
            $span = max(1, $open->diffInMinutes($end) - 10);
            $momentos = [];
            for ($k = 0; $k < $ventas; $k++) $momentos[] = mt_rand(5, (int) $span);
            sort($momentos);

            $movimientoHecho = false;
            foreach ($momentos as $n => $min) {
                $this->at($open->addMinutes($min)->addSeconds(mt_rand(0, 59)));
                $this->venta($user, $session, $branch);
                if (! $movimientoHecho && ! $hoy && $n === intdiv($ventas, 2)) {
                    $movimientoHecho = true;
                    $this->movimientoEfectivo($user, $session);
                }
                if (! $hoy && $this->qrCount < 6 && mt_rand(1, 100) <= 4) $this->intentoQr($user, $session, $branch);
            }
            if ($hoy) continue;

            $this->at($closeAt);
            $this->cerrar($user, $session, $day);
        }
    }

    private function venta(int $user, int $session, int $branch): void
    {
        $disponibles = DB::table('stocks')->join('products', 'products.id', '=', 'stocks.product_id')
            ->where('stocks.branch_id', $branch)->where('products.active', true)
            ->where(fn ($q) => $q->where('stocks.mode', 'unlimited')->orWhere('stocks.units', '>', 0))
            ->get(['products.sku', 'products.sell_dozen', 'products.sell_box', 'products.units_per_box', 'stocks.mode', 'stocks.units']);
        if ($disponibles->isEmpty()) return;

        $lineas = mt_rand(1, 100) <= 55 ? 1 : (mt_rand(1, 100) <= 70 ? 2 : 3);
        $items = [];
        foreach ($disponibles->shuffle(mt_rand())->take($lineas) as $p) {
            $r = mt_rand(1, 100);
            if ($r <= 45) $item = ['presentation' => 'unit', 'quantity' => 1];
            elseif ($r <= 65) $item = ['presentation' => 'unit', 'quantity' => 2];
            elseif ($r <= 85) $item = ['presentation' => 'unit', 'quantity' => mt_rand(3, 8)];
            elseif ($r <= 95 && $p->sell_dozen) $item = ['presentation' => 'dozen', 'quantity' => 1];
            elseif ($p->sell_box && $p->units_per_box) $item = ['presentation' => 'box', 'quantity' => 1];
            else $item = ['presentation' => 'unit', 'quantity' => mt_rand(3, 6)];
            $units = $item['quantity'] * match ($item['presentation']) { 'unit' => 1, 'dozen' => 12, 'box' => (int) $p->units_per_box };
            if ($p->mode === 'controlled' && $units > (int) $p->units) $item = ['presentation' => 'unit', 'quantity' => min(2, (int) $p->units)];
            $items[] = ['sku' => $p->sku] + $item;
        }
        try {
            $total = $this->pos->quote($branch, $items)['total_cents'];
            $this->pos->sell($user, $session, $items, $this->recibido($total));
        } catch (ValidationException) {
            // Stock agotado por una venta anterior del mismo día: el cliente se lleva otra cosa.
        }
    }

    /** Billetes con que paga el cliente: exacto o redondeado hacia arriba. */
    private function recibido(int $total): int
    {
        if (mt_rand(1, 100) <= 30) return $total;
        foreach ([1000, 2000, 5000, 10000, 20000] as $step) {
            if (mt_rand(1, 100) <= 55 || $step === 20000) return (int) (ceil($total / $step) * $step) ?: $step;
        }
        return $total;
    }

    private function movimientoEfectivo(int $user, int $session): void
    {
        $r = mt_rand(1, 100);
        try {
            if ($r <= 25) $this->pos->cashMovement($user, $session, 'in', 10000, 'Cambio en monedas traído de administración');
            elseif ($r <= 45) $this->pos->cashMovement($user, $session, 'out', mt_rand(3, 8) * 1000, 'Pago de flete de mercadería');
            elseif ($r <= 55) $this->pos->cashMovement($user, $session, 'out', 1500, 'Compra de bolsas y cinta de embalaje');
            elseif ($r <= 62) $this->pos->cashMovement($user, $session, 'out', 50000, 'Retiro parcial entregado a administración');
        } catch (ValidationException) {
            // Efectivo insuficiente para el retiro: se omite.
        }
    }

    private function cerrar(int $user, int $session, CarbonImmutable $day): void
    {
        $s = DB::table('register_sessions')->where('id', $session)->first();
        $expected = $this->pos->totals($s)['expected_cash_cents'];
        $r = mt_rand(1, 100);

        // Un caso de cierre administrativo: la cajera se fue sin cerrar.
        if ($r <= 4 && ! DB::table('register_sessions')->where('forced_close', true)->exists()) {
            $this->at($day->setTime(20, 15));
            $this->pos->forceClose($this->admin, $session, $expected, 'La cajera se retiró sin cerrar; conteo hecho por administración');
            return;
        }
        if ($r <= 80) {
            $this->pos->close($user, $session, $expected);
        } elseif ($r <= 90) {
            $this->pos->close($user, $session, $expected + mt_rand(1, 4) * 500, 'Sobrante; posible vuelto no entregado a un cliente');
        } else {
            $this->pos->close($user, $session, max(0, $expected - mt_rand(1, 6) * 500), 'Faltante; se revisará con administración');
        }
    }

    /** Intentos QR de muestra: cancelados por el cliente y casos en revisión. QR sigue deshabilitado. */
    private function intentoQr(int $user, int $session, int $branch): void
    {
        $sku = DB::table('stocks')->join('products', 'products.id', '=', 'stocks.product_id')
            ->where('stocks.branch_id', $branch)->where('products.active', true)
            ->where(fn ($q) => $q->where('stocks.mode', 'unlimited')->orWhere('stocks.units', '>', 2))
            ->inRandomOrder()->value('products.sku');
        if (! $sku) return;
        $svc = app(QrAttemptService::class);
        $attempt = $svc->create($user, $session, [['sku' => $sku, 'presentation' => 'unit', 'quantity' => mt_rand(1, 3)]], 'demo-qr-'.$session.'-'.$this->qrCount);
        $this->qrCount++;
        if ($this->qrCount % 3 !== 0) {
            $svc->transition($user, $attempt->public_id, 'cancelled', 'El cliente prefirió pagar en efectivo');
            return;
        }
        $svc->transition($user, $attempt->public_id, 'generating');
        $svc->transition($user, $attempt->public_id, 'unknown');
        $svc->transition($user, $attempt->public_id, 'review', 'Sin respuesta del banco al generar el QR');
        // Simulación de demo: el caso queda en Incidencias QR sin bloquear el cierre de la caja.
        DB::table('qr_payment_attempts')->where('id', $attempt->id)->update(['active_session_id' => null, 'issue_code' => 'bank_timeout']);
    }

    private function reposicion(CarbonImmutable $day, bool $forzar = false): void
    {
        if (! $forzar && $day->day % 2 !== 0) return;
        $this->at($day->setTime(7, 40));
        foreach ([$this->central, $this->quilla] as $branch) {
            $bajos = DB::table('stocks')->join('products', 'products.id', '=', 'stocks.product_id')
                ->where('stocks.branch_id', $branch)->where('stocks.mode', 'controlled')->where('products.active', true)
                ->where('stocks.units', '<', 15)->whereNotIn('products.sku', ['JG-1021', 'JG-1031', 'JG-1019', 'JG-1029'])
                ->get(['products.id', 'products.units_per_box']);
            foreach ($bajos as $p) {
                $qty = max((int) $p->units_per_box, 24) * 2;
                $this->inv->movement($this->admin, $branch, (int) $p->id, 'entry', $qty, 'Ingreso de mercadería del contenedor');
            }
        }
    }

    /** Casos de stock bajo para las alertas: conteo físico de hoy. */
    private function stockBajo(): void
    {
        $this->at($this->ahora->subMinutes(2));
        foreach (['JG-1019' => 3, 'JG-1014' => 2, 'JG-1012' => 4] as $sku => $qty) {
            $id = (int) DB::table('products')->where('sku', $sku)->value('id');
            $this->inv->movement($this->admin, $this->central, $id, 'count', $qty, 'Conteo físico de control');
        }
    }

    private function eventosInventario(CarbonImmutable $day): void
    {
        $this->at($day->setTime(19, 50));
        $id = fn (string $sku) => (int) DB::table('products')->where('sku', $sku)->value('id');
        $units = fn (int $branch, string $sku) => (int) DB::table('stocks')->where('branch_id', $branch)->where('product_id', $id($sku))->value('units');

        if ($units($this->central, 'JG-1013') >= 2) $this->inv->movement($this->admin, $this->central, $id('JG-1013'), 'adjustment', -2, 'Cajas dañadas en el depósito');
        $this->inv->movement($this->admin, $this->central, $id('JG-1017'), 'count', max(0, $units($this->central, 'JG-1017') - 3), 'Conteo físico semanal');
        $this->inv->movement($this->admin, $this->central, $id('JG-1026'), 'adjustment', 6, 'Mercadería encontrada en depósito');
        $this->inv->changeMode($this->admin, $this->central, $id('JG-1007'), 'controlled', 40, 'Se empieza a controlar el stock de cometas');
    }
}

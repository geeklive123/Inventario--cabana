<?php
namespace App\Http\Controllers;

use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Bitácora de administración: solo lectura. No hay rutas para editar ni borrar registros. */
class AuditLogController extends Controller {
    private const TIMEZONE='America/La_Paz';

    /** Grupos del filtro "Tipo" → prefijos de acción. */
    private const CATEGORIES=[
        'products'=>['product.', 'pos.quick_price_'],
        'users'=>['user.', 'role.'],
        'access'=>['auth.'],
        'branches'=>['branch.', 'register.'],
        'cash'=>['register_session.', 'qr.', 'sale.'],
        'receipts'=>['receipt.', 'transfer.'],
        'bank'=>['bank.'],
    ];

    private function visible(Request $request) {
        $branches=DB::table('branch_user')->where('user_id', $request->user()->id)->pluck('branch_id');
        // Lo que no pertenece a una sucursal (productos, usuarios, accesos) lo ve toda la administración;
        // lo de una sucursal, solo quien la tiene asignada.
        return DB::table('audit_logs')->leftJoin('branches', 'branches.id', '=', 'audit_logs.branch_id')
            ->where(fn($q)=>$q->whereNull('audit_logs.branch_id')->orWhereIn('audit_logs.branch_id', $branches));
    }

    private static function row(object $r): array {
        $user=request()->user();
        $canSeeCost=$user !== null && ($user->role !== 'cashier' || app(\App\Services\RoleSections::class)->userAllows($user, 'edit-prices'));
        $changes=$r->changes === null ? [] : json_decode($r->changes, true);
        if (!$canSeeCost && is_array($changes)) {
            $changes=array_values(array_filter($changes, fn($c)=>!in_array($c['field'] ?? null, ['cost_cents', 'cost_usd_cents'], true)));
        }
        return ['id'=>(int)$r->id, 'created_at'=>$r->created_at, 'user_id'=>$r->user_id === null ? null : (int)$r->user_id,
            'user_name'=>$r->user_name, 'action'=>$r->action, 'subject_type'=>$r->subject_type,
            'subject_id'=>$r->subject_id === null ? null : (int)$r->subject_id, 'subject_label'=>$r->subject_label,
            'branch_id'=>$r->branch_id === null ? null : (int)$r->branch_id, 'branch_name'=>$r->branch_name,
            'changes'=>$changes,
            'meta'=>$r->meta === null ? (object)[] : json_decode($r->meta, true),
            // Desde qué dirección IP se hizo solo lo ve administración.
            'ip'=>$user?->role === 'admin' ? $r->ip : null];
    }

    private function page(Request $request, $query, array $params) {
        $page=$query->orderByDesc('audit_logs.created_at')->orderByDesc('audit_logs.id')
            ->paginate((int)($params['per_page'] ?? 50), ['audit_logs.*', 'branches.name as branch_name'], 'page', (int)($params['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(fn($r)=>self::row($r)));
        return response()->json($page);
    }

    public function index(Request $request) {
        $params=$request->validate([
            'q'=>'sometimes|nullable|string|max:255',
            'category'=>'sometimes|nullable|string|in:'.implode(',', array_keys(self::CATEGORIES)),
            'user_id'=>'sometimes|nullable|integer|min:1',
            'branch_id'=>'sometimes|nullable|integer|min:1',
            'from'=>'sometimes|nullable|string|date_format:Y-m-d',
            'to'=>'sometimes|nullable|string|date_format:Y-m-d',
            'page'=>'sometimes|integer|min:1|max:10000',
            'per_page'=>'sometimes|integer|min:1|max:100',
        ]);
        $query=$this->visible($request);
        if (!empty($params['category'])) {
            $prefixes=self::CATEGORIES[$params['category']];
            $query->where(function ($q) use ($prefixes) {
                foreach ($prefixes as $prefix) $q->orWhere('audit_logs.action', 'like', $prefix.'%');
            });
        }
        // Entrar y salir no es un cambio: sin filtro de tipo se omite (los intentos fallidos sí se muestran).
        else $query->whereNotIn('audit_logs.action', ['auth.login', 'auth.logout']);
        if (!empty($params['user_id'])) $query->where('audit_logs.user_id', (int)$params['user_id']);
        if (!empty($params['branch_id'])) $query->where('audit_logs.branch_id', (int)$params['branch_id']);
        if (!empty($params['from']))
            $query->where('audit_logs.created_at', '>=', CarbonImmutable::createFromFormat('!Y-m-d', $params['from'], self::TIMEZONE)->utc()->format('Y-m-d H:i:s'));
        if (!empty($params['to']))
            $query->where('audit_logs.created_at', '<', CarbonImmutable::createFromFormat('!Y-m-d', $params['to'], self::TIMEZONE)->addDay()->utc()->format('Y-m-d H:i:s'));
        $term=trim((string)($params['q'] ?? ''));
        if ($term !== '') {
            $like='%'.str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower($term, 'UTF-8')).'%';
            $query->where(fn($q)=>$q->whereRaw("LOWER(audit_logs.subject_label) LIKE ? ESCAPE '!'", [$like])
                ->orWhereRaw("LOWER(audit_logs.user_name) LIKE ? ESCAPE '!'", [$like])
                ->orWhereRaw("LOWER(branches.name) LIKE ? ESCAPE '!'", [$like]));
        }
        return $this->page($request, $query, $params);
    }

    /** Historial de cambios de un producto (precios, datos, activación), para su ficha. */
    public function product(Request $request, int $product) {
        abort_unless(DB::table('products')->where('id', $product)->exists(), 404);
        $params=$request->validate(['page'=>'sometimes|integer|min:1|max:10000', 'per_page'=>'sometimes|integer|min:1|max:100']);
        $query=$this->visible($request)->where('audit_logs.subject_type', 'product')->where('audit_logs.subject_id', $product);
        return $this->page($request, $query, $params);
    }
}

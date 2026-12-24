<?php

namespace App\Http\Controllers;

use App\Services\InventoryService;
use Carbon\CarbonImmutable;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ReportController extends Controller
{
    private const REPORT_TIMEZONE = 'America/La_Paz';
    private function access(Request $request, int $branch, bool $financial = false): void
    {
        app(InventoryService::class)->authorize((int) $request->user()->id, $branch);
        if (!$financial) return;
        // El Panel de administración muestra las ventas del día con estos mismos reportes.
        $views=match ($request->user()->role) { 'admin'=>['reports','dashboard'], 'warehouse'=>['reports'], default=>[] };
        abort_unless(app(\App\Services\RoleSections::class)->userAllows($request->user(),...$views),403);
    }

    private function params(Request $request, array $extra = []): array
    {
        // Primero el tipo: after_or_equal compara con "from" y fallaría (500) si llega una lista.
        $request->validate(['from'=>'bail|required|string|date_format:Y-m-d', 'to'=>'bail|required|string|date_format:Y-m-d']);
        $data = $request->validate(array_merge([
            'from'=>'bail|required|string|date_format:Y-m-d', 'to'=>'bail|required|string|date_format:Y-m-d|after_or_equal:from',
            'page'=>'sometimes|integer|min:1|max:10000', 'per_page'=>'sometimes|integer|min:1|max:100',
        ], $extra));
        $calendarStart = CarbonImmutable::createFromFormat('!Y-m-d', $data['from'], 'UTC');
        $calendarEnd = CarbonImmutable::createFromFormat('!Y-m-d', $data['to'], 'UTC')->addDay();
        if ($calendarStart->diffInDays($calendarEnd) > 366) throw ValidationException::withMessages(['to'=>'El período máximo es de 366 días.']);
        $start = CarbonImmutable::createFromFormat('!Y-m-d', $data['from'], self::REPORT_TIMEZONE)->utc();
        $end = CarbonImmutable::createFromFormat('!Y-m-d', $data['to'], self::REPORT_TIMEZONE)->addDay()->utc();
        $changes = (new \DateTimeZone(self::REPORT_TIMEZONE))->getTransitions($start->timestamp, $end->timestamp - 1);
        if ($changes === false || count($changes) !== 1) throw ValidationException::withMessages(['from'=>'El período incluye un cambio histórico de horario; debe revisarse antes de consultar.']);
        $data['offset_seconds'] = $changes[0]['offset'];
        $data['start'] = $start->format('Y-m-d H:i:s');
        $data['end'] = $end->format('Y-m-d H:i:s');
        return $data;
    }

    private function integer($value): int
    {
        $text = (string) $value;
        $magnitude = ltrim(ltrim($text, '-'), '0');
        if (!preg_match('/\A-?\d+\z/D', $text) || strlen($magnitude) > 16
            || (strlen($magnitude) === 16 && strcmp($magnitude, '9007199254740991') > 0)) {
            throw ValidationException::withMessages(['report'=>'El total supera el rango entero seguro del reporte.']);
        }
        return (int) $text;
    }

    private function page($query, Request $request, array $params, array $numbers)
    {
        $page = $query->paginate((int) ($params['per_page'] ?? 25), ['*'], 'page', (int) ($params['page'] ?? 1));
        $page->appends($request->query());
        $page->setCollection($page->getCollection()->map(function ($row) use ($numbers) {
            foreach ($numbers as $field) if ($row->$field !== null) $row->$field = $this->integer($row->$field);
            return $row;
        }));
        return $page;
    }

    private function snapshot(callable $callback)
    {
        try {
            return DB::transaction($callback);
        } catch (QueryException $e) {
            if (DB::getDriverName() === 'sqlite' && str_contains(strtolower($e->getMessage()), 'integer overflow')) {
                throw ValidationException::withMessages(['report'=>'El total supera el rango entero seguro del reporte.']);
            }
            throw $e;
        }
    }

    private function salesQuery(int $branch, array $p)
    {
        $query = DB::table('sales')->join('register_sessions as rs','sales.register_session_id','=','rs.id')
            ->join('registers as r','rs.register_id','=','r.id')->join('users as u','rs.user_id','=','u.id')
            ->where('r.branch_id',$branch)->where('sales.created_at','>=',$p['start'])->where('sales.created_at','<',$p['end']);
        if (isset($p['register_id'])) $query->where('r.id',$p['register_id']);
        if (isset($p['cashier_id'])) $query->where('rs.user_id',$p['cashier_id']);
        return $query;
    }

    /**
     * Devoluciones por la fecha en que se hicieron, atribuidas a la caja y la cajera de la venta.
     * Lo vendido no cambia hacia atrás: un período ya informado sigue dando el mismo total.
     */
    private function returnsQuery(int $branch, array $p)
    {
        $query = DB::table('sale_returns as sr')->join('sales','sales.id','=','sr.sale_id')
            ->join('register_sessions as rs','sales.register_session_id','=','rs.id')
            ->join('registers as r','rs.register_id','=','r.id')->join('users as u','rs.user_id','=','u.id')
            ->where('r.branch_id',$branch)->where('sr.created_at','>=',$p['start'])->where('sr.created_at','<',$p['end']);
        if (isset($p['register_id'])) $query->where('r.id',$p['register_id']);
        if (isset($p['cashier_id'])) $query->where('rs.user_id',$p['cashier_id']);
        return $query;
    }

    public function sales(Request $request, int $branch)
    {
        $this->access($request,$branch,true);
        $p=$this->params($request,['register_id'=>'sometimes|integer|min:1','cashier_id'=>'sometimes|integer|min:1']);
        return $this->snapshot(function () use ($request,$branch,$p) {
            $base=$this->salesQuery($branch,$p);
            $cashExpr="CASE WHEN sales.payment_method='cash' THEN sales.total_cents-sales.credit_cents WHEN sales.payment_method='mixed' THEN COALESCE(sales.cash_amount_cents,0) ELSE 0 END";
            $cardExpr="CASE WHEN sales.payment_method='card' THEN COALESCE(sales.card_amount_cents,sales.total_cents) ELSE 0 END";
            $qrExpr="CASE WHEN sales.payment_method='qr' THEN sales.total_cents WHEN sales.payment_method='mixed' THEN COALESCE(sales.qr_amount_cents,0) ELSE 0 END";
            $total=(clone $base)->selectRaw("COUNT(*) AS sales_count, COALESCE(SUM(sales.total_cents),0) AS total_cents, COALESCE(SUM(sales.discount_cents),0) AS discount_cents, COALESCE(SUM($cashExpr),0) AS cash_cents, COALESCE(SUM($cardExpr),0) AS card_cents, COALESCE(SUM($qrExpr),0) AS qr_cents")->first();
            $driver=DB::getDriverName();
            if ($driver === 'sqlite') { $dateExpr="date(sales.created_at, ?)"; $offset=$p['offset_seconds'].' seconds'; }
            elseif (in_array($driver,['mysql','mariadb'],true)) { $dateExpr='DATE(DATE_ADD(sales.created_at, INTERVAL ? SECOND))'; $offset=$p['offset_seconds']; }
            else throw ValidationException::withMessages(['report'=>'Motor de reportes no compatible.']);
            // Subconsulta proyectando sale_date con un solo enlace de parámetro: compatible con ONLY_FULL_GROUP_BY estricto en MySQL 8 y con SQLite.
            $rowsSub=(clone $base)->selectRaw(
                "$dateExpr AS sale_date, r.id AS register_id, r.name AS register_name, u.id AS cashier_id, u.name AS cashier_name, 1 AS sales_count, COALESCE(sales.discount_cents,0) AS discount_cents, ($cashExpr) AS cash_cents, ($cardExpr) AS card_cents, ($qrExpr) AS qr_cents, sales.total_cents AS total_cents, 0 AS returned_cents",
                [$offset]
            );
            $returns=$this->returnsQuery($branch,$p);
            $returned=(clone $returns)->selectRaw('COUNT(*) AS returns_count, COALESCE(SUM(sr.total_cents),0) AS returned_cents')->first();
            $rowsSub->unionAll($returns->selectRaw(
                str_replace('sales.created_at','sr.created_at',$dateExpr).' AS sale_date, r.id, r.name, u.id, u.name, 0, 0, 0, 0, 0, 0, sr.total_cents',[$offset]
            ));
            $query=DB::query()->fromSub($rowsSub,'sr')
                ->selectRaw('sr.sale_date, sr.register_id, sr.register_name, sr.cashier_id, sr.cashier_name, SUM(sr.sales_count) AS sales_count, COALESCE(SUM(sr.discount_cents),0) AS discount_cents, COALESCE(SUM(sr.cash_cents),0) AS cash_cents, COALESCE(SUM(sr.card_cents),0) AS card_cents, COALESCE(SUM(sr.qr_cents),0) AS qr_cents, SUM(sr.total_cents) AS total_cents, SUM(sr.returned_cents) AS returned_cents')
                ->groupBy('sr.sale_date','sr.register_id','sr.register_name','sr.cashier_id','sr.cashier_name')
                ->orderBy('sr.sale_date')->orderBy('sr.register_id')->orderBy('sr.cashier_id');
            return response()->json(['branch_id'=>$branch,'from'=>$p['from'],'to'=>$p['to'],'timezone'=>self::REPORT_TIMEZONE,
                'summary'=>['sales_count'=>$this->integer($total->sales_count),'total_cents'=>$this->integer($total->total_cents),'discount_cents'=>$this->integer($total->discount_cents),'cash_cents'=>$this->integer($total->cash_cents),'card_cents'=>$this->integer($total->card_cents),'qr_cents'=>$this->integer($total->qr_cents),
                    'returns_count'=>$this->integer($returned->returns_count),'returned_cents'=>$this->integer($returned->returned_cents),'net_cents'=>$this->integer($total->total_cents-$returned->returned_cents)],
                'details'=>$this->page($query,$request,$p,['register_id','cashier_id','sales_count','discount_cents','cash_cents','card_cents','qr_cents','total_cents','returned_cents'])]);
        });
    }

    public function products(Request $request, int $branch)
    {
        $this->access($request,$branch,true);
        $p=$this->params($request,['register_id'=>'sometimes|integer|min:1','cashier_id'=>'sometimes|integer|min:1']);
        return $this->snapshot(function () use ($request,$branch,$p) {
            $base=$this->salesQuery($branch,$p)->join('sale_lines as l','l.sale_id','=','sales.id');
            $total=(clone $base)->selectRaw('COALESCE(SUM(l.units),0) AS units, COALESCE(SUM(l.discount_cents),0) AS discount_cents, COALESCE(SUM(l.subtotal_cents),0) AS total_cents')->first();
            $returns=$this->returnsQuery($branch,$p)->join('sale_return_lines as rl','rl.sale_return_id','=','sr.id')->join('sale_lines as l','l.id','=','rl.sale_line_id');
            $returned=(clone $returns)->selectRaw('COALESCE(SUM(rl.units),0) AS units, COALESCE(SUM(rl.amount_cents),0) AS cents')->first();
            $rows=(clone $base)->selectRaw('l.sku, l.name, l.product_id, l.units, COALESCE(l.discount_cents,0) AS discount_cents, l.subtotal_cents AS total_cents, 0 AS returned_units, 0 AS returned_cents')
                ->unionAll($returns->selectRaw('l.sku, l.name, l.product_id, 0, 0, 0, rl.units, rl.amount_cents'));
            $query=DB::query()->fromSub($rows,'l')->selectRaw('l.sku, MAX(l.name) AS name, COUNT(DISTINCT l.product_id) AS product_count, SUM(l.units) AS units, SUM(l.discount_cents) AS discount_cents, SUM(l.total_cents) AS total_cents, SUM(l.returned_units) AS returned_units, SUM(l.returned_cents) AS returned_cents')
                ->groupBy('l.sku')->orderByDesc('units')->orderByDesc('total_cents')->orderBy('l.sku');
            return response()->json(['branch_id'=>$branch,'from'=>$p['from'],'to'=>$p['to'],'timezone'=>self::REPORT_TIMEZONE,
                'summary'=>['units'=>$this->integer($total->units),'discount_cents'=>$this->integer($total->discount_cents),'total_cents'=>$this->integer($total->total_cents),
                    'returned_units'=>$this->integer($returned->units),'returned_cents'=>$this->integer($returned->cents)],
                'details'=>$this->page($query,$request,$p,['product_count','units','discount_cents','total_cents','returned_units','returned_cents'])]);
        });
    }

    /** Productos activos sin ninguna venta en el período en esta sucursal. Una venta anulada no cuenta. Solo lectura. */
    public function stagnantProducts(Request $request, int $branch)
    {
        $this->access($request,$branch,true);
        $p=$this->params($request);
        return $this->snapshot(function () use ($request,$branch,$p) {
            $void=fn($q)=>$q->selectRaw('1')->from('sale_returns as v')->whereColumn('v.sale_id','ll.sale_id')->where('v.kind','void');
            $sold=$this->salesQuery($branch,$p)->join('sale_lines as ll','ll.sale_id','=','sales.id')->whereNotExists($void)->select('ll.product_id')->whereNotNull('ll.product_id');
            $lastSale=DB::table('sale_lines as ll')->join('sales as s','ll.sale_id','=','s.id')
                ->join('register_sessions as lrs','s.register_session_id','=','lrs.id')->join('registers as lr','lrs.register_id','=','lr.id')
                ->where('lr.branch_id',$branch)->whereColumn('ll.product_id','p.id')->whereNotExists($void)->selectRaw('MAX(s.created_at)');
            $base=DB::table('products as p')
                ->leftJoin('stocks as st',fn($j)=>$j->on('st.product_id','=','p.id')->where('st.branch_id','=',$branch))
                ->where('p.active',true)->whereNotIn('p.id',$sold);
            $total=(clone $base)->selectRaw("COUNT(*) AS products, COALESCE(SUM(CASE WHEN st.mode='controlled' THEN st.units ELSE 0 END),0) AS units, COALESCE(SUM(CASE WHEN st.mode='controlled' THEN st.units * COALESCE(p.cost_cents,0) ELSE 0 END),0) AS cost_cents")->first();
            $query=(clone $base)->select('p.id as product_id','p.sku','p.name','p.category','p.retail_cents')
                ->selectRaw("CASE WHEN st.mode='controlled' THEN st.units ELSE NULL END AS units")
                ->selectSub($lastSale,'last_sale_at')
                ->orderByRaw("CASE WHEN st.mode='controlled' THEN st.units ELSE -1 END DESC")->orderBy('p.name')->orderBy('p.id');
            return response()->json(['branch_id'=>$branch,'from'=>$p['from'],'to'=>$p['to'],'timezone'=>self::REPORT_TIMEZONE,
                'summary'=>['products'=>$this->integer($total->products),'units'=>$this->integer($total->units),'cost_cents'=>$this->integer($total->cost_cents)],
                'details'=>$this->page($query,$request,$p,['product_id','retail_cents','units'])]);
        });
    }

    private function cashEvents(int $branch)
    {
        $sessions=fn()=>DB::table('register_sessions as rs')->join('registers as r','rs.register_id','=','r.id')
            ->join('users as cashier','rs.user_id','=','cashier.id')->where('r.branch_id',$branch);
        $common='rs.id AS session_id, r.id AS register_id, r.name AS register_name, cashier.id AS cashier_id, cashier.name AS cashier_name';
        $opening=$sessions()->selectRaw("rs.id AS event_id, 'opening' AS event_type, rs.opened_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, rs.opening_cents AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, NULL AS reason");
        $sale=$sessions()->join('sales as s','s.register_session_id','=','rs.id')->where('s.payment_method','cash')
            ->selectRaw("s.id AS event_id, 'cash_sale' AS event_type, s.created_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, s.total_cents-s.credit_cents AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, NULL AS reason");
        $card=$sessions()->join('sales as s','s.register_session_id','=','rs.id')->where('s.payment_method','card')
            ->selectRaw("s.id AS event_id, 'card_sale' AS event_type, s.created_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, COALESCE(s.card_amount_cents,s.total_cents) AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, NULL AS reason");
        $qr=$sessions()->join('sales as s','s.register_session_id','=','rs.id')->where('s.payment_method','qr')
            ->selectRaw("s.id AS event_id, 'qr_sale' AS event_type, s.created_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, s.total_cents AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, NULL AS reason");
        $mixedCash=$sessions()->join('sales as s','s.register_session_id','=','rs.id')->where('s.payment_method','mixed')
            ->selectRaw("s.id AS event_id, 'cash_sale' AS event_type, s.created_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, COALESCE(s.cash_amount_cents,0) AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, 'Pago mixto (porción efectivo)' AS reason");
        $mixedQr=$sessions()->join('sales as s','s.register_session_id','=','rs.id')->where('s.payment_method','mixed')
            ->selectRaw("s.id AS event_id, 'qr_sale' AS event_type, s.created_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, COALESCE(s.qr_amount_cents,0) AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, 'Pago mixto (porción QR)' AS reason");
        $movement=$sessions()->join('cash_movements as m','m.register_session_id','=','rs.id')->join('users as actor','m.user_id','=','actor.id')
            ->selectRaw("m.id AS event_id, m.type AS event_type, m.created_at AS occurred_at, $common, actor.id AS actor_id, actor.name AS actor_name, m.amount_cents AS amount_cents, NULL AS expected_cents, NULL AS difference_cents, m.reason AS reason");
        $close=$sessions()->whereNotNull('rs.closed_at')
            ->selectRaw("rs.id AS event_id, 'closing' AS event_type, rs.closed_at AS occurred_at, $common, cashier.id AS actor_id, cashier.name AS actor_name, rs.counted_cents AS amount_cents, rs.expected_cents AS expected_cents, rs.difference_cents AS difference_cents, NULL AS reason");
        return $opening->unionAll($sale)->unionAll($card)->unionAll($qr)->unionAll($mixedCash)->unionAll($mixedQr)->unionAll($movement)->unionAll($close);
    }

    public function cash(Request $request, int $branch)
    {
        $this->access($request,$branch,true);
        $p=$this->params($request,['register_id'=>'sometimes|integer|min:1','cashier_id'=>'sometimes|integer|min:1',
            'type'=>'sometimes|in:opening,cash_sale,card_sale,qr_sale,in,out,closing']);
        return $this->snapshot(function () use ($request,$branch,$p) {
            $base=DB::query()->fromSub($this->cashEvents($branch),'events')->where('occurred_at','>=',$p['start'])->where('occurred_at','<',$p['end']);
            if (isset($p['register_id'])) $base->where('register_id',$p['register_id']);
            if (isset($p['cashier_id'])) $base->where('cashier_id',$p['cashier_id']);
            $summary=[];
            foreach (['opening','cash_sale','card_sale','qr_sale','in','out','closing'] as $type) $summary[$type]=['count'=>0,'known_amount_cents'=>0,'unknown_amount_count'=>0];
            $rows=(clone $base)->selectRaw('event_type, COUNT(*) AS event_count, COALESCE(SUM(amount_cents),0) AS amount, SUM(CASE WHEN amount_cents IS NULL THEN 1 ELSE 0 END) AS unknown_count')->groupBy('event_type')->get();
            foreach ($rows as $row) if (isset($summary[$row->event_type])) $summary[$row->event_type]=['count'=>$this->integer($row->event_count),'known_amount_cents'=>$this->integer($row->amount),'unknown_amount_count'=>$this->integer($row->unknown_count)];
            $closing=(clone $base)->where('event_type','closing')->selectRaw('COALESCE(SUM(difference_cents),0) AS known_difference, SUM(CASE WHEN difference_cents IS NULL THEN 1 ELSE 0 END) AS unknown_difference, SUM(CASE WHEN expected_cents IS NULL THEN 1 ELSE 0 END) AS unknown_expected')->first();
            $summary['closing']['known_difference_cents']=$this->integer($closing->known_difference);
            $summary['closing']['unknown_difference_count']=$this->integer($closing->unknown_difference ?? 0);
            $summary['closing']['unknown_expected_count']=$this->integer($closing->unknown_expected ?? 0);
            if (isset($p['type'])) $base->where('event_type',$p['type']);
            $base->orderByDesc('occurred_at')->orderBy('event_type')->orderByDesc('event_id');
            return response()->json(['branch_id'=>$branch,'from'=>$p['from'],'to'=>$p['to'],'timezone'=>self::REPORT_TIMEZONE,'summary'=>$summary,
                'events'=>$this->page($base,$request,$p,['event_id','session_id','register_id','cashier_id','actor_id','amount_cents','expected_cents','difference_cents'])]);
        });
    }

    public function inventoryMovements(Request $request, int $branch)
    {
        $this->access($request,$branch);
        $p=$this->params($request,['product_id'=>'sometimes|integer|min:1','user_id'=>'sometimes|integer|min:1',
            'type'=>'sometimes|in:initial,mode_change,entry,adjustment,count,sale,sale_return,transfer_in,transfer_out']);
        $query=DB::table('inventory_movements as m')->join('products as p','m.product_id','=','p.id')->join('users as u','m.user_id','=','u.id')
            ->where('m.branch_id',$branch)->where('m.created_at','>=',$p['start'])->where('m.created_at','<',$p['end']);
        if (!in_array($request->user()->role,['admin','warehouse'],true)) $query->where('p.active',true);
        foreach (['product_id','user_id','type'] as $field) if (isset($p[$field])) $query->where('m.'.$field,$p[$field]);
        $query->select('m.id','m.branch_id','m.product_id','p.sku','p.name as product_name','m.user_id','u.name as user_name',
            'm.sale_id','m.type','m.reason','m.mode_before','m.mode_after','m.delta_units','m.quantity_units','m.units_before','m.units_after','m.created_at')
            ->orderByDesc('m.created_at')->orderByDesc('m.id');
        return response()->json(['branch_id'=>$branch,'from'=>$p['from'],'to'=>$p['to'],'timezone'=>self::REPORT_TIMEZONE,
            'movements'=>$this->page($query,$request,$p,['id','branch_id','product_id','user_id','sale_id','delta_units','quantity_units','units_before','units_after'])]);
    }
}

<?php
namespace App\Services;

use App\Support\TextInput;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Otros códigos de barras de un producto. Un código identifica a un solo producto:
 * no puede repetirse entre productos ni coincidir con el SKU de otro.
 */
class ProductBarcodes {
    public const MAX=30;

    /** Producto con ese código exacto: primero por SKU y después por sus otros códigos. */
    public static function find(string $code): ?object {
        $p=DB::table('products')->where('sku',$code)->first();
        if ($p && $p->sku === $code) return $p;
        $row=DB::table('product_barcodes')->where('code',$code)->first();
        return $row && $row->code === $code ? DB::table('products')->where('id',$row->product_id)->first() : null;
    }

    /** @return Collection<int,list<string>> */
    public static function of(iterable $products): Collection {
        return DB::table('product_barcodes')->whereIn('product_id',collect($products))->orderBy('id')->get()
            ->groupBy('product_id')->map(fn($rows)=>$rows->pluck('code')->all());
    }

    /** Condición de búsqueda: algún código del producto contiene el texto. $pattern ya viene escapado con «!». */
    public static function matching(string $pattern): \Closure {
        return fn($q)=>$q->selectRaw('1')->from('product_barcodes')->whereColumn('product_barcodes.product_id','products.id')
            ->whereRaw("product_barcodes.code LIKE ? ESCAPE '!'",[$pattern]);
    }

    /** El SKU no puede ser uno de los otros códigos de otro producto. */
    public static function skuIsFree(?int $product): \Closure {
        return function (string $attribute, mixed $value, \Closure $fail) use ($product) {
            if (!is_string($value)) return;
            $owner=DB::table('product_barcodes as b')->join('products as p','p.id','=','b.product_id')->whereRaw('LOWER(b.code) = LOWER(?)',[$value])
                ->when($product !== null,fn($q)=>$q->where('p.id','!=',$product))->first(['p.name','p.sku']);
            if ($owner) $fail("Ese código ya es de «{$owner->name}» (SKU {$owner->sku}).");
        };
    }

    /** Limpia y valida la lista recibida. @return list<string> */
    public static function clean(array $codes, string $sku, ?int $product): array {
        $clean=[];
        foreach ($codes as $code) {
            $code=(string)TextInput::trim($code); $key=TextInput::key($code);
            if ($code === '' || isset($clean[$key])) continue;
            if ($key === TextInput::key($sku)) self::fail("El código {$code} ya es el SKU de este producto.");
            $clean[$key]=$code;
        }
        foreach ($clean as $code) {
            $owner=DB::table('products as p')->leftJoin('product_barcodes as b','b.product_id','=','p.id')
                ->where(fn($q)=>$q->whereRaw('LOWER(TRIM(p.sku)) = LOWER(?)',[$code])->orWhereRaw('LOWER(b.code) = LOWER(?)',[$code]))
                ->when($product !== null,fn($q)=>$q->where('p.id','!=',$product))->first(['p.name','p.sku']);
            if ($owner) self::fail("El código {$code} ya es de «{$owner->name}» (SKU {$owner->sku}).");
        }
        return array_values($clean);
    }

    /** Deja exactamente estos códigos; los que no cambian conservan su fila. */
    public static function sync(int $product, array $codes): void {
        // Se compara en PHP: MySQL no distingue mayúsculas y dejaría la fila anterior.
        $current=self::of([$product])->get($product,[]);
        DB::table('product_barcodes')->where('product_id',$product)->whereIn('code',array_values(array_diff($current,$codes)))->delete();
        foreach (array_diff($codes,$current) as $code)
            DB::table('product_barcodes')->insert(['product_id'=>$product,'code'=>$code,'created_at'=>now()]);
    }

    private static function fail(string $message): never { throw ValidationException::withMessages(['barcodes'=>$message]); }
}

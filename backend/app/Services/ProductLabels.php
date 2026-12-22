<?php
namespace App\Services;

use App\Support\TextInput;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** Categorías y marcas: las que usan los productos más las creadas a mano que aún no se usan. */
class ProductLabels {
    /** Marca por defecto de los productos nuevos: siempre existe y no se renombra ni elimina. */
    public const DEFAULT_BRAND='Genérico';

    /** Clave para reconocer el mismo nombre aunque cambien mayúsculas, tildes o espacios. */
    public static function key(string $name): string {
        return (string)preg_replace('/\s+/u',' ',Str::ascii(TextInput::key($name)));
    }

    public static function isDefault(string $type, string $name): bool {
        return $type === 'brand' && self::key($name) === self::key(self::DEFAULT_BRAND);
    }

    /** @return list<array{name:string,products:int}> */
    public function list(string $type): array {
        // $type llega validado por la ruta (category|brand) y coincide con la columna del producto.
        $rows=DB::table('products')->whereNotNull($type)->where($type,'!=','')
            ->groupBy($type)->selectRaw("$type as name, COUNT(*) as products")->get()
            ->map(fn($r)=>['name'=>(string)$r->name,'products'=>(int)$r->products])->all();
        $keys=array_flip(array_map(fn($r)=>self::key($r['name']),$rows));
        $extra=DB::table('product_labels')->where('type',$type)->orderBy('id')->pluck('name')->all();
        if ($type === 'brand') $extra[]=self::DEFAULT_BRAND;
        foreach ($extra as $name) {
            if (isset($keys[self::key($name)])) continue;
            $keys[self::key($name)]=true;
            $rows[]=['name'=>$name,'products'=>0];
        }
        usort($rows,fn($a,$b)=>strcmp(self::key($a['name']),self::key($b['name'])) ?: strcmp($a['name'],$b['name']));
        return $rows;
    }

    public function create(string $type, string $name): void {
        DB::transaction(function () use ($type,$name) {
            $twin=$this->twin($type,$name);
            if ($twin !== null) throw ValidationException::withMessages(['name'=>"Ya existe «{$twin}»."]);
            $this->remember($type,$name);
            AuditLog::record("product.{$type}_created",['type'=>'product_label','id'=>null,'label'=>$name]);
        });
    }

    /** Renombra en todos los productos. Si el nombre nuevo ya existe, los une solo cuando $merge es verdadero. */
    public function rename(string $type, string $name, string $newName, bool $merge): int {
        return DB::transaction(function () use ($type,$name,$newName,$merge) {
            $this->assertEditable($type,$name);
            $twin=$this->twin($type,$newName,$name);
            if ($twin !== null && !$merge) {
                throw ValidationException::withMessages(['new_name'=>"Ya existe «{$twin}». Confirma si quieres unirlas."]);
            }
            $target=$twin ?? $newName;
            if ($target === $name) return 0;
            $moved=$this->move($type,$name,$target);
            if ($twin === null) $this->remember($type,$target);
            AuditLog::record($twin === null ? "product.{$type}_renamed" : "product.{$type}_merged",
                ['type'=>'product_label','id'=>null,'label'=>$name],
                [['field'=>$type,'from'=>$name,'to'=>$target]],['lines'=>$moved]);
            return $moved;
        });
    }

    /** Elimina. Si hay productos que la usan hay que decir a cuál pasan ($hasTarget); null los deja sin asignar. */
    public function remove(string $type, string $name, bool $hasTarget, ?string $moveTo): int {
        return DB::transaction(function () use ($type,$name,$hasTarget,$moveTo) {
            $this->assertEditable($type,$name);
            $used=DB::table('products')->where($type,$name)->count();
            if ($used>0 && !$hasTarget) {
                throw ValidationException::withMessages(['move_to'=>"La usan {$used} productos. Elige a cuál pasarlos."]);
            }
            if ($moveTo !== null) {
                $names=array_column($this->list($type),'name');
                if ($moveTo === $name || !in_array($moveTo,$names,true)) {
                    throw ValidationException::withMessages(['move_to'=>'Elige una opción de la lista.']);
                }
            }
            $moved=$this->move($type,$name,$moveTo);
            AuditLog::record("product.{$type}_deleted",['type'=>'product_label','id'=>null,'label'=>$name],
                $moved>0 ? [['field'=>$type,'from'=>$name,'to'=>$moveTo]] : [],['lines'=>$moved]);
            return $moved;
        });
    }

    private function move(string $type, string $from, ?string $to): int {
        $moved=DB::table('products')->where($type,$from)->update([$type=>$to,'updated_at'=>now()]);
        DB::table('product_labels')->where('type',$type)->where('name',$from)->delete();
        return $moved;
    }

    private function remember(string $type, string $name): void {
        DB::table('product_labels')->insertOrIgnore(['type'=>$type,'name'=>$name,'created_at'=>now(),'updated_at'=>now()]);
    }

    private function twin(string $type, string $name, ?string $except=null): ?string {
        foreach ($this->list($type) as $row) {
            if ($row['name'] !== $except && self::key($row['name']) === self::key($name)) return $row['name'];
        }
        return null;
    }

    private function assertEditable(string $type, string $name): void {
        if (self::isDefault($type,$name)) {
            throw ValidationException::withMessages(['name'=>'«'.self::DEFAULT_BRAND.'» es la marca por defecto y no se puede cambiar.']);
        }
        if (!in_array($name,array_column($this->list($type),'name'),true)) {
            throw ValidationException::withMessages(['name'=>'Ya no existe. Actualiza la página.']);
        }
    }
}

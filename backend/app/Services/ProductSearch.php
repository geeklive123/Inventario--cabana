<?php
namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * Buscador de productos tolerante: ignora tildes, guiones y orden de las palabras, entiende plurales y
 * errores de tipeo, y ordena por parecido. Se calcula en PHP sobre el catálogo (miles de productos), así
 * funciona igual en SQLite y MySQL sin un servidor de búsqueda aparte.
 */
class ProductSearch {
    private const ACCENTS=['á'=>'a','à'=>'a','ä'=>'a','â'=>'a','ã'=>'a','é'=>'e','è'=>'e','ë'=>'e','ê'=>'e','í'=>'i','ì'=>'i','ï'=>'i','î'=>'i',
        'ó'=>'o','ò'=>'o','ö'=>'o','ô'=>'o','õ'=>'o','ú'=>'u','ù'=>'u','ü'=>'u','û'=>'u','ñ'=>'n','ç'=>'c'];
    private const STOPWORDS=['de','del','la','el','los','las','un','una','con','para','por','y','en','a','al'];
    private const MAX_WORDS=8;
    /** Cuántos resultados se ordenan por parecido; el resto va detrás. */
    private const RANKED=300;

    /** @var list<array{id:int,codes:list<string>,raw:string,name:list<array{string,string}>,extra:list<array{string,string}>,joined:string}> */
    private array $docs=[];

    /**
     * Productos que coinciden, del más al menos parecido. null si no hay nada que buscar.
     * @param bool $nameOnly solo mira el nombre (filtro «Nombre» de la edición masiva)
     * @return list<int>|null
     */
    public function ids(?string $term, bool $nameOnly=false): ?array {
        $term=trim((string)$term);
        if ($term === '') return null;
        $this->load($nameOnly);
        $raw=self::plain($term); $words=self::words($raw); $joined=self::join($raw);
        $useful=array_values(array_diff($words,self::STOPWORDS));
        $words=array_slice($useful ?: $words,0,self::MAX_WORDS);

        $whole=[];
        foreach ($this->docs as $i=>$doc) if (($score=self::wholeScore($doc,$raw,$joined)) > 0) $whole[$i]=$score;
        if ($words === []) return $this->rank($whole);

        $matches=[];
        foreach ($words as $word) $matches[]=$this->direct($word) ?: $this->similar($word);
        $all=$this->combine($matches,count($words));
        // Una palabra mal escrita puede existir en otro producto: se intenta también por parecido.
        if ($all === [] && $whole === [] && count($words) > 1) {
            foreach ($words as $n=>$word) $matches[$n]+=$this->similar($word);
            $all=$this->combine($matches,count($words));
            // Ninguno tiene todas las palabras: valen los que tienen la mayoría. Un código suelto (sin espacios) no se aproxima.
            if (preg_match('/\s/',$raw)) for ($need=count($words)-1; $all === [] && $need >= max(1,(int)ceil(count($words)/2)); $need--) $all=$this->combine($matches,$need);
        }
        foreach ($whole as $i=>$score) $all[$i]=($all[$i] ?? 0)+$score;
        return $this->rank($all);
    }

    /** Filtra una consulta sobre `products` y, si se pide, la ordena por parecido. */
    public function apply($query, ?string $term, bool $ranked=false, bool $nameOnly=false): void {
        $ids=$this->ids($term,$nameOnly);
        if ($ids === null) return;
        $query->whereIntegerInRaw('products.id',$ids);
        if (!$ranked || count($ids) < 2) return;
        $case='';
        foreach (array_slice($ids,0,self::RANKED) as $position=>$id) $case.=" WHEN {$id} THEN {$position}";
        $query->orderByRaw("CASE products.id{$case} ELSE ".self::RANKED.' END');
    }

    private function load(bool $nameOnly): void {
        $codes=$nameOnly ? collect() : DB::table('product_barcodes')->get(['product_id','code'])->groupBy('product_id');
        $this->docs=[];
        foreach (DB::table('products')->orderBy('name')->orderBy('id')->get(['id','name','sku','factory_code','category','brand']) as $p) {
            $name=self::plain($p->name);
            $own=$nameOnly ? [] : array_filter([$p->sku,...($codes->get($p->id)?->pluck('code')->all() ?? []),$p->factory_code],fn($c)=>(string)$c !== '');
            $extra=$nameOnly ? '' : self::plain($p->category.' '.$p->brand);
            $this->docs[]=['id'=>(int)$p->id,'codes'=>array_map(fn($c)=>self::plain((string)$c),array_values($own)),'raw'=>$name,
                'name'=>self::pairs($name),'extra'=>self::pairs($extra),'joined'=>self::join($name)];
        }
    }

    private static function pairs(string $text): array { return array_map(fn($w)=>[$w,self::sound($w)],self::words($text)); }

    /** Lo escrito completo: un código (con o sin guiones) o parte del nombre tal cual. */
    private static function wholeScore(array $doc, string $raw, string $joined): int {
        $best=0;
        foreach ($doc['codes'] as $code) {
            $plain=self::join($code);
            if ($code === $raw) return 5000;
            if ($joined !== '' && $plain === $joined) $best=max($best,4000);
            elseif (str_starts_with($code,$raw) || ($joined !== '' && str_starts_with($plain,$joined))) $best=max($best,1500);
            elseif (str_contains($code,$raw) || (strlen($joined) >= 3 && str_contains($plain,$joined))) $best=max($best,400);
        }
        if ($doc['raw'] === $raw) return max($best,3000);
        if (str_starts_with($doc['raw'],$raw)) $best=max($best,600);
        elseif (str_contains($doc['raw'],$raw)) $best=max($best,300);
        elseif (strlen($joined) >= 5 && str_contains($doc['joined'],$joined)) $best=max($best,200);
        return $best;
    }

    /** Productos con esa palabra, su comienzo, su plural o una que suena igual. @return array<int,int> */
    private function direct(string $word): array {
        $sound=self::sound($word); $stem=self::stem($word); $long=strlen($word) >= 3; $found=[];
        foreach ($this->docs as $i=>$doc) {
            $best=0;
            foreach (['name'=>10,'extra'=>5] as $field=>$weight) foreach ($doc[$field] as [$w,$s]) {
                $score=match (true) {
                    $w === $word => 10,
                    $stem === self::stem($w) => 9,
                    str_starts_with($w,$word) => 8,
                    $long && $s === $sound => 7,
                    strlen($sound) >= 4 && str_starts_with($s,$sound) => 6,
                    $long && str_contains($w,$word) => 4,
                    default => 0,
                };
                $best=max($best,$score*$weight);
            }
            foreach ($doc['codes'] as $code) if (str_starts_with($code,$word) || ($long && str_contains($code,$word))) $best=max($best,60);
            if ($best > 0) $found[$i]=$best;
        }
        return $found;
    }

    /**
     * Productos con la palabra más parecida. Solo se quedan los de menor diferencia, para que un error de tipeo
     * no traiga medio catálogo. Los códigos con números no se adivinan. @return array<int,int>
     */
    private function similar(string $word): array {
        $sound=self::sound($word); $length=strlen($sound);
        if ($length < 4 || preg_match('/\d/',$word)) return [];
        $closest=$length >= 6 ? 2 : 1; $found=[];
        foreach ($this->docs as $i=>$doc) foreach (['name'=>30,'extra'=>15] as $field=>$score) foreach ($doc[$field] as [,$s]) {
            if (strlen($s) < 3) continue;
            $distance=self::distance($sound,$s);
            // Mientras se escribe, la palabra todavía está a medias.
            if (strlen($s) > $length) $distance=min($distance,self::distance($sound,substr($s,0,$length)));
            if ($distance > $closest) continue;
            if ($distance < $closest) { $closest=$distance; $found=[]; }
            $found[$i]=max($found[$i] ?? 0,$score);
        }
        return $found;
    }

    /** Letras de diferencia; dos letras vecinas cambiadas de lugar cuentan como una sola. */
    private static function distance(string $a, string $b): int {
        $distance=levenshtein($a,$b);
        if ($distance === 2 && strlen($a) === strlen($b)) {
            $at=strspn($a ^ $b,"\0");
            if ($a[$at] === ($b[$at+1] ?? '') && ($a[$at+1] ?? '') === $b[$at] && substr($a,$at+2) === substr($b,$at+2)) return 1;
        }
        return $distance;
    }

    /** Suma el puntaje de los productos que tienen al menos $need de las palabras. */
    private function combine(array $matches, int $need): array {
        $count=[]; $score=[];
        foreach ($matches as $found) foreach ($found as $i=>$points) { $count[$i]=($count[$i] ?? 0)+1; $score[$i]=($score[$i] ?? 0)+$points; }
        return array_filter($score,fn($i)=>$count[$i] >= $need,ARRAY_FILTER_USE_KEY);
    }

    private function rank(array $scores): array {
        // A igual parecido, orden alfabético (el de carga).
        uksort($scores,fn($a,$b)=>[$scores[$b],$a] <=> [$scores[$a],$b]);
        return array_map(fn($i)=>$this->docs[$i]['id'],array_keys($scores));
    }

    private static function plain(string $text): string { return trim(strtr(mb_strtolower($text,'UTF-8'),self::ACCENTS)); }
    private static function words(string $plain): array { return array_values(array_unique(preg_split('/[^\p{L}\p{N}]+/u',$plain,-1,PREG_SPLIT_NO_EMPTY) ?: [])); }
    private static function join(string $plain): string { return (string)preg_replace('/[^\p{L}\p{N}]+/u','',$plain); }

    private static function stem(string $word): string {
        if (strlen($word) > 4 && preg_match('/[^aeiou]es$/',$word)) return substr($word,0,-2);
        return strlen($word) > 3 && str_ends_with($word,'s') ? substr($word,0,-1) : $word;
    }

    /** Cómo suena en español: b/v, c/s/z, k/qu, ll/y, h muda y letras dobles se escriben igual. */
    private static function sound(string $word): string {
        if (preg_match('/\d/',$word)) return $word;
        $word=preg_replace(['/^es(?=[^aeiou])/','/ch/','/ph/','/ll/','/qu(?=[ei])|q/','/c(?=[eiy])/','/g(?=[ei])/'],['s','&','f','y','k','s','j'],$word);
        $word=strtr($word,['c'=>'k','z'=>'s','v'=>'b','h'=>'','y'=>'i']);
        return (string)preg_replace('/(.)\1+/','$1',$word);
    }
}

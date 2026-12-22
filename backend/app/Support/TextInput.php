<?php
namespace App\Support;

/** Normalización y reglas comunes para texto ingresado por usuarios. */
final class TextInput {
    // Control (Cc), formato/invisibles (Cf: zero-width, bidi, BOM, soft hyphen), separadores de línea/párrafo.
    private const FORBIDDEN = '/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u';
    private const FORBIDDEN_MULTILINE = '/[^\P{Cc}\n\r\t]|[\p{Cf}\p{Zl}\p{Zp}]/u';

    /** Recorta espacios Unicode (incluye NBSP) a ambos lados. Devuelve el valor original si no es string. */
    public static function trim(mixed $value): mixed {
        if (!is_string($value)) return $value;
        $trimmed=preg_replace('/\A[\s\p{Z}\x{FEFF}\x{200B}]+|[\s\p{Z}\x{FEFF}\x{200B}]+\z/u','',$value);
        return $trimmed === null ? $value : $trimmed;
    }

    public static function hasForbidden(string $value, bool $multiline=false): bool {
        $result=preg_match($multiline ? self::FORBIDDEN_MULTILINE : self::FORBIDDEN,$value);
        return $result !== 0; // false = UTF-8 inválido, también se rechaza.
    }

    /** Regla de validación: texto de una línea sin caracteres de control ni invisibles, y no solo espacios. */
    public static function plain(bool $multiline=false): \Closure {
        return function (string $attribute, mixed $value, \Closure $fail) use ($multiline) {
            if (!is_string($value)) return;
            if (self::hasForbidden($value,$multiline)) { $fail('El campo :attribute contiene caracteres no permitidos (de control o invisibles).'); return; }
            if (self::trim($value) === '') $fail('El campo :attribute no puede estar vacío ni contener solo espacios.');
        };
    }

    /** Regla: que diga algo. Exige un mínimo de letras o números (o solo letras, para nombres de persona). */
    public static function meaningful(int $min=2, bool $needsLetters=false): \Closure {
        return function (string $attribute, mixed $value, \Closure $fail) use ($min,$needsLetters) {
            if (!is_string($value)) return;
            if (preg_match_all($needsLetters ? '/\p{L}/u' : '/[\p{L}\p{N}]/u',$value) < $min) {
                $fail("El campo :attribute debe tener al menos {$min} ".($needsLetters ? 'letras.' : 'letras o números.'));
            }
        };
    }

    /**
     * Unicidad sin distinguir mayúsculas ni espacios laterales. $unchanged: valor actual del registro;
     * si no cambia se omite la comprobación (filas antiguas duplicadas siguen siendo editables).
     */
    public static function uniqueCi(string $table, string $column, ?int $ignoreId=null, array $scope=[], ?string $unchanged=null, ?string $message=null): \Closure {
        return function (string $attribute, mixed $value, \Closure $fail) use ($table,$column,$ignoreId,$scope,$unchanged,$message) {
            if (!is_string($value) || ($unchanged !== null && $value === $unchanged)) return;
            $query=\Illuminate\Support\Facades\DB::table($table)->whereRaw("LOWER(TRIM($column)) = LOWER(?)",[(string) self::trim($value)]);
            foreach ($scope as $field=>$scoped) $query->where($field,$scoped);
            if ($ignoreId !== null) $query->where('id','!=',$ignoreId);
            if ($query->exists()) $fail($message ?? 'Ya existe un registro con ese valor en :attribute.');
        };
    }

    /** Clave para comparar sin distinguir mayúsculas. */
    public static function key(string $value): string {
        return mb_strtolower((string) self::trim($value),'UTF-8');
    }
}

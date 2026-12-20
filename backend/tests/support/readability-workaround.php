<?php

// Solo para ejecutar PHPUnit en entornos Windows donde is_readable falla
// aunque fopen permita leer. Invocar con -d disable_functions=is_readable.
function is_readable(string $path): bool
{
    $handle = @fopen($path, 'rb');
    if ($handle === false) {
        return false;
    }
    fclose($handle);
    return true;
}

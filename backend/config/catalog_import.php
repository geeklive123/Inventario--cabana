<?php
return [
    'python' => env('MUNDO_JUGUETE_IMPORT_PYTHON','python'),
    'source' => env('MUNDO_JUGUETE_IMPORT_SOURCE', dirname(base_path()).DIRECTORY_SEPARATOR.'Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx'),
    'staging' => env('MUNDO_JUGUETE_IMPORT_STAGING', base_path('importacion_prueba.sqlite')),
];

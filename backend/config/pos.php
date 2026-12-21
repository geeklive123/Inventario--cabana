<?php

// Topes operativos del punto de venta (centavos de boliviano salvo que se indique).
return [
    // Efectivo recibido como máximo: total de la venta + este margen (Bs 2.000).
    'max_received_over_total_cents' => (int) env('POS_MAX_RECEIVED_OVER_TOTAL_CENTS', 200000),
    // Monto máximo de un ingreso/retiro de efectivo (Bs 100.000).
    'max_cash_movement_cents' => (int) env('POS_MAX_CASH_MOVEMENT_CENTS', 10000000),
    // Monto máximo contado al cerrar caja (Bs 1.000.000).
    'max_counted_cents' => (int) env('POS_MAX_COUNTED_CENTS', 100000000),
    // Líneas máximas por venta / cotización / intento QR.
    'max_sale_items' => (int) env('POS_MAX_SALE_ITEMS', 100),
    // Cantidad máxima por línea (en la presentación elegida).
    'max_line_quantity' => (int) env('POS_MAX_LINE_QUANTITY', 100000),
    // Imágenes de producto.
    'image_max_kb' => 5120,
    'image_max_dimension' => 4000,
    // Inicio de sesión.
    'login_failed_per_minute' => 5,
    'login_ip_per_minute' => 60,
    'login_account_failed_per_hour' => 30,
    // Escrituras (POST/PUT/DELETE) por usuario y minuto.
    'writes_per_minute' => (int) env('POS_WRITES_PER_MINUTE', 300),
];

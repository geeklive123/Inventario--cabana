<?php

// Topes operativos del punto de venta (centavos de boliviano salvo que se indique).
return [
    // Efectivo recibido como máximo: total de la venta + este margen (Bs 2.000).
    'max_received_over_total_cents' => (int) env('POS_MAX_RECEIVED_OVER_TOTAL_CENTS', 200000),
    // Monto máximo de un ingreso/retiro de efectivo (Bs 100.000).
    // Topes contra errores de tecleo (un cero de más), no reglas del negocio.
    'max_price_cents' => (int) env('POS_MAX_PRICE_CENTS', 10000000),
    'max_stock_units' => (int) env('POS_MAX_STOCK_UNITS', 100000),
    'min_exchange_rate' => (int) env('POS_MIN_EXCHANGE_RATE', 1),
    'max_exchange_rate' => (int) env('POS_MAX_EXCHANGE_RATE', 100),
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
    // Semilla inicial configurable para la tabla exchange_rates (escala 10^-4 Bs/USD: 122000 = 12.20 Bs/USD).
    // Una vez inicializada la base de datos, los valores vigentes se leen y modifican exclusivamente desde BD.
    'initial_exchange_rates_scaled' => [
        'purchase' => (int) env('POS_INITIAL_FX_PURCHASE_SCALED', 122000),
        'retail' => (int) env('POS_INITIAL_FX_RETAIL_SCALED', 136000),
        'wholesale' => (int) env('POS_INITIAL_FX_WHOLESALE_SCALED', 124000),
    ],
    // Margen mínimo mayorista adicional sobre Costo de compra Bs en centavos (0 = regla base estrictamente superior al costo).
    // Una vez inicializada la base de datos, el valor vigente se lee y modifica desde pricing_settings.
    'initial_min_wholesale_margin_cents' => (int) env('POS_INITIAL_MIN_WHOLESALE_MARGIN_CENTS', 0),
    // Ruta opcional en el servidor (ej. SiteGround) al JSON exacto de los productos importados para normalizar precios provisionales 0 -> NULL.
    'imported_catalog_json_path' => env('CABANA_IMPORTED_CATALOG_JSON'),
    'imported_catalog_expected_count' => env('CABANA_IMPORTED_CATALOG_EXPECTED_COUNT') !== null && env('CABANA_IMPORTED_CATALOG_EXPECTED_COUNT') !== ''
        ? (int) env('CABANA_IMPORTED_CATALOG_EXPECTED_COUNT')
        : null,
];

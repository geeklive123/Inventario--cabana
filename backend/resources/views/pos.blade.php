<!doctype html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="app-version" content="{{ \Illuminate\Support\Facades\Vite::manifestHash() }}">
    <title>Inventario · Importadora Cabana</title>
    <meta name="robots" content="noindex, nofollow">
    <link rel="icon" href="/favicon.ico?v=2" sizes="48x48">
    <link rel="icon" type="image/svg+xml" href="/brand/cabana-favicon.svg?v=2">
    <link rel="apple-touch-icon" href="/brand/apple-touch-icon.png?v=2">
    <link rel="manifest" href="/manifest.webmanifest">
    <meta name="theme-color" content="#ffffff">
    <meta name="apple-mobile-web-app-title" content="Cabana">
    @vite('resources/js/pos/main.tsx')
</head>
<body>
    <div id="root"></div>
</body>
</html>

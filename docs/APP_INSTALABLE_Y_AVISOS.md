# App instalable, escáner y avisos al celular

## Qué incluye

| Función | Dónde | Necesita https |
|---|---|---|
| Aviso de versión nueva | Todas las pantallas. No aparece con una venta a medias. | No |
| Aviso de corte de conexión | Todas las pantallas. Se quita solo al volver. | No |
| Instalar app y accesos directos | Menú lateral, o el avatar en el celular | Sí |
| Pantalla encendida durante el pago QR | Ventana de cobro QR | Sí |
| Escáner con la cámara | Productos y Punto de venta | Sí |
| Avisos al celular | Menú → Avisos, solo administración | Sí |

`127.0.0.1` y `localhost` cuentan como seguros: en la misma computadora se puede probar todo sin https.
Desde un celular en la red local, no.

## Al publicar

```bash
composer install --no-dev --optimize-autoloader   # nueva dependencia: minishlink/web-push
php artisan migrate --force                       # crea push_subscriptions
php artisan cabana:avisos-claves                  # una sola vez por servidor; guarda las claves en .env
npm ci --ignore-scripts && npm run build
php artisan config:clear && php artisan view:clear
```

- `APP_URL` debe ser la dirección https real: los servicios de avisos la exigen como contacto. Se puede usar otra con `VAPID_SUBJECT`.
- Las claves van solo en `.env`, nunca en el repositorio. Cambiarlas (`--reemplazar`) obliga a cada equipo a volver a abrir la app para renovarse.
- El servidor necesita salida https a `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` y `*.notify.windows.com`.
- Sin claves, todo lo demás funciona y los avisos aparecen como no configurados.

## Avisos: cuándo salen y quién los recibe

| Aviso | Cuándo | Vista que debe tener el rol |
|---|---|---|
| Cobro QR por revisar | Un cobro queda en revisión al terminar la operación; una vez por día y por cobro | Cobros QR |
| Caja cerrada con diferencia | Cierre normal o forzado con sobrante o faltante | Reportes |
| Producto agotado | Una venta deja en cero un producto con stock controlado | Siempre |

- Solo llegan a administradores activos y de sus sucursales asignadas. Cada equipo elige cuáles quiere.
- Se envían después de confirmar la operación. Si el envío falla, la venta o el cierre no se afectan.
- El contenido viaja cifrado, pero puede verse en la pantalla bloqueada del celular (incluye montos y el nombre de la cajera).
- Cerrar sesión apaga los avisos en ese equipo. Cambiar la contraseña, el rol o desactivar la cuenta los corta en todos.
- En iPhone y iPad hace falta iOS 16.4 o posterior y abrir la app instalada desde la pantalla de inicio.

## Escáner

Busca el código exacto como SKU y, si no existe, como código de fábrica cuando pertenece a un solo producto.
Lee EAN-13, EAN-8, UPC, Code 128, Code 39 e ITF. Usa el lector del navegador si lo tiene; si no (iPhone), descarga uno propio.

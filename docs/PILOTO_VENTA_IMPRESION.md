# Piloto local: venta en efectivo y un comprobante

Esta prueba no es Cabana Print de producción. Solo se habilita con `CABANA_PRINT_PILOT=1`, `APP_ENV=local`, la bandera del entorno ficticio y la SQLite exacta `C:\Dev\Mundo-Juguete-integracion\backend\runtime\sqlite-temporal\catalogo.sqlite`. El banco real continúa bloqueado. La cola física fija es `Star BSC10`, puerto `USB007`; no se acepta una impresora, comando o ruta arbitrarios desde HTTP.

La migración aditiva `2026_12_21_000010_create_local_print_jobs` está limitada a esa SQLite o a pruebas aisladas. Por cada venta en efectivo se crea dentro de su transacción un trabajo único `(sale_id, copy_type)`: `cliente`. No se crean ni procesan automáticamente trabajos de copia caja nuevos; el historial anterior se conserva. El controlador los procesa después de que la transacción de idempotencia haya confirmado. La repetición con la misma clave no genera otra venta ni otros trabajos. El resultado `spooled` acredita aceptación del spooler, no papel. Si se produce un error posterior al inicio de envío se registra `uncertain`, no se reintenta automáticamente. Un proceso interrumpido puede dejar `sending`; requiere revisión. Una falla de impresora no anula la venta confirmada.

Los comprobantes se generan desde `sales`, `sale_lines`, `register_sessions`, `registers` y `users`, con fecha de la venta en `America/La_Paz`, precios históricos, efectivo y cambio; el ticket lleva `PRUEBA - DOCUMENTO NO FISCAL` e incluye agradecimiento. Los documentos temporales se eliminan tras el envío; no se conecta ningún banco ni se acepta un documento enviado por el navegador.

## Arranque de esta instalación ya preparada

Desde `C:\Dev\Mundo-Juguete-integracion\backend`:

```powershell
$env:CABANA_PRINT_PILOT='1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve -Puerto 8087
```

Abrir `http://127.0.0.1:8087`. Cuenta ficticia `cajera2.demo@example.test`; la contraseña generada para este entorno se consulta localmente con `Get-Content .\runtime\sqlite-temporal\clave-demo.txt`. No copiar esa clave a Git. Seleccionar una caja ficticia disponible y abrirla. SKU `PRUEBA-AUTO-20`, cantidad 3; SKU `PRUEBA-MUNECA-35`, cantidad 1. Ambos tienen precios público y mayorista ficticios iguales: total Bs 95; entregar Bs 100, cambio Bs 5.

Tras confirmar, esperar un único ticket de cliente. Si no aparece, no repetir el cobro: anotar el ID de venta y consultar los estados de sus trabajos en la SQLite aislada; `pending`, `sending` o `uncertain` no autorizan reimpresión ciega. No se ha implementado resolución ni reimpresión administrativa. Revisar spooler y papel antes de tomar una decisión. La cola es intencionalmente mínima y no maneja múltiples estaciones, revocación, múltiples procesos ni recuperación automática.

Pruebas automatizadas en SQLite en memoria usan un transporte ficticio y no imprimen. Cubren una copia de cliente, un corte, contenido de venta, no procesar dentro de transacción, solicitud repetida, un descuento y error de impresora. El propietario ejecutó y aprobó la prueba física: venta registrada, un ticket automático sin diálogo, importes y corte correctos. Esta confirmación física es distinta del estado `spooled` del sistema.

La reimpresión individual autorizada y la posibilidad de configurar una segunda copia desde administración son requisitos futuros; no están implementados. El [plan de consolidación](PLAN_CONSOLIDACION.md) queda preparado para la próxima sesión, sin fusionar `main`.

# Cabana Print — plan de pruebas propuesto

No se ejecutaron pruebas físicas ni se instaló Cabana Print en Fase 4.2. Preparar datos ficticios y base SQLite separada; las pruebas de bloqueo real se ejecutarán después en InnoDB dedicado y autorizado. No usar MariaDB original, datos reales, Excel ni impresión bancaria real. El QR real permanece bloqueado.

## Pruebas automatizadas futuras

| Área | Escenario y resultado esperado |
| --- | --- |
| Venta y cola | Efectivo confirmado crea una venta y un original lógico; reintento con la misma clave no crea segunda venta ni segundo original. Error de impresora posterior no revierte la venta o stock. |
| QR | Intento pendiente, incierto o en revisión no genera comprobante de venta; confirmación ficticia válida crea un solo original después de la venta. Ninguna respuesta del cliente prueba un pago. |
| Apertura/cierre | Una sesión produce un original de apertura y uno de cierre; datos persistidos, fondo y diferencia correctos; QR separado de efectivo y valores históricos desconocidos conservados. |
| Destino | Seis estaciones/cajas, usuarios distintos y sucursal compartida: cada trabajo llega solo al agente autorizado; estación revocada o de otra caja recibe 401/403 y ningún contenido. |
| Idempotencia | Múltiples claims, vencimiento, repetición del resultado y claves de reimpresión: un original lógico y un resultado compatible, sin reclamo simultáneo ni reenvío accidental. |
| Recuperación | Caída antes de envío probada permite reintento controlado; tras iniciar envío, resultado incierto exige revisión; caída entre spooler, journal y confirmación nunca produce reimpresión ciega. |
| Reimpresión | Admin autorizado aporta motivo, queda auditoría y copia rotulada; repetir solicitud no crea otra copia; sin alterar venta, caja, inventario ni pago. |
| Seguridad | CSRF/sesión POS, credenciales distintas y revocadas, denegación entre estaciones/sucursales, limitación, entradas largas y control de bytes ESC/POS; ningún secreto en logs o respuesta frontend. |
| Formato | Perfiles 58/80 mm, SKU con ceros, líneas largas, importes exactos, acentos y Ñ, tiempo `America/La_Paz`, imagen opcional, corte y contenido de apertura/cierre. Usar transportes falsos/archivos en pruebas. |

## Pruebas físicas posteriores sujetas a aprobación

1. En la PC Windows 11 confirmar modelo, versión y firma del paquete, cola, driver y puerto; `oem48.inf` y `USB007` son datos comunicados, no reglas generales. Una página de prueba de Windows debe salir físicamente antes de probar el agente.
2. Identificar papel colocado y modo ESC/POS; validar salida RAW sobre la cola Star, ancho útil real, caracteres, importes, corte y comportamiento de tapa abierta/sin papel. Registrar modelo, ancho, versión y resultados, sin información financiera real. La aceptación del spooler no prueba que se imprimió.
3. Usar una venta ficticia confirmada, una apertura y un cierre; comprobar asignación a esa PC. Simular desconexión USB, impresora apagada, papel agotado y reinicio de agente/Windows. Antes de reimprimir, inspeccionar papel y cola: una desconexión puede dejar resultado incierto.
4. Probar dos y luego seis estaciones con trabajos simultáneos, sin cruce de destinos; revocar una identidad, cambiar una asignación de prueba y comprobar recuperación. Medir latencia y frecuencia de sondeo contra entorno aislado representativo del plan SiteGround.

## Concurrencia y aceptación

SQLite verifica reglas funcionales, no bloqueos InnoDB. Con base InnoDB exclusiva y datos ficticios, ejecutar carreras claim/claim, original duplicado, vencimiento frente a resultado tardío, revocación frente a envío y reimpresión concurrente. Demostrar ausencia de duplicados lógicos y separación por estación; documentar que la impresión física exactamente una vez no se garantiza en todas las caídas. Revisar contingencias con el negocio y obtener autorización separada antes de instalaciones, pruebas físicas, despliegue o uso productivo.

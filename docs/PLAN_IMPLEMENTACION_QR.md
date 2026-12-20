# Plan propuesto para una futura integración QR

**Estado:** estudio únicamente. No se ha autorizado implementar QR, conectarse al banco, crear tablas ni activar impresión. El plan parte del POS interno de Masa Maná analizado en [ESTUDIO_QR_MASA_MANA.md](ESTUDIO_QR_MASA_MANA.md) y del [mapeo](MAPEO_INTEGRACION_QR.md); no traslada el checkout público. Los nombres de servicios, tablas y endpoints abajo son propuestas, no un contrato existente.

## 0. Decisiones previas con negocio y banco

1. Definir si el alcance inicial admite únicamente QR puro o también pagos mixtos; tratamiento de cambio de método, devolución y anulación. Acordar qué representa una venta pendiente y cuándo se considera definitiva.
2. Resolver la existencia compartida: reserva de stock controlado y su duración, o política explícita de conciliación de pagos confirmados sin stock. Definir cancelación confirmada, pago tardío, vencimiento, liberación de reserva y quien autoriza cada resolución. Nunca asumir que un tiempo local vencido significa QR bancario cancelado.
3. Acordar si una caja puede cerrarse con intentos pendientes y cómo atribuir una confirmación posterior; no reabrir ni cambiar un cierre histórico en silencio. Definir conciliación, diferencias, soporte y mantenimiento de evidencia.
4. Obtener contrato oficial y entorno aislado del banco para el comercio Cabana: formato, autenticación, vigencia, límites, reglas de reintento, identificadores, webhook y consulta. En MM, la referencia enviada como `transactionId` en generación y el `transactionId` de abono no deben suponerse idénticos (`BancoEconomicoGateway.php:47`, `:91`). Verificar qué campo permite correlación y qué garantiza el proveedor.
5. Aprobar reglas de roles, alertas y conservación de datos; política de credenciales, respaldo y recuperación de configuración; infraestructura de tareas programadas, workers y bloqueos compartidos. Evaluar compatibilidad del hosting antes de elegirlo.

## 1. Diseño revisable antes de escribir código

Diseñar una intención persistente con líneas y precios exactos, responsable y sesión; una intención QR con referencia propia y estado; identidad de solicitud y respuesta; tabla de pagos solo si la política seleccionada lo exige. Restringir de forma verificable una operación activa y un registro definitivo por identidad. Documentar diagrama y transiciones, incluyendo `prepared`, `send_armed`, `pending`, resultado incierto, pagado y conciliación. Diseño inicial en [MAPEO_INTEGRACION_QR.md](MAPEO_INTEGRACION_QR.md#modelo-sugerido-no-implementado).

La llamada externa debe ocurrir **fuera de una transacción local abierta**; primero confirmar y reclamar el intento, y después emitir una sola vez. Si la respuesta o el commit son inciertos, conservar la evidencia y bloquear un nuevo cobro hasta revisar. La confirmación y el efecto de inventario deben ser atómicos e idempotentes; diseñar el caso donde el banco ya pagó pero el stock, la sesión o la base no permiten finalizar. No mantener bloqueos de stock o de caja durante una petición de red.

## 2. Implementación futura con proveedor simulado

* Añadir migraciones aditivas y servicios con nombres finales aprobados, sin recrear ni borrar tablas; conservar datos históricos. Probar migraciones y reversibilidad en una base exclusivamente ficticia. No aplicarlas a la base afectada.
* Crear interfaz de proveedor y adaptador simulado; separar generación, consulta, cancelación y resultados inciertos. Solo después adaptar el patrón del gateway de MM y declarar explícitamente las dependencias que se usen. No integrar aún impresoras ni pagos mixtos salvo autorización posterior.
* Crear API autenticada con autorización de sucursal y sesión propia: preparar, emitir, consultar y recuperar intención; y, según política, cancelar o escalar para revisión. Proteger cada operación repetida e identificar el cobro antes de abandonar la página. Diseñar avisos para reabrir por sesión/cajera aun desde otro navegador autorizado, sin depender solo de `localStorage`.
* Agregar conciliación asíncrona y señales opcionales. Tratar webhook solo como aviso hasta verificar el pago con proveedor; limitar carga, revisar despliegue y no registrar datos sensibles. La finalización debe comparar importe exacto, moneda, ID y correlación disponibles conforme al contrato confirmado; tratar ausencias o contradicciones como revisión.
* Registrar ventas QR por sesión y separado de efectivo físico. Actualizar reportes y cierre sin reinterpretar registros históricos. Para stock ilimitado registrar unidades vendidas y no inventar existencias; para controlado aplicar la política de reserva/confirmación aprobada.
* Antigravity podrá construir el componente React después de acordar el contrato: estados claros, tiempo de espera, seguimiento, recuperación y revisión sin segundo cobro. Mantener accesibilidad y operación con seis cajas sin bloqueo global.

## 3. Pruebas requeridas antes de cualquier piloto

1. Unitarias y HTTP con respuestas bancarias ficticias: éxito, rechazo definitivo, timeout antes y después del envío, error de autenticación, formato inválido, importe/moneda/ID distintos, faltantes o repetidos, vencimiento, cancelación y pago tardío.
2. Repetir solicitudes con la misma clave y con cuerpo distinto; caída entre persistencia y emisión, después de aceptación bancaria y antes del commit, después de confirmar pago, así como reinicios del navegador, servidor, worker y scheduler. Corroborar que nunca aparezca un segundo cobro o venta por repetir un intento; las incertidumbres deben permanecer visibles.
3. Concurrencia real en **instancia de pruebas dedicada** del motor final: seis cajeras, una caja por sesión, solicitudes paralelas para un mismo intento, confirmación simultánea por polling y webhook, cierre contra pago, y última unidad vendida o ajustada por varias cajas. Verificar cantidades, saldos, pagos, evidencias y límites de bloqueo. SQLite no certifica semántica InnoDB.
4. Reportes por método y `America/La_Paz`, arqueo, permisos, visibilidad intersucursal, evidencia administrativa, historial y expiración; conservar nulos históricos. Comprobar que los QR jamás aumenten efectivo esperado.
5. Pruebas integradas React/Laravel con proveedor falso, almacenamiento disponible y no disponible, recargas, dos pestañas y pérdida de red. Evaluar tiempos y accesibilidad. La impresión se ensaya solo cuando exista autorización para esa fase.
6. Ensayar respaldo, restauración, rotación segura, supervisión y recuperación del scheduler/cola; validar segregación de credenciales y permisos. No usar bases de otros proyectos como entorno de ensayo.

## 4. Puerta de aceptación y despliegue futuro

Antes de un piloto: aprobar decisiones comerciales y técnicas, revisar resultados y conciliación, confirmar cuenta y contrato del banco para Cabana, disponer de entorno aislado aprobado por el proveedor, observabilidad, acceso restringido y responsable de soporte. Preparar un plan de reversión que preserve evidencia y pagos, sin borrar intentos inciertos. Solo con autorización específica se evaluaría una prueba de homologación y posteriormente un despliegue; este estudio no autoriza transacciones, QR reales ni implementación.

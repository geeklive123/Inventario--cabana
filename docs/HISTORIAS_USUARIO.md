# Historias de usuario y criterios

Los criterios reflejan el comportamiento existente o expectativas pendientes expresamente señaladas. Los permisos y reglas provisionales deben validarse con el negocio.

| Historia | Criterios observables | Estado |
| --- | --- | --- |
| Como cajera, quiero iniciar sesión para acceder a mis funciones. | Cuenta activa; sesión y CSRF; rol restringe administración. | Implementado; validado localmente con cuenta ficticia. |
| Como cajera con una sola sucursal asignada, quiero entrar sin elegirla cada vez. | Una asignación se selecciona; cero muestra falta de acceso; varias requieren elección y revisión. | Implementado; casos probados en frontend y sucursal única observada en navegador. |
| Como cajera, quiero elegir mi caja para trabajar por turno. | Cajas ocupadas no se ofrecen para abrir; sesión y cierre son individuales. | Implementado; consulta observada sin abrir ni cerrar caja. |
| Como administradora, quiero crear las cajas necesarias. | El nombre es único por sucursal; no existe un límite fijo de cuatro. | Implementado; permisos definitivos pendientes. |
| Como cajera, quiero buscar un SKU y ver disponibilidad. | SKU se conserva como texto; controlado, ilimitado y no configurado se distinguen. | Implementado para desarrollo. |
| Como cajera, quiero cobrar en efectivo con precio calculado en servidor. | 1–2 unidades a público; desde 3 del SKU a mayorista; registra recibido y cambio y requiere caja abierta. | Implementado; agrupación de presentaciones aún provisional. |
| Como administradora, quiero movimientos de stock auditables. | Entrada, ajuste, conteo y modalidad con responsable y motivo; no permitir negativo controlado. | Implementado; historial anterior incompleto reconocido. |
| Como administradora, quiero revisar una importación antes de cualquier carga. | Vista previa, conflictos y propuestas por sucursal; confirmar devuelve 409. | Implementado para revisión; carga real y conciliación pendientes. |
| Como administradora, quiero reportes por período y sucursal. | Ventas históricas, cajas e inventario; datos desconocidos permanecen null. | Implementado con zona America/La_Paz; permisos provisionales y MariaDB pendiente de verificación. |
| Como negocio, quiero pagos QR e impresión. | Definir proveedor, confirmación, errores, dispositivos y trazabilidad antes de diseñar el esquema. | Propuesto; no implementado ni conectado. |

La concurrencia real, las pruebas con equipos, el respaldo y las reglas definitivas son criterios de aceptación pendientes antes de usar el sistema en operación.

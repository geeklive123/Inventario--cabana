# Plan propuesto: impresión térmica para Cabana

Este documento propone trabajo futuro; no se han instalado agentes, creado tablas ni conectado impresoras. La elección requiere aprobación después del [estudio comparativo](ESTUDIO_IMPRESION_TERMICA.md). Mantener el QR real bloqueado y no integrar ramas durante esta evaluación.

## Decisiones previas

1. Confirmar seis estaciones, su identificación, modelos y conexiones de impresoras, Windows, anchos 58/80 mm y drivers. Identificar si se necesita corte automático y qué contenido comercial o fiscal es obligatorio.
2. Elegir impresión manual desde navegador, kiosco, QZ Tray o agente propio; comparar costo total de despliegue/soporte de seis PC, tratamiento de datos, licencias y límites del hosting. Validar con una impresora de cada modelo.
3. Acordar política de reimpresión, retención, visualización de fallos y revisión de resultado incierto. Definir responsable de instalación, autenticación y actualización. Confirmar capacidad y configuración del plan SiteGround.

## Arquitectura candidata: agente local adaptado

```mermaid
sequenceDiagram
    participant POS as POS de caja
    participant API as Laravel en SiteGround
    participant DB as Base de aplicación
    participant A as Agente de esa computadora
    participant P as Impresora local
    POS->>API: Confirmar venta con clave estable
    API->>DB: Transacción: venta y trabajo único de comprobante
    API-->>POS: Venta confirmada e impresión pendiente
    A->>API: Solicitar trabajo de su estación por HTTPS
    API->>DB: Reclamar solo trabajo asignado
    API-->>A: Trabajo y autorización de reclamo
    A->>P: Enviar al spooler local
    A->>API: Informar envío o fallo
    Note over A,P: Envío al spooler no prueba salida en papel
    Note over POS,API: Si el resultado es incierto, revisar antes de reimprimir
```

El agente se ejecutaría en cada PC, no como proceso permanente en SiteGround. Las rutas, nombres de tablas y estados siguientes son **propuestas**, no contrato implementado. La venta de efectivo debe seguir funcionando sin impresora y su respuesta no debe esperar al hardware.

* Diseñar asignación identificada de estación/caja, impresora, ancho, capacidades y estado; un agente solo puede reclamar los trabajos de su estación autorizada. Contemplar cambio de computadora y caja sin trasladar historial ni permitir que otra estación capture un documento ajeno. Verificar seis agentes concurrentes.
* Persistir un trabajo original único por venta o cierre mediante clave protegida por base de datos, con referencia al documento histórico, destino y eventos. Definir si son necesarias tablas nuevas para estaciones, trabajos e historial; diseñar después de la selección, sin crearlas ahora. Las reimpresiones son trabajos explícitos separados y auditados.
* Reclamo transaccional limitado a destino, con identificación del agente y vencimiento; la entrega y el spooler fuera de transacciones. Diferenciar fallas previas al envío de fallas posteriores y resultado incierto. No reintentar automáticamente una salida posiblemente impresa. Permitir reimpresión autorizada desde la venta o cierre, nunca desde crear venta.
* Usar configuración local protegida y autenticación HTTPS por estación con revocación/rotación, mínimo privilegio, controles por caja y sucursal y sin credenciales en navegador o repositorio. No exponer un servicio local accesible desde la red sin diseño de seguridad específico.
* Adaptar solo patrones revisados de Masa Maná: constructor y transporte sujetos a licencia/propiedad, renderer nuevo para `sales`/`sale_lines` y cierre de `register_sessions`, y cola corregida para asignación individual. No usar directamente su filtro de sucursal ni su configuración única por propósito. Verificar sanitización de comandos, tamaño del documento, CP850 y corte en cada modelo.

## Alternativas y selección

Preparar un comprobante HTML de prueba de 58 y 80 mm y evaluar impresión manual; si se pide silencio, comparar kiosco en perfil dedicado con QZ Tray y agente propio. En cada opción documentar instalación, destino local, recuperación y el significado real del estado mostrado. La aceptación del spooler, promesa JavaScript o cierre del diálogo no constituye confirmación de papel. Para QZ Tray solicitar cotización aplicable y analizar licencia y custodia de firma antes de seleccionar.

## Etapas después de aprobación

1. Contrato y diseño: campos de venta/cierre, identificador, formato fiscal, asignación, permisos, estados y amenazas. Revisar esquema existente y proponer migraciones aditivas si fueran necesarias.
2. Pruebas automatizadas con impresora y red simuladas: creación única aun con idempotencia de venta, cierre individual, acceso entre cajas, seis destinos, duplicación de solicitudes, error antes y después del envío, reinicio de agente, caída de red, reimpresión y auditoría. Probar transacción y concurrencia InnoDB en base exclusiva antes de producción.
3. Piloto físico supervisado en una caja con datos ficticios: papel de cada ancho, caracteres, corte, cables, spooler detenido, fin de papel, reinicio, dos cajas y recuperación. Confirmar qué señales devuelve realmente cada impresora.
4. Ensayo en seis cajas ficticias, medidas de latencia/carga, pruebas de permisos y renovación/revocación de credenciales, recuperación y restauración. No desplegar en SiteGround sin validar sus límites y un plan de respaldo.
5. Aceptación de negocio y aprobación separada para instalación y operación. Entregar instrucciones de operación, revisión de incidentes y reversión; no registrar de nuevo ventas o cierres al repetir un documento.

## Criterios de aceptación propuestos

Cada venta confirmada genera como máximo un trabajo original lógico; reintentar la venta no crea otro. Cada caja recibe solo su trabajo. Una impresora fuera de servicio no altera la venta, el inventario ni la caja. La reimpresión se marca y audita sin registrar otra venta. Los cierres conservan importes históricos y separan efectivo de QR. Ninguna interfaz afirma impresión física cuando solo consta el envío. Una falla incierta se revisa antes de enviar otra copia. Las pruebas físicas y de concurrencia deben reportarse por separado de las simuladas.

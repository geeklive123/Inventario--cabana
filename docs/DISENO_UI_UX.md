# Diseño UI/UX Definitivo Aprobado — Importadora Cabana

> **Estado del documento:** **Fase 01 (Login) y Fase 02 (Panel Principal, Menú Lateral y Punto de Venta) integradas** en `C:\Dev\Mundo-Juguete\backend\resources\js\pos\` (20/12/2026), conservando intacto `frontend/` como respaldo y sin modificar API, migraciones, modelos ni reglas de negocio.

---

## 1. Resumen de decisiones aprobadas por módulo

| Área / Módulo | Selección aprobada | Reglas clave de implementación |
| --- | --- | --- |
| **Login** | **Propuesta C** (tarjeta única centrada) | **Únicamente 4 elementos:** marca provisional en texto `Importadora Cabana`, campo `Correo electrónico`, campo `Contraseña` y botón `Ingresar`. Sin columna lateral, sin subtítulos extensos y sin chips de cuentas demo. |
| **Menú lateral** | **Propuesta A ajustada (`228–236 px`)** | Ancho fijo de **`232 px`** en escritorio (`#263746`), dejando `1134 px` libres en monitores `1366 × 768`. Indicador activo `#00A9E8` (`3px` izquierda), fondo activo `#1D2B38` y puesto de caja compacto. |
| **Panel principal** | **Propuesta A** | Fondo `#F4F6F9`, tarjetas blancas `#FFFFFF` con borde `#E2E8F0`, indicadores operativos claros y accesos directos con botones `#007EBA`. |
| **Punto de Venta (POS)** | **Propuesta A + Visor oscuro de Propuesta B** | Optimizado para **lector de código de barras y teclado**, tabla compacta en carrito, **visor oscuro `#263746` de alto contraste para Total a cobrar** (`38px–40px`, `#FFFFFF`, `tabular-nums`) y botones de **Efectivo** (activo) y **QR** (claramente diferenciado y deshabilitado hasta contar con integración bancaria). |
| **Productos e Inventario** | **Propuesta C** (tablas compactas) + **Grilla rápida estilo Excel** | Filas de alta densidad (`36px`, `padding: 6px 10px`) para catálogo e inventario, más vista administrativa de **Registro rápido de productos estilo Excel** con **mínimo 10 filas iniciales** y opción de agregar más filas usando el endpoint existente `POST /api/admin/products`. |
| **Cajas y Reportes** | **Propuesta A** | Jerarquía clara en selección/apertura de caja, movimientos, arqueos/cierres (`No disponible` en históricos `null`) y reportes en bolivianos (`Bs.`). |
| **Marca provisional** | **Texto limpio `Importadora Cabana`** | Mientras se entrega el logotipo original, se muestra únicamente el nombre **Importadora Cabana** en tipografía limpia, **sin inventar isotipos, iconos ni deformar formas**. |

---

## 2. Paleta corporativa y variables CSS centralizadas

Todos los colores se centralizan en `:root` dentro de `backend/resources/js/pos/styles/app.css`. Quedan prohibidos degradados (`linear-gradient`, `radial-gradient`), animaciones decorativas y saturación con amarillo o naranja.

### 2.1 Tokens oficiales (`:root`)

```css
:root {
  /* Paleta corporativa Importadora Cabana */
  --cb-brand-blue: #00A9E8;     /* Azul Cabana: bordes de foco, indicador activo lateral */
  --cb-brand-yellow: #FFE000;   /* Amarillo Cabana: micro-filete superior de 3px únicamente */
  --cb-brand-orange: #FF9800;   /* Naranja: punto indicador de tarifa Mayorista (3+ u.) */
  --cb-graphite: #30343B;       /* Gris grafito: texto principal e importes sobre claro */
  --cb-white: #FFFFFF;          /* Blanco puro: tarjetas, formularios, tablas e inputs */

  /* Paleta de interfaz */
  --cb-bg: #F4F6F9;             /* Fondo general */
  --cb-surface: #FFFFFF;        /* Tarjetas y formularios */
  --cb-surface-subtle: #F8FAFC; /* Cabeceras de tabla compacta y hover de fila */
  --cb-sidebar-bg: #263746;     /* Menú lateral y visor oscuro de Total POS */
  --cb-sidebar-surface: #1D2B38;/* Puesto de caja e ítem activo en menú lateral */
  --cb-sidebar-border: #33485B; /* Separadores internos sobre #263746 */

  --cb-primary: #007EBA;        /* Botones principales (Ingresar, Cobrar en efectivo, Guardar) */
  --cb-primary-hover: #00689B;  /* Hover sólido de botón principal */
  --cb-blue-soft: #EAF6FC;      /* Azul suave: foco suave, chips SKU, selección activa */
  --cb-blue-border: #BAE6FD;    /* Borde complementario para azul suave */

  --cb-border: #E2E8F0;         /* Bordes generales de tarjetas, celdas e inputs */
  --cb-border-strong: #CBD5E1;  /* Bordes de controles interactivos y grilla Excel */
  --cb-text: #30343B;           /* Texto primario */
  --cb-text-secondary: #64748B; /* Texto secundario y etiquetas auxiliares */

  /* Estados semánticos */
  --cb-success: #16A34A;        /* Éxito, sesión abierta, cambio válido, fila guardada */
  --cb-success-soft: #F0FDF4;
  --cb-success-border: #BBF7D0;
  --cb-success-ink: #15803D;

  --cb-danger: #DC2626;         /* Error HTTP, validación fallida, diferencia negativa */
  --cb-danger-soft: #FEF2F2;
  --cb-danger-border: #FECACA;
  --cb-danger-ink: #B91C1C;

  --cb-warning: #F59E0B;        /* Advertencia, cobro incierto pendiente, avisos operativos */
  --cb-warning-soft: #FFFBEB;
  --cb-warning-border: #FDE68A;
  --cb-warning-ink: #B45309;

  /* Geometría y tipografía */
  --cb-sidebar-width: 232px;    /* Aprobado dentro del rango 228–236 px */
  --cb-radius-sm: 6px;
  --cb-radius-md: 8px;
  --cb-radius-lg: 10px;
  --cb-shadow-sm: 0 1px 2px rgba(48, 52, 59, 0.05);
  --cb-font-sans: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
  --cb-font-mono: ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, Consolas, monospace;
}
```

---

## 3. Especificación detallada de requisitos aprobados

### 3.1 Marca provisional (`BrandLogo.tsx`)

- **Mientras se entrega el archivo oficial del logotipo:** renderiza exclusivamente el texto **`Importadora Cabana`** con peso tipográfico `800` (`#FFFFFF` en el menú lateral `#263746` y `#30343B` en la tarjeta blanca del Login), acompañado únicamente por una discreta línea divisoria institucional, **sin iconos de juguetes, sin iniciales inventadas y sin figuras geométricas que simulen un logo**.
- **Preparado para el logotipo definitivo:** el componente aceptará una ruta estática opcional (`/images/logo-importadora-cabana.svg` o `.png`) con `object-fit: contain` y proporciones intactas en cuanto el negocio entregue el archivo original.

### 3.2 Inicio de sesión minimalista (Propuesta C + Requisito 1)

- Fondo completo `#F4F6F9`, tarjeta única centrada `#FFFFFF` (`max-width: 400px`, `padding: 28px`, `border: 1px solid #E2E8F0`, borde superior sólido `4px` en `#00A9E8`).
- Contiene **únicamente**:
  1. Nombre provisional **`Importadora Cabana`** centrado en la cabecera.
  2. Campo **`Correo electrónico`** (`type="email"`, `autoFocus`).
  3. Campo **`Contraseña`** (`type="password"`).
  4. Botón principal **`Ingresar`** (`#007EBA`, ancho `100%`, altura `44px`, texto blanco `#FFFFFF`), más el banner de error de credenciales cuando el servidor responda `422/401/429`.
- Se retiran la columna lateral descriptiva y el bloque de chips de cuentas de demostración.

### 3.3 POS optimizado para lector de código de barras, teclado, visor oscuro y Efectivo vs. QR (Requisitos 2, 3 y 4)

1. **Flujo con lector de códigos de barras y teclado:**
   - Al entrar al POS (y tras completar cada venta), el cursor vuelve automáticamente al campo **`Código SKU exacto`**.
   - El lector escanea el SKU y envía `Enter`: el producto se consulta y se suma de inmediato al carrito limpiando el campo SKU en un solo paso para el siguiente escaneo continuo, sin usar el ratón.
   - Atajos de teclado no intrusivos documentados en etiquetas discretas (`12px`, `#64748B`):
     - `F2`: enfocar lector de **SKU exacto**.
     - `F4`: enfocar campo **Efectivo recibido (Bs.)**.
     - `F8`: abrir/cerrar buscador rápido por nombre.
   - `Enter` dentro de **Efectivo recibido** ejecuta la confirmación del cobro en efectivo si el monto recibido cubre el total cotizado por el servidor y no hay operación en vuelo.
2. **Visor oscuro de alto contraste para Total a cobrar (Propuesta B):**
   - Bloque sólido en **`#263746`** con filete izquierdo `4px` en **`#00A9E8`**, etiqueta superior `TOTAL A COBRAR` (`12px`, `#CBD5E1`) e importe en **`#FFFFFF` a `38px` (`font-weight: 800`, `tabular-nums`)** expresado en bolivianos (`Bs. 0.00`).
   - Recuadro contiguo de **Cambio a devolver** (`24px`, `font-weight: 800`, `tabular-nums`, en `#F0FDF4` / `#15803D` cuando el efectivo recibido es suficiente).
3. **Diferenciación clara entre Efectivo y QR (sin habilitar QR):**
   - Dos botones de método/acción claramente distinguibles por color, borde e iconografía:
     - **Efectivo (Activo):** selector resaltado con borde sólido `2px solid #007EBA` y fondo `#EAF6FC` (`Efectivo`), vinculado al botón principal de acción **`Cobrar en efectivo`** (`#007EBA`, texto `#FFFFFF`, `46px` de alto).
     - **QR (Deshabilitado y diferenciado):** botón separado con fondo `#F8FAFC`, borde punteado `1.5px dashed #94A3B8`, texto `#64748B`, icono QR propio y etiqueta explícita **`QR (Pendiente banco)`** con `disabled` y `aria-disabled="true"`. No dispara ninguna llamada ni permite selección hasta que exista la integración bancaria.
4. **Preservación íntegra de lógica vigente de ventas y cajas:**
   - Conserva sin alteración la persistencia local de ventas pendientes (`pendingSale.ts`), el envío y reintento con la misma `Idempotency-Key`, la cotización autoritativa del servidor (`/api/quotes`) y el manejo de errores `409` / `422`.

### 3.4 Registro rápido de productos estilo Excel (Requisito 5)

Dentro de **Administración → Productos** (`AdminProductsScreen.tsx`, exclusivo para rol `admin`), se incorpora la pestaña/modo **«Registro rápido (estilo Excel)»** junto al listado y edición individual existentes, utilizando **únicamente el endpoint ya existente `POST /api/admin/products`** (sin cambiar backend ni migraciones):

- **Estructura inicial:** al abrir el modo rápido se renderizan **10 filas editables iniciales** (`Fila 1` a `Fila 10`).
- **Ampliación dinámica:** botones **`+ Agregar fila`** y **`+ Agregar 5 filas`**, además de creación automática de una nueva fila al presionar `Enter` o `Tab` en la última celda de la última fila.
- **Navegación por teclado tipo hoja de cálculo:**
  - `Tab` / `Shift + Tab` avanza o retrocede entre celdas.
  - Flechas `↑` / `↓` se desplazan a la misma columna de la fila superior o inferior.
  - Pegado directo desde Excel (`Ctrl + V` separado por tabuladores y saltos de línea) rellenando filas consecutivas y **conservando el SKU exactamente como texto** (ceros a la izquierda, letras, guiones y espacios sin conversión numérica).
- **Columnas de la grilla (mapeadas 1:1 a `AdminProductPayload`):**
  1. `#` (número de fila e indicador visual de estado)
  2. `SKU *` (texto exacto obligatorio)
  3. `Cód. fábrica` (texto opcional)
  4. `Nombre del producto *` (texto obligatorio)
  5. `Categoría` (texto opcional)
  6. `Marca` (texto opcional)
  7. `Costo (Bs.)` (decimal opcional → entero `cost_cents`)
  8. `P. Público (Bs.) *` (decimal obligatorio → entero `retail_cents`)
  9. `P. Mayorista (Bs.) *` (decimal obligatorio → entero `wholesale_cents`)
  10. `Presentaciones *` (`Unid.` marcada por defecto, `Doc.`, `Caja` + campo `U./Caja` habilitado y requerido si `Caja` está activa)
  11. `Activo` (casilla marcada por defecto)
- **Guardado seguro por lote desde el cliente:**
  - Las filas completamente vacías se ignoran.
  - Las filas con datos parciales inválidos se marcan en rojo suave (`#FEF2F2`, borde `#DC2626`) con el motivo exacto antes de enviar.
  - El botón **`Guardar productos completados`** envía secuencialmente cada fila válida a `POST /api/admin/products` (con importes convertidos a centavos enteros exactos mediante `parseBolivianosToCents` y `image_urls: []`, `description: null`).
  - Las filas creadas (`201`) quedan marcadas en verde (`#F0FDF4`, `✓ Guardado`) para no reenviarlas ni duplicarlas; si alguna fila devuelve `422` (por ejemplo, SKU duplicado), permanece editable con el mensaje del servidor en esa fila para corregirla y reintentar únicamente las pendientes.

### 3.5 Optimización para monitores `1366 × 768` y `1920 × 1080` (Requisito 7)

- **En `1366 × 768` (laptops y monitores estándar de mostrador):**
  - Menú lateral de **`232 px`** → área útil horizontal de **`1134 px`**.
  - Regla `@media (max-height: 820px)` y espaciado base compacto: encabezados de página en una franja de `44px–52px`, padding superior/inferior reducido (`14px 18px`), inputs de `36px–38px` y filas de tabla de `36px`.
  - Resultado en POS: barra de escaneo SKU, tabla del carrito (6–7 líneas visibles), visor oscuro de Total (`Bs.`), campo de efectivo recibido, billetes rápidos, cambio y botones Efectivo / QR quedan **completamente visibles sin scroll vertical de página**.
- **En `1920 × 1080` (Full HD):**
  - Contenedor principal `.mj-main` ampliado hasta `max-width: 1560px` (en lugar de `1180px`), aprovechando el ancho extra para mostrar columnas completas de SKU, código de fábrica, precios en `Bs.`, presentaciones, kárdex, grilla Excel de 11 columnas y reportes sin truncamientos ni barras de desplazamiento horizontal innecesarias.

---

## 4. Protocolo de coordinación con Codex antes de tocar código

1. **No sobrescribir trabajo en curso:** Se detectaron actualizaciones recientes de Codex en `backend/resources/js/pos/` (`PosScreen.tsx`, `utils/pendingSale.ts`, `test/pendingSale.test.ts`, `test/sprint04.test.tsx` y fechas comerciales `America/La_Paz` en reportes).
2. **Edición exclusivamente *in-place* sobre `backend/resources/js/pos/`:**
   - **Prohibido** copiar archivos desde `frontend/src/` hacia `backend/resources/js/pos/`, ya que ello sobrescribiría las mejoras de `pendingSale.ts` y `America/La_Paz`.
   - `frontend/` no se modifica bajo ninguna circunstancia.
   - No se modifican controladores PHP, rutas, migraciones, modelos ni `CONTRATO_API.md`.
3. **Secuencia segura al recibir luz verde para integrar:**
   - Verificar timestamps / ventana libre con Codex sobre `backend/resources/js/pos/`.
   - Aplicar tokens y estilos compactos en `backend/resources/js/pos/styles/app.css`.
   - Actualizar `BrandLogo.tsx` (texto provisional `Importadora Cabana`) y `LoginScreen.tsx` (4 elementos aprobados) ajustando únicamente las aserciones de pruebas de UI de login que buscaban textos anteriores.
   - Aplicar ajustes visuales y atajos de lector/teclado en `PosScreen.tsx` **conservando intacta** toda la lógica de `pendingSale.ts`, `Idempotency-Key` y cotización.
   - Incorporar la pestaña **Registro rápido estilo Excel (10+ filas)** en `AdminProductsScreen.tsx` conectada a `createAdminProduct` (`POST /api/admin/products`) con sus pruebas Vitest.
   - Ejecutar `npm.cmd test` y `npm.cmd run build` dentro de `C:\Dev\Mundo-Juguete\backend`.

---

## 5. Registro de integración aplicada

### Fase 01 — Inicio de sesión centrado (Integrado y verificado en `:8085`)
- Reemplazada la marca visible antigua por **Importadora Cabana** en texto tipográfico limpio provisional (`BrandLogo.tsx`), sin iconos inventados ni formas deformadas.
- Integrada la tarjeta única centrada en `LoginScreen.tsx` sobre `#F4F6F9` con borde superior `#00A9E8` y micro-acento `#FFE000`, conteniendo únicamente marca, `Correo electrónico`, `Contraseña` y botón `Ingresar` (`#007EBA`), ocultando los chips de cuentas demo sin alterar usuarios de prueba ni autenticación/CSRF.

### Fase 02 / UI-02 y UI-03 — Panel Principal Plegable y Punto de Venta para 6 Cajeras Simultáneas (Rama `feature/ui-cabana`, verificado en `:8086`)
- **Menú lateral compacto y plegable (`AppShell.tsx`, `232 px` ↔ `64 px`):**
  - Fondo `#263746` con micro-acento superior `#FFE000`, botón de plegado/expansión (`Plegar menú lateral` / `Expandir menú lateral`) que amplía el área útil del carrito en monitores `1366 × 768` sin escribir en `localStorage`/`sessionStorage`.
  - Navegación filtrada según rol (`Operación` para todo el personal; `Administración` exclusivo de `admin`) e indicador permanente de sucursal, caja activa y sesión (`● Caja abierta · Sesión #...`, `Caja cerrada` o `Sin caja activa`).
- **Panel principal (`DashboardScreen.tsx`):**
  - Fondo `#F4F6F9` y tarjetas blancas `#FFFFFF` alimentadas exclusivamente por la API existente: **Usuario en sesión**, **Sucursal asignada**, **Caja y estado de sesión**, **Cajas simultáneas** (`libres · abiertas`), barra de **Accesos rápidos** directos a Ventas (POS), Catálogo de productos, Control de inventario y Cajas y turnos, y monitor visual en vivo de todas las cajas de la sucursal (`Tu turno`, `Ocupada en turno`, `Disponible`), sin textos de sprints ni jerga técnica.
- **Punto de Venta para operación simultánea (`PosScreen.tsx`):**
  - **Identificación inequívoca por terminal:** muestra en la cabecera la cajera activa (`Cajera: ...`) junto a la caja, número de sesión y efectivo esperado en turno.
  - **Escaneo prioritario + búsqueda manual con miniaturas:** campo principal de escaneo SKU con retorno automático de foco, búsqueda automática de coincidencias parciales por código/nombre cuando un código no coincide como SKU exacto, miniaturas reales de producto con zoom centrado por clic tanto en resultados como en el carrito, y recotización automática al volver a la pestaña o refrescar caja.
  - **Operación ágil por teclado:** `F2` (escáner SKU), `F3` (buscar por nombre o código), `F4` (efectivo recibido), `F8` (cargar monto exacto) y `Esc` (cerrar modal o buscador y volver al escáner).
  - **Panel de cobro de alto contraste:** visor `#263746` con `Total a cobrar` grande (`36px`, `Bs.`), botón **Efectivo** activo, botón **`Pago QR (No disponible)`** visible y deshabilitado hasta completar el backend QR, desglose claro de **Efectivo recibido** y **Cambio a entregar**, y recuperación íntegra de ventas pendientes (`Idempotency-Key` + `pendingSale.ts`).

### Fase UI-09 — Diseño de la Interfaz de Cobro QR e Incidencias Administrativas (Rama `feature/ui-cabana`, componentes y pruebas aisladas)
- **Alineación estricta con `INTEGRACION_FRONTEND_QR.md` y `CONTRATO_API.md`:**
  - Clientes API y tipos listos para `POST /api/qr-attempts` (`Idempotency-Key`), `POST /api/qr-attempts/{id}/generate`, `GET /api/qr-attempts/{id}/image` (privada, sin caché pública), `POST /api/qr-attempts/{id}/check`, `POST /api/qr-attempts/{id}/cancel` (`prepared`), `GET /api/register-sessions/{session}/qr-attempts`, y rutas administrativas `GET /api/admin/branches/{branch}/qr-incidents`, `GET /api/admin/qr-incidents/{id}` y `POST /api/admin/qr-incidents/{id}/retry` (`{ reason }`).
- **Bloqueo de seguridad en aplicación normal:**
  - `PosScreen` mantiene `qrCheckoutEnabled = false` por defecto, conservando **`Pago QR (No disponible)`** deshabilitado en operación normal y sin servicios bancarios reales ni ventas ficticias hasta coordinar la integración con `feature/qr-backend`.
- **Ventana centrada de cobro QR (`QrPaymentModal.tsx`):**
  - Visor `#263746` con **Total a cobrar grande e importe bloqueado**, bloqueo completo del carrito mientras exista un intento activo, prohibición absoluta de confirmación manual por la cajera, estado de espera con imagen QR, estado de verificación, confirmación exitosa exclusiva con `sale_id` del servidor, retención segura ante error de comunicación, aviso de QR expirado sin reemisión ciega, banner de recuperación de intento pendiente y alerta crítica de **Pago bancario detectado con incidencia (`review`)** para impedir doble cobro.
- **Vista administrativa de incidencias QR (`AdminQrIncidentsScreen.tsx`):**
  - Tabla paginada de intentos `review` / `unknown` por sucursal, panel de evidencia bancaria (`bank_reported_paid`, `bank_payment_confirmed`, `reference_verified`), bitácora inmutable de eventos y formulario de reintento auditado con motivo obligatorio, además de laboratorio visual aislado disponible únicamente en entorno de pruebas / `?qr_preview=1` local.

---

### Fase UI-04 — Registro Rápido de Productos Tipo Excel (Opción 2: Tabla Simplificada + Subida de Fotos + Stock en 1 Clic)
- **Integrado en `Administración → Productos` (`AdminProductsScreen.tsx` + `BulkProductSheet.tsx`):**
  - **Diseño limpio y accesible para personal sin experiencia (`1366 × 768`):** muestra por defecto únicamente las **8 columnas esenciales** (`#`, `Foto`, `Código / SKU *`, `Nombre del juguete *`, `Categoría`, `P. Público *`, `P. Mayorista *`, `Se vende por`, `Stock inicial`) sin barra de desplazamiento horizontal, con interruptor azul **`Mostrar Costo y Cód. fábrica`** cuando se requieren esos dos campos opcionales.
  - **Subida real de imágenes desde computadora (`POST /api/admin/product-images` + `/media/products/{filename}`):** cuadro **`📷 Subir`** en cada fila (clic, arrastrar y soltar o pegar imagen desde portapapeles), botón **`🖼️ Subir fotos juntas`** con emparejamiento automático por nombre de archivo = SKU, y botón de subida local también en el formulario individual de productos, sirviendo imágenes autenticadas con `X-Content-Type-Options: nosniff` sin alterar el esquema de `products.image_urls`.
  - **Stock en 1 clic por sucursal:** selector de sucursal destino, interruptor general **`Stock Ilimitado por defecto`** y botón único por fila que alterna con 1 clic entre **`∞ Ilimitado`** (sin inventar cantidades) y **cantidad exacta controlada** (`PUT /api/branches/{branch}/stocks/{product}/configure`).
  - **Presentaciones en lenguaje cotidiano:** botones `Unidad`, `Docena` y `Caja` (mostrando `Unid. por caja` apilado debajo únicamente cuando `Caja` está activa).
  - **Capacidad de 10, 20 y 50 filas, teclado y pegado desde Excel (`Ctrl+V`):** navegación con `Tab`, `Enter` y flechas `↑/↓`, pegado directo de rangos desde Excel conservando ceros a la izquierda en el SKU, detección instantánea de SKUs duplicados en la misma tabla y contra el catálogo registrado, y **guardado parcial seguro** que bloquea las filas ya creadas (`✓ Guardado`) para impedir duplicados al corregir errores.

---

## 6. Estado actual de `feature/ui-cabana` para continuar desarrollo (Terminado vs. Pendiente)

### 6.1 Qué está terminado y verificado en `feature/ui-cabana`
1. **Fases UI-01, UI-02 y UI-03 (Operativas):**
   - Login minimalista centrado, menú lateral `#263746` plegable (`232 px ↔ 64 px`), panel principal con monitor de cajas simultáneas y POS operativo para 6 cajeras con recuperación de cobros en efectivo mediante `Idempotency-Key`.
2. **Fase UI-04 — Registro rápido tipo Excel y subida de fotos (Terminado en `feature/ui-cabana`):**
   - Vista `Agregar varios productos` (`BulkProductSheet.tsx` dentro de `AdminProductsScreen.tsx`) con lotes de `10`, `20` o `50` filas (+ botón `+ Agregar 10 filas más`), vista simplificada de 8 datos esenciales e interruptor `Mostrar Costo y Cód. fábrica`.
   - Pegado directo de tablas desde Excel (`Ctrl+V` en celda o asistente `Pegar desde Excel`) conservando ceros iniciales del SKU, navegación por teclado (`Tab`, `Shift+Tab`, `Enter`, `↑`, `↓`), presentaciones claras (`Unidad`, `Docena`, `Caja` + `Unid. por caja`), stock inicial por sucursal en 1 clic (`∞ Ilimitado` o cantidad exacta), detección de SKU duplicado (en la hoja y contra el catálogo) y **guardado parcial seguro**.
   - Subida autenticada de imágenes locales `.jpg / .png / .webp` hasta `5 MB` (`POST /api/admin/product-images` y `GET /media/products/{filename}` con `X-Content-Type-Options: nosniff`), tanto por fila e importación múltiple por SKU como en el modal individual de producto, sin modificar migraciones de base de datos.
3. **Fase UI-09 — Componentes de Cobro QR e Incidencias (`QrPaymentModal.tsx` y `AdminQrIncidentsScreen.tsx`):**
   - Implementados según contrato con `Pago QR (No disponible)` deshabilitado por defecto en el POS operativo.
4. **Sprint de Diseño POS — Previsualización comparativa aislada (`?pos_preview=1`):**
   - Entorno independiente `PosDesignPreviewScreen.tsx` con datos exclusivamente ficticios y selector de 3 propuestas (`Diseño A — Profesional`, `Diseño B — Visual`, `Diseño C — Híbrido Premium`) verificadas en `1920×1080`, `1366×768`, `1024×768`, `768×1024` y `390×844`, bloqueado en producción y sin alterar `PosScreen.tsx`.
5. **Pruebas y compilación verificadas:**
   - `43` pruebas PHPUnit aprobadas (`594` aserciones) y `12` suites / `40` pruebas Vitest React aprobadas, más `npm run build` exitoso.

### 6.2 Qué sigue pendiente
1. **Coordinación e integración de ramas con Codex:** revisar conjuntamente `POST /api/admin/product-images` y fusionar `feature/ui-cabana` en la rama de integración (`integration/qr-pos`) y posteriormente en `main` cuando se autorice, manteniendo bloqueados los servicios bancarios reales.
2. **Evolución futura opcional de UI-04:** el guardado por lote actual opera fila por fila sobre los endpoints validados existentes (`POST /api/admin/products` + `PUT /api/branches/{branch}/stocks/{product}/configure`); quedan como mejoras futuras opcionales la edición masiva de productos ya registrados, campo `Marca`/`Descripción` dentro de la planilla rápida o un endpoint transaccional único por lote si el volumen supera 50 filas por envío.
3. **Selección e integración del rediseño POS:** aprobar una de las 3 propuestas de `?pos_preview=1` (A, B, C o combinación) antes de integrarla al POS operativo (`PosScreen.tsx`).
4. **Pendientes generales del proyecto:** entrega del archivo oficial del logotipo, integración de impresión térmica (**Cabana Print**), conciliación final antes de habilitar la confirmación de los 814 productos reales y pruebas de concurrencia en la instancia MySQL/MariaDB definitiva.

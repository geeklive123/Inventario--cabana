# Modelo C4 — Importadora Cabana

Seguimiento visual de la arquitectura actual. Los diagramas reflejan el código de la rama `consolidado/propuesta-rodrigo`. Lo que sigue bloqueado o pendiente aparece con borde y líneas punteadas: banco QR, agente de impresión y confirmación de la importación.

| Nivel | Diagrama | Qué muestra |
|---|---|---|
| 1 · Contexto | [c1-contexto.svg](c1-contexto.svg) | Quién usa el sistema y con qué sistemas externos se conecta |
| 2 · Contenedores | [c2-contenedores.svg](c2-contenedores.svg) | Aplicación React, Laravel, base de datos, archivos, verificador Python y agente de impresión |
| 3 · Componentes | [c3-componentes.svg](c3-componentes.svg) | Middleware, controladores y servicios de Laravel |
| 4 · Código | [c4-codigo-venta.svg](c4-codigo-venta.svg) | Clases de la venta en efectivo y la venta QR, con sus modelos |
| Base de datos | [bd-entidad-relacion.svg](bd-entidad-relacion.svg) | Tablas, claves y relaciones, agrupadas por área |

![Nivel 1](c1-contexto.png)
![Nivel 2](c2-contenedores.png)
![Nivel 3](c3-componentes.png)
![Nivel 4](c4-codigo-venta.png)
![Base de datos](bd-entidad-relacion.png)

El diagrama de base de datos se tomó del esquema real con todas las migraciones aplicadas. `local_print_jobs` solo se crea en el entorno del piloto de impresión. Omite las tablas internas de Laravel (sesiones, caché, colas) y los campos `created_at`/`updated_at`.

## Editar y regenerar

Los `.puml` son la fuente; los colores compartidos están en `_estilo.puml`. Se usa la biblioteca C4 incluida en PlantUML, sin descargas.

```sh
cd docs/arquitectura/c4
plantuml -tpng *.puml && plantuml -tsvg *.puml
```

Requiere PlantUML y Graphviz (`brew install plantuml graphviz`). Al cambiar controladores, servicios o integraciones, actualizar el diagrama correspondiente en el mismo cambio.

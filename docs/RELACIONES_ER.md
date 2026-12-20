# Relaciones actuales — diagrama ER

El diagrama representa las FK y tablas declaradas en las migraciones. Las relaciones QR nuevas se probaron en SQLite en memoria y la migración se aplicó a la SQLite temporal persistente, no a MariaDB. Las columnas de sesión web, caché y colas se detallan en [MODELO_BASE_DATOS.md](MODELO_BASE_DATOS.md). No hay integración bancaria real ni tablas de impresión.

```mermaid
erDiagram
    USERS ||--o{ BRANCH_USER : asignacion
    BRANCHES ||--o{ BRANCH_USER : incluye
    BRANCHES ||--o{ REGISTERS : contiene
    USERS ||--o{ REGISTER_SESSIONS : responsable
    REGISTERS ||--o{ REGISTER_SESSIONS : sesiones
    REGISTER_SESSIONS ||--o{ SALES : registra
    SALES ||--o{ SALE_LINES : contiene
    PRODUCTS ||--o{ SALE_LINES : referencia
    BRANCHES ||--o{ STOCKS : inventario
    PRODUCTS ||--o{ STOCKS : existencia
    BRANCHES ||--o{ INVENTORY_MOVEMENTS : registra
    PRODUCTS ||--o{ INVENTORY_MOVEMENTS : tiene
    USERS ||--o{ INVENTORY_MOVEMENTS : realiza
    SALES o|--o{ INVENTORY_MOVEMENTS : origina
    BRANCHES ||--o{ STOCK_MODE_CHANGES : registra
    PRODUCTS ||--o{ STOCK_MODE_CHANGES : cambia
    USERS ||--o{ STOCK_MODE_CHANGES : registra
    REGISTER_SESSIONS ||--o{ CASH_MOVEMENTS : tiene
    USERS ||--o{ CASH_MOVEMENTS : realiza
    USERS ||--o{ POS_REQUESTS : solicita
    REGISTER_SESSIONS ||--o{ QR_PAYMENT_ATTEMPTS : contiene
    REGISTERS ||--o{ QR_PAYMENT_ATTEMPTS : caja
    BRANCHES ||--o{ QR_PAYMENT_ATTEMPTS : sucursal
    USERS ||--o{ QR_PAYMENT_ATTEMPTS : cajera
    QR_PAYMENT_ATTEMPTS ||--o{ QR_ATTEMPT_EVENTS : registra
    USERS o|--o{ QR_ATTEMPT_EVENTS : actor
    QR_PAYMENT_ATTEMPTS o|--o| SALES : vincula
    USERS o|--o{ CATALOG_IMPORTS : crea
    CATALOG_IMPORTS ||--o{ CATALOG_IMPORT_ROWS : contiene
    CATALOG_IMPORT_ROWS ||--o{ CATALOG_IMPORT_STOCK_PROPOSALS : recibe
    BRANCHES ||--o{ CATALOG_IMPORT_STOCK_PROPOSALS : propuesta
    USERS ||--o{ CATALOG_IMPORT_STOCK_PROPOSALS : propone
    CATALOG_IMPORTS ||--o{ CATALOG_IMPORT_REPORTS : genera
    USERS o|--o{ CATALOG_IMPORT_REPORTS : genera
    USERS {
        bigint id PK
        string email UK
        string role
        boolean active
    }
    BRANCHES {
        bigint id PK
        string name
    }
    BRANCH_USER {
        bigint branch_id PK,FK
        bigint user_id PK,FK
    }
    PRODUCTS {
        bigint id PK
        string sku UK
        string factory_code
        bigint retail_cents
        bigint wholesale_cents
    }
    STOCKS {
        bigint branch_id PK,FK
        bigint product_id PK,FK
        string mode
        int units
    }
    REGISTERS {
        bigint id PK
        bigint branch_id FK
        string name
    }
    REGISTER_SESSIONS {
        bigint id PK
        bigint register_id FK
        bigint user_id FK
        datetime opened_at
        datetime closed_at
    }
    SALES {
        bigint id PK
        bigint register_session_id FK
        bigint total_cents
        string payment_method
        bigint qr_payment_attempt_id FK
    }
    QR_PAYMENT_ATTEMPTS {
        bigint id PK
        string public_id UK
        bigint register_session_id FK
        bigint active_session_id FK
        bigint register_id FK
        bigint branch_id FK
        bigint user_id FK
        string status
        bigint total_cents
    }
    QR_ATTEMPT_EVENTS {
        bigint id PK
        bigint qr_payment_attempt_id FK
        bigint user_id FK
        string event
    }
    SALE_LINES {
        bigint id PK
        bigint sale_id FK
        bigint product_id FK
        string sku
        int units
        bigint subtotal_cents
    }
    INVENTORY_MOVEMENTS {
        bigint id PK
        bigint branch_id FK
        bigint product_id FK
        bigint user_id FK
        bigint sale_id FK
    }
    STOCK_MODE_CHANGES {
        bigint id PK
        bigint branch_id FK
        bigint product_id FK
        bigint user_id FK
    }
    CASH_MOVEMENTS {
        bigint id PK
        bigint register_session_id FK
        bigint user_id FK
        bigint amount_cents
    }
    POS_REQUESTS {
        bigint id PK
        bigint user_id FK
        string request_key
    }
    CATALOG_IMPORTS {
        bigint id PK
        bigint created_by FK
        string status
    }
    CATALOG_IMPORT_ROWS {
        bigint id PK
        bigint catalog_import_id FK
        text sku
    }
    CATALOG_IMPORT_STOCK_PROPOSALS {
        bigint id PK
        bigint catalog_import_row_id FK
        bigint branch_id FK
        bigint user_id FK
    }
    CATALOG_IMPORT_REPORTS {
        bigint id PK
        bigint catalog_import_id FK
        bigint user_id FK
    }
```

En `inventory_movements.sale_id`, `catalog_imports.created_by` y `catalog_import_reports.user_id`, la relación es opcional. La restricción de una sesión abierta por caja o cajera está en los servicios y bloqueos; los índices actuales de búsqueda no son una restricción única que por sí sola imponga esa regla.

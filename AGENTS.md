# AGENTS.md — order-service

## Current scope and authoritative sources

Project Initialization only: technical NestJS scaffold with GET /health, validation/error handling, configuration and tests. Do not implement business logic, Domain Entities/States, repository implementations, schema or actual migrations until separately requested. Do not configure shared Nginx/Compose or initialize frontend. No automatic commit or push; user review is required.

Canonical design is GitHub DUT-KTPM/infrastructure, locally ../infrastructure/AGENTS.md and ../infrastructure/docs/. Read it when accessible. A full readable reference snapshot exists in docs/reference/ (including its AGENTS.md and all design docs), with source base commit and SHA-256 manifest in docs/reference/source-manifest.json. Read docs/reference/SOURCE.md first. Snapshots are references, not independently editable contracts or permission to implement illustrative design code. Later user instructions take precedence. Refresh canonical docs and all affected provider/consumer copies together when approved contracts change.

Before changes read requirements/ (all BR/FR/NFR), relevant use_cases/, strategic_ddd/, domain-model-design/, clean-architecture/, microservices-design/data_consistency.md and db-design/ under docs/reference/docs/. Read api-doc/api_conventions.md, integration_flows.md, README.md and these provider/consumer contracts: api-doc/order_api.md + openapi/order.openapi.yaml; api-doc/menu_api.md + openapi/menu.openapi.yaml; api-doc/table_api.md + openapi/table.openapi.yaml; api-doc/user_api.md + openapi/user.openapi.yaml. Order/Billing also read state-pattern-design/. OpenAPI wire contracts are authoritative; examples are not implementations.

## Business boundary and planned models

Core subdomain: own order lifecycle, items, historical price/name snapshots and Order state transitions (FR-O01–O08, UC-O01–O05, BR-O01–O09). Do not own current menu prices, table state or invoices.

Order is the Aggregate Root, containing OrderItem Entities and local Money Value Objects; IOrderRepository saves the whole aggregate in a local transaction. All item mutations pass through Order: no independent OrderItemRepository. Money is non-negative safe integer VND; quantity positive integer. Only currently available products can be added. Preserve name/unitPrice snapshots; merge only same productId AND unitPrice, keep different prices in different lines. Increasing quantity checks current Menu data; price changed means PRODUCT_PRICE_CHANGED and use Add Item for a new-price line.

## Database ownership

Only this service's independent Neon Project and its default database neondb. Planned tables: orders, order_items. Identical neondb names across projects do not mean shared ownership. DATABASE_URL is runtime; DIRECT_DATABASE_URL is the direct endpoint on the SAME owned project/database for future migrations. Use TLS with certificate verification, synchronize:false, migrationsRun:false. Never access another service's database or create cross-service FK/ORM joins. No real ORM entity/schema/migration in this phase. Local PostgreSQL is an explicit future offline fallback only, with separate databases and roles.

## API contracts and dependencies

Public: POST /api/orders (STAFF), GET /api/orders, /api/orders/active, /api/orders/{id} (both roles), POST /api/orders/{id}/items, PATCH/DELETE /api/orders/{id}/items/{itemId}, POST /api/orders/{id}/cancel (STAFF). Internal, billing caller only: GET /internal/orders/{id}; POST /internal/orders/{id}/prepare-checkout, /mark-paid, /abort-checkout. Staff identity comes from verified JWT, never arbitrary body data.

Menu for current Product data; Table for occupy/release; User for current auth-status. Billing consumes internal checkout operations. No direct SQL into those services and no callback into Billing to inspect invoice storage.

These are planned APIs only; initialization implements GET /health on 3004 and Swagger /docs, /docs-json. Health returns {data:{status:'ok',service:'order-service'}} and checks process liveness only. Runtime Swagger must not claim business endpoints are implemented. Future success envelopes {data}, paged lists {data,meta}; errors {error:{code,message,details}}; 204 has no body. PATCH User/Product/Table information rejects empty {} and unknown properties (minProperties:1, additionalProperties:false); optional fields alone do not enforce nonempty PATCH. Do not implement business DTOs now.

Protected APIs must enforce exact role/current ACTIVE status (fail closed), JWT RS256 30-minute validity/issuer/audience/sub and internal X-Service-Name + X-Service-Token caller allowlists. Do not implement authentication during initialization or expose internal routes via Gateway. Pagination defaults page=1/limit=20/max=100.

## Clean Architecture and Dependency Rule

| Location | Contents | Allowed dependencies |
|---|---|---|
| src/domain | entities, value-objects, states, enums, repositories (interfaces), errors | Domain only, plain TypeScript |
| src/application | use-cases, dto (Input/Output), ports (gateway interfaces) | Application, Domain |
| src/infrastructure | config, persistence/entities/mappers/repositories/migrations, gateways, external-dtos | Infrastructure, Application, Domain |
| src/presentation | controllers, dto/requests/responses/internal, guards, decorators, filters | Presentation, Application; Domain types when necessary |
| src/app.module.ts, create-application.ts, main.ts | Composition Root/bootstrap/DI | Required layers |

Domain/Application never import NestJS, TypeORM, HTTP DTOs or concrete adapters. Repository interfaces belong to Domain; external service ports to Application. Only Infrastructure implements ORM repositories and outbound HTTP gateways. Controllers translate/validate HTTP and call Application; never call concrete persistence directly. Provider internal API DTOs belong to Presentation; outbound external-service DTOs belong to Infrastructure and are mapped to plain Application input/output. Do not import source/DTO classes from another repo. Technical service identity is injected at Composition Root, not imported by Presentation from Infrastructure.

No Domain BaseEntity. Optional BaseOrmEntity/AuditableOrmEntity are Infrastructure-only mapping helpers local to this service, never shared or TypeORM Active Record. No generic repository, event bus, CQRS or unapproved design pattern.

## Conventions and verification

Use Node.js 24.21.0 LTS, npm 11.19.0, pinned NestJS 11.2.12 and matching package-lock.json. Keep each repository independently installable/buildable; no root npm workspace/shared source. Files kebab-case, types/classes PascalCase, methods camelCase, enum values UPPER_SNAKE_CASE. Use .dto.ts for HTTP DTOs, Input/Output for Application types, .orm-entity.ts for mappings, .use-case.ts for use cases. DTOs never expose ORM objects/password hashes/secrets. DI tokens/factories belong at Composition Root.

Run npm install (npm ci when using the reviewed lock), npm run build, npm run lint, npm run format:check and npm test. npm test runs Jest projects test/unit, test/integration, test/e2e; selectors are test:unit/test:integration/test:e2e. Current integration tests exercise a test-only HTTP controller and global pipeline; current E2E proves DB-free health/Swagger. Test-only routes must never enter AppModule. Future Domain tests use pure TypeScript, Application tests fake ports, DB integration uses a separately authorized isolated owned DB. Do not claim business/concurrency/Neon tests have passed at initialization.

## Prohibitions and accepted MVP limits

Do not commit .env, credentials, live connection strings, JWT keys/tokens or log their values. Only empty placeholders in .env.example. Do not enable synchronize or auto-run migrations. Do not share Domain/Infrastructure code, create nested Git repositories or add business features outside approved BR/UC.

Exactly six designed tables across five contexts. No order_operations, checkout_processes, table_release_records or aborted_checkouts. No Recovery Worker, automatic crash recovery, keyed mutex, lease, fencing, tombstone, Redis, broker, distributed lock, Saga framework or durable execution/progress API/state. Keep local transactions, optimistic/checkout locks, partial unique OPEN/table, invoice order/checkout uniqueness, atomic owner updates and basic idempotency for later implementation. No database transaction across REST. Payment already recorded is never charged again or automatically rolled back. Partial failure, process crash or delayed requests may require manual reconciliation; do not promise global ACID/exactly-once/automatic completion.

## Order Aggregate, State and consistency guidance for the next implementation phase

- OrderState/OpenState/PaidState/CancelledState belong to Domain. Only OPEN/PAID/CANCELLED business states. Delegate behavior through State; no public setStatus. Rehydrate State with mapper from persisted enum without recreating identity/snapshots/version. Do not implement these classes in initialization.
- OPEN permits changes/cancel only without checkout lock; PAID/CANCELLED are immutable terminal states. An empty OPEN order may exist but cannot check out.
- Checkout Lock is nullable orders.checkout_id, not a fourth state, lease, TTL or distributed mutex. prepare validates OPEN/nonempty/expectedVersion; same holding checkoutId returns snapshot before old preview version validation; another key conflicts. Keep checkoutId after PAID. mark-paid by the same key is a no-op without a new version/closedAt. abort only matching key when Billing knows compensation is safe, never just because a timeout elapsed.
- Optimistic Locking uses expectedVersion/CAS and local transaction for Order plus all items. No SQL transaction remains open across HTTP; failed CAS rolls back item mutations. A partial unique index ensures at most one OPEN/table. No-op replay does not increment version.
- Basic create idempotency: mandatory stable client UUID orderId in body, persisted as orders.id. Look up before occupy; matching tableId/staffId returns current Order with 200 even PAID/CANCELLED. Different payload/actor conflicts; new create returns 201. No separate Idempotency-Key header or request ledger. Cancel already CANCELLED is an Application no-op and may release only the matching owner; Domain terminal mutations remain forbidden.
- Billing coordinates prepare → invoice commit → mark-paid → release synchronously. Do not automatically resume after a crash, release on timeout or undo a committed invoice. Partial failure/delayed requests can require manual reconciliation. Future tests must cover historical prices, state/lock restrictions, CAS rollback, stable-ID replay and release that cannot affect a new owner.

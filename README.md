# order-service

CSMS NestJS service, port **3004**, being implemented incrementally. Steps 1–2 add the pure TypeScript Money Value Object, OrderItem Entity and unit tests. Order/State, business APIs, repository adapters, schema and migrations are not implemented yet.

## Install and run

Use Node.js **24.21.0 LTS** and npm **11.19.0** (see .nvmrc/.node-version/package.json). All five services pin the same dependencies and retain package-lock.json.

```sh
npm install
cp .env.example .env
npm run start:dev
```

On PowerShell use `Copy-Item .env.example .env`. DATABASE_ENABLED=false by default: no database or credentials needed.

```sh
npm run build
npm run start:prod
curl http://localhost:3004/health
```

Health response: `{"data":{"status":"ok","service":"order-service"}}`. This is process liveness only, not DB readiness. Swagger UI: [localhost:3004/docs](http://localhost:3004/docs); JSON: /docs-json. Runtime Swagger contains only health. Official future business APIs remain in [the contract snapshot](docs/reference/docs/api-doc/README.md). No global /api prefix is added to health.

## Verify

```sh
npm run build
npm run lint
npm run format:check
npm test
```

Tests cover Money validation/arithmetic and OrderItem creation, rehydration, snapshot preservation, quantity changes and subtotal overflow; unit configuration boundaries; integrated validation/error filtering; and the complete DB-free health application. See [test/README.md](test/README.md).

## Architecture

- `src/domain`: Money Value Object, OrderItem Entity and their validation errors; Order, states, enums and repository interfaces remain unimplemented.
- `src/application`: use-cases, dto input/output, ports (empty).
- `src/infrastructure`: config; persistence entities/mappers/repositories/migrations and external gateways/DTOs remain empty.
- `src/presentation`: health controller/response DTO and global exception filter; request/internal DTOs, guards/decorators remain empty.
- `src/app.module.ts`, `src/create-application.ts`, `src/main.ts`: Composition Root.
- `test/unit`, `test/integration`, `test/e2e`: separate Jest projects.

Domain/Application must stay independent of NestJS/ORM/HTTP DTOs. No Domain BaseEntity or shared code package. See [AGENTS.md](AGENTS.md).

## Step 1: Money

`src/domain/value-objects/money.ts` represents an immutable integer VND amount from 0 to Number.MAX_SAFE_INTEGER (9007199254740991). Zero supports the total of an empty order; OrderItem enforces positive unit prices. There is no currency field because the service uses VND only.

```ts
const unitPrice = new Money(30000);
const subtotal = unitPrice.multiply(3); // 90000 VND
const total = subtotal.add(new Money(35000)); // 125000 VND
unitPrice.equals(new Money(30000)); // true, compares values
```

Construction rejects negative, fractional and unsafe amounts. Multiplication requires a positive safe integer; OrderItem adds its own quantity limit. Addition and multiplication return new Money objects, validate the resulting amount and leave their operands unchanged. Invalid input or overflow throws MoneyValidationError, a plain Domain error with code VALIDATION_ERROR and field amount or quantity; no HTTP mapping is introduced yet. Object.freeze prevents runtime mutation as well as TypeScript's readonly restriction.

## Step 2: OrderItem

`src/domain/entities/order-item.ts` represents one order line: id, productId, productName, unitPrice (Money) and quantity. The application supplies UUID identities and the name/price snapshot. Creation and rehydration validate and copy their input; neither generates new IDs nor fetches current Menu data. Names retain their supplied text and contain 1–150 Unicode code points, matching the upstream Menu name and designed storage length. Unit price must be positive, and quantity is an integer from 1 to 2147483647.

`changeQuantity(3)` sets the absolute quantity to 3 while preserving identity, name and price. It validates quantity and subtotal before mutation; failure leaves the line unchanged. `calculateSubtotal()` returns Money equal to unitPrice multiplied by quantity, without storing a second derived total. Invalid line fields throw OrderItemValidationError; subtotal overflow uses MoneyValidationError.

Example: 2 coffees recorded at 30000 VND and 1 coffee recorded later at 35000 VND are separate lines totaling 95000 VND. The future Order aggregate decides merging by productId AND unitPrice and preserves the original name snapshot. Order will own item mutations and expose copies or read-only snapshots instead of mutable item references. Application will verify Menu availability/current price before adding or increasing quantity. These checks are not implemented by the standalone OrderItem; it has no repository, HTTP endpoint or state machine of its own.

## Database configuration

This service owns one independent Neon Project and its default **neondb**; each other service has its own project/credentials even though the database name is identical. Set DATABASE_ENABLED=true and a local DATABASE_URL only when intentionally checking your owned project. Neon requires TLS; configuration verifies certificates and rejects non-TLS URLs. synchronize and migrationsRun are always false. No schema creation occurs. DIRECT_DATABASE_URL is the non-pooler URL to the same owned project/neondb, reserved for future explicit migrations; createMigrationOptions only builds options, it does not run migrations. There is no migration CLI/script or migration yet.

.env.example contains empty placeholders; never commit real .env, URLs, keys or tokens. Startup errors are redacted. PostgreSQL Docker remains an explicitly configured offline fallback in the overall design; it is not provisioned here. This initialization config intentionally targets Neon/neondb; a later approved offline configuration must preserve separate local databases/roles.

## Container

```sh
docker build -t csms-order-service .
docker run --rm -p 3004:3004 -e DATABASE_ENABLED=false csms-order-service
```

The Dockerfile uses the same pinned Node version, separate build/runtime stages and a non-root runtime. Supply secrets only at runtime. No Nginx or overall Compose is configured in this phase.

## Canonical design

[../infrastructure/docs](../infrastructure/docs/project_structure.md) in GitHub repository [DUT-KTPM/infrastructure](https://github.com/DUT-KTPM/infrastructure) is authoritative. A complete readable snapshot is in [docs/reference](docs/reference/SOURCE.md), including all five OpenAPI files and dependencies' contracts. Its manifest records the source base commit plus per-file SHA-256 for the reviewed uncommitted changes. Update canonical documents first and refresh snapshots together; do not edit a copied contract independently. Design SQL under docs/reference is reference documentation, never an executable application migration.

Implementation follows the incremental sequence in AGENTS.md. Money and OrderItem with unit tests are implemented; the next step is Order with State Pattern. Preserve the approved MVP limits: no recovery infrastructure or distributed framework. No automatic commit or push.

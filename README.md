# order-service

CSMS NestJS service, port **3004**, being implemented incrementally. Steps 1–4 implement Domain; Application slices 5a–5c add create-order, item operations, public queries and cancellation with ports and unit tests. Application slice 5d adds internal read/prepare/mark-paid/abort checkout use cases. The planned Application layer is complete with 12 use cases and fake-based unit tests. Persistence slices 6a–6d add ORM mapping, the initial migration and Order repository reads and writes. Slice 6e verifies rollback and concurrent writes with PostgreSQL. API slices 7a–7b add the User HTTP gateway, JWT verification and three public order reads.

## Install and run

Use Node.js **24.21.0 LTS** and npm **11.19.0** (see .nvmrc/.node-version/package.json). This service pins its dependencies and retains package-lock.json.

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

Health response: `{"data":{"status":"ok","service":"order-service"}}`. This is process liveness only, not DB readiness. Swagger UI: [localhost:3004/docs](http://localhost:3004/docs); JSON: /docs-json. Runtime Swagger documents health in DB-free mode and adds the Order read endpoints when the database is enabled. The full API contract is in [the contract snapshot](docs/reference/docs/api-doc/README.md). No global /api prefix is added to health.

## Verify

```sh
npm run build
npm run lint
npm run format:check
npm test
```

Tests cover Domain and Application create/item/query/cancel and all internal checkout operations with fake dependencies, including current authorization, stable-ID replay, Menu snapshots/price checks, version conflicts and failure handling; configuration boundaries; the integrated HTTP pipeline; and DB-free health/Swagger. See [test/README.md](test/README.md).

## Architecture

- `src/domain`: Money, OrderItem, Order/State, checkout, Domain errors and the initial IOrderRepository contract.
- `src/application`: all 12 planned use cases (create, item operations, queries, cancel and internal read/prepare/mark-paid/abort), plain inputs/outputs, User/Table/Menu/ID generator ports, shared authorization and typed errors.
- `src/infrastructure`: configuration, Order persistence entities, mapper, initial migration, Order repository and the outbound User gateway.
- `src/presentation`: health and public read controllers, HTTP DTOs, JWT guard, actor decorator and global exception filter.
- `src/app.module.ts`, `src/create-application.ts`, `src/main.ts`: Composition Root.
- `test/unit`, `test/integration`, `test/e2e`: separate Jest projects.

Domain/Application must stay independent of NestJS/ORM/HTTP DTOs. No Domain BaseEntity or shared code package. See [AGENTS.md](AGENTS.md).

## API slice 7c: Menu and Table gateways

`HttpMenuGateway` reads current product name, price and status from `GET /internal/products/{id}`. An unavailable product is still a valid result for Application to evaluate. Only HTTP 404 with the contract code `PRODUCT_NOT_FOUND` returns null.

`HttpTableGateway` calls `POST /internal/tables/{id}/occupy` or `/release` with `{ orderId }`. Occupy checks that the response identifies the requested table and owner. A valid `released: false` means the table no longer belongs to the request's order. The adapter preserves documented Table errors and rejects inconsistent responses. The use cases continue to handle uncertain writes and reconciliation.

Configure the HTTP(S) origins as `MENU_SERVICE_URL` and `TABLE_SERVICE_URL`, with `ORDER_SERVICE_TOKEN` provisioned for the `order` caller. Requests have a two-second timeout and reject redirects. The adapters make one attempt per operation.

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

Example: 2 coffees recorded at 30000 VND and 1 coffee recorded later at 35000 VND are separate lines totaling 95000 VND. Order decides merging by productId AND unitPrice and preserves the original name snapshot. Order owns item mutations and exposes defensive item copies instead of mutable internal references. Application will verify Menu availability/current price before adding or increasing quantity. These checks are not implemented by the standalone OrderItem; it has no repository, HTTP endpoint or state machine of its own.

## Step 3: Order and State Pattern

`Order.create` creates an empty OPEN order from application-supplied order/table/staff IDs, version 1, no checkout lock and no close time. `Order.rehydrate` restores stored identity, items, state, lock, version and timestamps without replaying creation. Rehydration validates the stored status/lock/close-time combination, unique line IDs and product/price pairs, valid line data and safe aggregate total. A locked or paid order must contain items.

`Order.addItem` merges the same productId and unitPrice while retaining the existing line ID and historical name; different prices remain separate lines. UUID comparisons are case-insensitive. `updateItemQuantity` sets absolute quantity, with identical quantity a no-op. `removeItem` can leave an empty OPEN order. All changes validate a candidate item list and its total before applying it, so failures leave the aggregate unchanged. `calculateTotal` derives Money from the line subtotals. Order copies input and output items and dates; changing a returned item cannot bypass its rules.

`OrderState` is the behavior interface. OpenState allows edits and returns CancelledState from cancel; PaidState and CancelledState reject changes with their corresponding Domain error code. Order derives status from its private State, so there is no public status setter. `Order.cancel` requests the next State, checks the checkout lock, then records the next State and close/update times while retaining line snapshots. An OPEN order restored with a checkout lock rejects edits/cancel. Terminal orders are read-only; cancel replay belongs to a later Application use case.

The State interface declares prepareCheckout/markAsPaid permissions as designed. These methods alone do not perform payment or validate a checkout key; Order adds the local checkout rules in step 4 below. Current Menu availability/price checks, actor authorization, stable-ID create replay, database transactions, CAS and table occupy/release remain later Application/Infrastructure work.

`Order.version` remains the version loaded from persistence. The future repository will compare it with the stored version, increment on a successful changed save and return a rehydrated saved aggregate. The current in-memory methods update timestamps but do not claim optimistic concurrency protection. No-op quantity updates retain the timestamp and version.

## Step 4: Domain checkout

`prepareCheckout(checkoutId, expectedVersion)` requires a valid UUID and an OPEN order. If the order already holds the same key, it returns without mutation before comparing the old preview version. Another held key fails with CHECKOUT_IN_PROGRESS. A new checkout requires a valid matching expectedVersion and nonempty items, then records the key and updatedAt. It stays OPEN; the existing item/cancel guards now block changes. UUID comparisons are case-insensitive. The method changes only the in-memory aggregate; the future use case must persist the lock through CAS before returning a checkout snapshot built from the saved aggregate.

`markAsPaid(checkoutId)` requires the matching held key and delegates the state transition to State, records closedAt/updatedAt and retains checkoutId. PAID with the same key is a no-op, preserving timestamps and loaded version even after rehydration. Billing must call only after its invoice is committed; Order cannot inspect invoice storage or verify that precondition locally. This method does not charge money, create an invoice or release a table.

`abortCheckout(checkoutId)` checks OPEN through State. It returns false without mutation if already unlocked, rejects another held key and returns true after clearing a matching lock and updating updatedAt. Status and line snapshots remain unchanged. PAID/CANCELLED cannot abort. Billing must first establish that compensation is safe: no invoice exists and no insert/commit or competing payment request has an unresolved outcome. A timeout alone is insufficient. There is no timer, TTL or automatic unlock/recovery.

All rejected operations leave the aggregate unchanged. New checkout errors use the approved INVALID_CHECKOUT_ID, VERSION_CONFLICT and ORDER_IS_EMPTY codes. These are Domain errors, not HTTP mappings yet. Validation/authentication of requests, persisted version increments, transactions, checkout response mapping and Billing coordination belong to later steps. Domain unit tests do not demonstrate database concurrency or distributed recovery.

## Application slice 5a: Create Order

The Application step is split into small slices for review and explanation. This slice implements CreateOrderUseCase only; it is not connected to an HTTP controller or AppModule yet.

CreateOrderInput contains stable orderId and tableId. execute(input, actorId) receives actorId separately from the future verified authentication boundary, never from an arbitrary staffId in request data. It validates a candidate Order before side effects, reads current role/status through IUserGateway and requires ACTIVE STAFF. MANAGER has no inherited STAFF permission; missing users, locked accounts and unavailable identity dependencies fail closed before order lookup/occupation.

The use case looks up orderId before calling ITableGateway. Existing orders with the same tableId/staffId return their current data with created=false, including PAID/CANCELLED. Mismatched data returns IDEMPOTENCY_KEY_REUSED without exposing the existing actor's order. A new request calls occupy(tableId, orderId), then saves an empty OPEN aggregate with insert-only semantics and returns created=true. Output is plain data with recorded prices/totals and ISO timestamps, no checkoutId or mutable Domain objects. Presentation will later choose the response status/envelope.

IOrderRepository currently declares findById/save, the methods needed here. save(order, null) means insert only; a numeric expectedVersion is reserved for later CAS updates. Infrastructure must save Order/items in a local transaction, never hold that transaction over HTTP, preserve the partial unique OPEN/table invariant and return the rehydrated saved aggregate. Identity conflicts are reread and classified as replay/mismatch. A partial-unique OPEN-table conflict becomes TABLE_OCCUPIED. Tests fake these outcomes; no SQL constraints or concurrency have been exercised yet.

The Table port provides occupy and, from slice 5c, matching-owner release. Its future adapter must validate that the requested table is occupied by the requested order, authenticate internal calls and map known table failures. User/Table wire DTOs remain Infrastructure work; these ports are plain Application contracts. Menu is not needed to create an empty order; it is used by the item use cases below.

Unknown occupy/save outcomes return DEPENDENCY_UNAVAILABLE with stable orderId and manualReconciliationRequired=true. The use case does not automatically retry, release the table or infer rollback from a timeout. This slice has no sufficient proof that concurrent/unresolved work makes compensation safe, so persistence failures after occupy are left for reconciliation or a later sequential retry with the same ID. The accepted delayed/concurrent-request limitations remain; there is no operation ledger, worker, lock framework or recovery promise.

## Application slice 5b: Edit order items

AddOrderItemUseCase, UpdateOrderItemQuantityUseCase and RemoveOrderItemUseCase take plain inputs and a separately verified actorId. They validate IDs/quantity/expectedVersion, share requireActiveStaff with CreateOrderUseCase, load the order and compare its version with expectedVersion. Any current ACTIVE STAFF can edit; staffId remains the original order creator. Domain methods continue to enforce State/checkout lock and safe totals before save.

Add Item obtains current data through IMenuGateway, requires an AVAILABLE product and uses its official name/price. IIdGenerator supplies a new line UUID without importing platform or Infrastructure code into Application. The Domain merges matching product/price lines while retaining existing snapshots; another price creates a separate line. Client-supplied name/price fields are never used.

Update quantity is absolute. Increases require an available Menu product at the historical unit price, otherwise PRODUCT_PRICE_CHANGED requires Add Item to record the new-price quantity separately. Decreases retain the snapshot and do not call Menu. Identical quantity still checks version and Domain State/lock but skips Menu/save, retaining timestamps/version. Remove Item does not call Menu and can leave an empty OPEN order.

Changed operations call save(order, expectedVersion) and map the returned persisted aggregate to OrderOutput. Repository reads must return detached aggregates; mutations in a failed attempt must not alter stored data. Infrastructure must implement atomic Order/items CAS and return the updated version. Known VERSION_CONFLICT is preserved; unknown save outcomes are reported for reconciliation, never automatically retried. Helper functions share validation/load/save/Menu checks without adding a generic repository or service framework. Wire DTOs and runtime adapters are still Infrastructure work.

Tests use a fake detached store that increments version on successful writes. They verify call/branch behavior, historical prices, no-op/decrease/remove independence from Menu, authorization, terminal/lock restrictions, overflow and failed save handling. They do not prove real SQL constraints, concurrent CAS, HTTP integration or distributed recovery. These mutation use cases are reserved for the write API slice.

## Application slice 5c: Queries and cancellation

GetOrderUseCase reads detail (ORDER_NOT_FOUND when absent). GetActiveOrderUseCase reads the OPEN order for a table, including a checkout-locked order, or returns null. ListOrdersUseCase validates optional table/status filters and pagination (page 1–2147483647, default 1; limit 1–100, default 20), then returns plain orders/page/limit/total. The repository filters before pagination and orders by createdAt DESC, id DESC for stable ties. SQL paging/ordering/counting remains future adapter work. Queries require a current ACTIVE MANAGER or STAFF through requireActiveUser; mutations reuse it through requireActiveStaff and still reject Manager. Actor identity must come from the future verified authentication boundary. Public outputs omit checkoutId.

CancelOrderUseCase requires current ACTIVE STAFF, loads a detached order, checks expectedVersion and calls Domain cancel for a new cancellation. It saves through CAS and waits for confirmed persistence before calling Table release(tableId, orderId). The release adapter must perform atomic matching-owner release; false (already free or another owner) is a successful no-op. Any Staff can cancel; staffId remains the original creator. Historical items/prices are retained.

Already CANCELLED is handled before comparing the old version: return current snapshots without another save/version/timestamp change, and attempt matching-owner release again. Domain terminal-state rules remain intact. A Table error leaves the order CANCELLED and reports DEPENDENCY_UNAVAILABLE with orderId/manualReconciliationRequired=true. Ambiguous save never triggers release or automatic retry. An explicit later cancel request can reread persisted cancellation and release again; there is no background recovery or cross-service transaction.

Tests verify authorization before order reads, pagination/filter delegation, missing detail versus absent active order, terminal snapshots, cancellation ordering, unchanged replay, state/lock/version rejection, CAS conflict, ambiguous save and Table failure followed by explicit retry. Fake repositories model detached saves/version increments; they do not prove real SQL constraints, sorting/pagination, concurrent CAS or atomic release. Controllers, DI, JWT verification, HTTP gateways and database adapters are still future work. These use cases are not registered in AppModule/Swagger yet.

## Application slice 5d part 1: Internal read and prepare checkout

GetInternalOrderUseCase validates the order UUID, reads through IOrderRepository and returns the current snapshot for Billing, including checkoutId (null when unlocked). OPEN, PAID and CANCELLED can be read; the use case does not decide whether Billing should create an invoice. Public OrderOutput still omits checkoutId. All outputs contain plain values, recorded item prices/names and ISO timestamps, without mutable Domain objects.

Both use cases accept a separately supplied caller identity and require exactly billing. This is a caller allowlist, not credential verification: the future internal HTTP guard must verify X-Service-Name/X-Service-Token before supplying that identity. Never pass a raw request header as an authenticated caller. No User/Menu/Table calls are needed here; Billing is responsible for the Staff payment flow. Billing controllers and service-token authentication are planned for slice 7e.

PrepareCheckoutUseCase validates UUIDs and expectedVersion bounds, loads a detached aggregate, and calls Order.prepareCheckout. Domain checks OPEN, matching key, checkout conflicts, preview-version equality and nonempty items. For a new lock, save(order, expectedVersion) must confirm the persisted CAS update before returning a prepared snapshot. The result uses the saved version and includes only orderId/tableId/checkoutId/status/version, recorded productName/unitPrice/quantity lines and totalAmount, as designed for Billing.

When the same key already holds the OPEN order, Domain accepts replay before comparing the old preview version. Application skips save and returns the stored snapshot, preserving version/timestamps. Input shape validation still rejects malformed UUIDs or out-of-range versions. A different key conflicts; terminal orders cannot prepare. CAS conflict is returned directly, without automatic reread/write retry. An ambiguous save reports DEPENDENCY_UNAVAILABLE with orderId, checkoutId and manualReconciliationRequired=true; it never triggers unlock/abort. A later explicit retry reads the current persisted outcome. Prepare does not create an invoice or mark the order PAID.

Fake-repository tests cover snapshot isolation, caller restrictions, save-before-response, persisted version, stale-version same-key replay, different-key/state/empty/version conflicts, CAS rejection and unknown save outcomes both before and after simulated commit. These tests model repository behavior; real DB CAS, concurrent requests, HTTP authentication and service integration remain unverified. No schema/migrations or mark-paid/abort Application use cases are added in this slice.

## Application slice 5d part 2: Mark paid and abort checkout

MarkOrderPaidUseCase accepts orderId/checkoutId and a verified Billing caller identity. Billing must have committed its invoice first; Order cannot verify or access Billing storage. The use case loads the aggregate, calls Order.markAsPaid, saves changed state using the loaded version/CAS and returns orderId/status=PAID/version/closedAt from the saved aggregate. It retains checkoutId and recorded lines. PAID with the same key (case-insensitive UUID) returns the stored result without another save or version/timestamp change; another key is rejected by Domain. Mark-paid does not release a table: Billing coordinates that next step.

AbortCheckoutUseCase accepts the same identifiers and Billing caller identity. Billing must establish safe compensation before calling: no invoice exists and no insert/commit/competing request remains unresolved. A timeout alone is insufficient. Order.abortCheckout enforces OPEN and matching held key. A changed abort clears the lock, stays OPEN, saves through CAS and returns aborted=true with the saved version. Already unlocked OPEN returns aborted=false without saving or changing timestamps/version, including explicit replay after a prior abort. PAID/CANCELLED reject abort; another held key cannot be cleared. There is no abort ledger or protection against every delayed request.

Both operations use the currently loaded persistence version rather than the old preview version; prepare already checked that preview. The shared saveCheckoutOrder helper is used by prepare/mark-paid/abort. It waits for save confirmation, preserves VERSION_CONFLICT without automatic retry, and reports ambiguous outcomes as DEPENDENCY_UNAVAILABLE with orderId/checkoutId/manualReconciliationRequired=true. Abort error details retain the request checkoutId even after clearing the in-memory lock. An explicit later request rereads stored state; no background recovery or inferred rollback is added. Order does not assert paymentRecorded because it cannot inspect invoices; Billing must report known invoice commit and reconciliation details to the client when downstream work fails.

Application is now complete against the planned Order use cases: create; add/update/remove item; detail/active/history reads; cancel; internal read/prepare/mark-paid/abort. Domain and Application remain framework/ORM independent. Fake tests cover all checkout branches including loaded-version CAS, state/key guards, no-op timestamps, save-before-response and failed/ambiguous saves with explicit replay. They do not prove real SQL transactions/concurrency, service authentication or Order/Billing/Table HTTP integration. Billing checkout use cases are wired to HTTP in slice 7e.

## Persistence slice 6a

`OrderOrmEntity` maps to `orders` and `OrderItemOrmEntity` maps to `order_items`. The only ORM relation is between these tables. IDs and timestamps are assigned from the Domain when mapping for persistence. The version is copied as-is for the future repository's CAS update.

`OrderMapper.toDomain` requires loaded items and restores the aggregate through `Order.rehydrate`. It preserves status, checkout ID, version, timestamps and recorded item names and prices. A loaded empty order has `items: []`. PostgreSQL `bigint` prices use strings on the ORM side, with validation before conversion to Domain `Money`. Unit tests exercise both directions and build TypeORM metadata without a database connection.

## Database configuration

Order owns one independent Neon project and its neondb database. When DATABASE_ENABLED=true, NestJS uses DATABASE_URL and registers both Order ORM entities. With DATABASE_ENABLED=false, health runs without connecting to PostgreSQL. Both paths that connect to Neon use TLS with certificate verification and keep synchronize and migrationsRun disabled.

Slice 6b adds CreateOrderTables1796256000000. Its up method creates orders, order_items, the local order-item foreign key and the indexes and checks defined in the approved schema. In particular, the partial unique index prevents two OPEN orders for one table. Its down method drops order_items before orders and would delete their data.

After the target database has been reviewed, run npm run migration:run from the service root. The command builds the service, then runs the compiled migration entry point. Supply DIRECT_DATABASE_URL through the process environment or a local .env file. It must use the direct endpoint for the same owned project and database. The command uses a separate DataSource and explicitly applies pending migrations in one transaction. TypeORM records applied migrations in its migration history table. Run a single migration process per database.

The .env.example file contains placeholders only. Keep real URLs local and out of logs. The migration is ready for an approved database run. Live migration and PostgreSQL constraint checks remain part of persistence verification.

## Persistence slice 6c

`TypeOrmOrderRepository` reads one order by ID or looks up the OPEN order for a table, including an order locked for checkout. A left join loads all item rows and preserves empty orders. Missing orders return null. Results pass through `OrderMapper.toDomain`.

History uses the same optional table/status filters for the count and page. It sorts parent orders by `createdAt DESC, id DESC`, then applies offset `(page - 1) * limit` and limit. It fetches item rows for the page in one batch and groups them by order ID. A short PostgreSQL REPEATABLE READ transaction keeps the count, page and items on the same snapshot within that call. An out-of-range page returns an empty list with the filtered total.

## Persistence slice 6d

`save(order, null)` inserts a new order. With a numeric expected version, the repository updates the order using both its ID and that version in the SQL condition. The same update increments the stored version. An affected-row count of zero results in `VERSION_CONFLICT`, before any item write. Application handles no-op requests before calling `save`.

Once the order update succeeds, the repository replaces only that order's item rows with the aggregate's current snapshot, preserving line IDs, recorded names and prices. All work uses the same transaction manager, including the final read of the saved aggregate. An item error rolls back the parent update, version change and item operations. Duplicate order ID and duplicate OPEN order per table are translated from their specific PostgreSQL constraints. Unit tests exercise the repository flow with a fake transaction manager. Slice 6e tests PostgreSQL rollback and concurrent writes on a disposable local database. See [test/README.md](test/README.md).

## API slice 7a: User auth-status gateway

`HttpUserGateway` implements `IUserGateway` and calls `GET /internal/users/{id}/auth-status` on User Service. Its configuration factory accepts the `USER_SERVICE_URL` HTTP(S) origin and the `ORDER_SERVICE_TOKEN` credential that User expects for the caller `order`. Set these locally or through deployment environment variables. The adapter sends `X-Service-Name: order` and `X-Service-Token`, with a two-second timeout for headers and response body. It rejects redirects and makes one request per call.

A valid response must contain the requested ID and a supported role and status. Only the contract's HTTP 404 with `USER_NOT_FOUND` maps to null. Other response or transport failures cause the Application authorization helper to return `DEPENDENCY_UNAVAILABLE`. Application separately handles missing accounts, locked accounts and role permissions. Local HTTP tests use a stub server. Slice 7b injects this adapter into the public Order read use cases.

## API slice 7b: JWT and public Order reads

With DATABASE_ENABLED=true, configure DATABASE_URL, USER_SERVICE_URL, ORDER_SERVICE_TOKEN and JWT_PUBLIC_KEY before startup. The key is the User Service RSA public key in PEM format. A single-line value may use escaped newlines. DB-free mode still starts with just health and its Swagger route.

GET /api/orders, GET /api/orders/active and GET /api/orders/:id require Authorization: Bearer. The guard verifies RS256, issuer csms-user-service, audience csms-api, expiry and the UUID subject. The current role and account status come from User auth-status on each read. The controller validates query/path DTOs and invokes the appropriate use case. The repository reads PostgreSQL and the controller returns { data } or { data, meta } for a list. No OPEN order for the table yields { data: null }; missing detail yields ORDER_NOT_FOUND.

HTTP integration tests exercise the actual module registration, guards, DTOs, use cases and User HTTP adapter with test RSA keys, a User stub server and a fake repository. PostgreSQL behavior remains covered separately in the persistence suite.

## API slice 7d: Public Order writes

With `DATABASE_ENABLED=true`, Order exposes create, add item, change quantity, remove item and cancel. Each endpoint verifies the bearer JWT and checks current ACTIVE STAFF authorization through User. To use all writes, set `MENU_SERVICE_URL` and `TABLE_SERVICE_URL`. If an origin is missing, operations that call that service return `503 DEPENDENCY_UNAVAILABLE`. Reads and operations that do not call the missing service remain available.

Create accepts a client-generated UUID and returns 201 for a new order or 200 for a matching replay. Item and cancel requests carry `expectedVersion` in the body, except delete, which reads it from the query string. Writes return `{ data: order }` and the saved version. Public controllers delegate price snapshots, version checks and table ownership to the existing use cases, gateways and repository. Cancel persists before asking Table to release. If release fails, the error indicates reconciliation and a later cancel request can retry release.

The HTTP integration suite exercises these routes with signed JWTs, User/Menu/Table stubs over HTTP and a fake repository. Database rollback and competing version updates are covered separately in the PostgreSQL persistence suite.

## API slice 7e: Internal Billing API

With `DATABASE_ENABLED=true`, configure the same `BILLING_SERVICE_TOKEN` in Billing and Order to enable Order's internal routes. Use a distinct token with at least 32 printable ASCII characters and no whitespace or commas. A blank value leaves the internal routes disabled. Billing calls Order over the internal network with `X-Service-Name: billing` and `X-Service-Token`. The guard verifies both headers before supplying the authenticated caller to the controller. Keep internal routes out of the public gateway.

`GET /internal/orders/{id}` returns the internal snapshot. The prepare, mark-paid and abort endpoints delegate to their checkout use cases and return the persisted version. Billing calls mark-paid after committing the invoice, and abort only when Billing establishes that compensation is safe. Order persists only its own lock and state. Invoice storage and table release during payment belong to Billing's orchestration.

The integration suite exercises all four routes, service authentication, checkout errors and replay using an HTTP client and a fake Order repository.

## Container

```sh
docker build -t csms-order-service .
docker run --rm -p 3004:3004 -e DATABASE_ENABLED=false csms-order-service
```

The Dockerfile uses the same pinned Node version, separate build/runtime stages and a non-root runtime. Supply secrets only at runtime. No Nginx or overall Compose is configured in this phase.

## Canonical design

[../infrastructure/docs](../infrastructure/docs/project_structure.md) in GitHub repository [DUT-KTPM/infrastructure](https://github.com/DUT-KTPM/infrastructure) is authoritative. A complete readable snapshot is in [docs/reference](docs/reference/SOURCE.md), including all five OpenAPI files and dependencies' contracts. Its manifest records the source base commit plus per-file SHA-256 for the reviewed uncommitted changes. Update canonical documents first and refresh snapshots together; do not edit a copied contract independently. Design SQL under docs/reference is reference documentation, never an executable application migration.

Implementation follows the incremental sequence in AGENTS.md. Domain and Application slices 5a–5c (Create Order, item operations, public queries and cancellation) are implemented. Application slice 5d completes internal checkout. Persistence and public reads are implemented. The next API slice adds the Menu and Table gateways. Preserve the approved MVP limits: no recovery infrastructure or distributed framework. No automatic commit or push.

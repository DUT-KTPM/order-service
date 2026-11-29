# Tests

Unit: Money input validation, immutable arithmetic, equality and overflow; OrderItem identity/name/price/quantity validation, creation/rehydration, snapshot encapsulation, absolute quantity changes and subtotal overflow; environment/TLS/migration configuration boundaries. Domain tests use plain TypeScript without NestJS, ORM or a database. State/lock rules, Menu checks and merging through Order belong to later steps. Integration: real Nest HTTP pipeline with test-only DTO/controller, validation and error redaction. E2E: full application health and runtime Swagger without DB.

Run `npm test` for all three projects; `npm run test:unit`, `npm run test:integration` and `npm run test:e2e` select a project. Test-only routes never belong to production AppModule. Future DB integration tests require an isolated owned database and must be explicit; none are implemented in this phase.

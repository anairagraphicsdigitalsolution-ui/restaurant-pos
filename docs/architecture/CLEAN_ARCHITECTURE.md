# Clean Architecture — Anaira Restaurant POS

## Goals
- Keep the operator workflow simple while making business rules explicit, testable, and reusable.
- Preserve existing URLs, database schema, plugin IDs, role semantics, and POS behaviour during migration.
- Migrate incrementally by vertical feature slices; no big-bang rewrite and no production migration without review.

## Target dependency direction

```
Next.js App Router (presentation / transport)
        |
        v
Feature application use-cases
        |
        v
Feature domain (entities, policies, validation)
        ^
        |
Infrastructure adapters (Supabase, printing, payment, offline storage)
```

Rules:
1. Domain modules must not import React, Next.js, Supabase, browser globals, or infrastructure.
2. Application use-cases orchestrate domain rules and ports; they must not contain UI code.
3. Infrastructure owns Supabase queries, RPC calls, external APIs, printing, and persistence adapters.
4. App Router pages/components render UI and call application services. Route handlers validate transport input, authenticate, authorize, then invoke use-cases.
5. Service-role credentials remain server-only. Browser code may use only the anon-key client and must rely on RLS.
6. Tenant identity comes from the authenticated server profile, never from a client-supplied restaurant_id.
7. Plugin feature gates and staff permissions are enforced at server boundaries and inside privileged database functions.
8. Stock changes must use atomic use-cases/RPCs and write the inventory ledger in the same transaction.
9. Offline commands must be idempotent, queued, replay-safe, and reconciled against server truth.
10. Keep public route contracts stable; introduce adapters before changing callers.

## Proposed feature structure

```
src/
  modules/
    inventory/
      domain/          # pure rules, types, invariants
      application/     # use-cases and ports
      infrastructure/  # Supabase/RPC adapters
      presentation/    # feature-specific UI components/hooks
    orders/
    billing/
    menu/
    purchasing/
    customers/
    staff/
    plugins/
  shared/
    domain/
    application/
    infrastructure/
app/
  (routes)/            # thin Next.js route/page composition
  api/                 # thin transport adapters
lib/                   # temporary compatibility adapters; shrink over time
supabase/
  migrations/
  tests/
```

## Inventory vertical slice (first migration)
- Domain: quantity validation and stock-delta calculation.
- Application: authenticated stock adjustment client use-case.
- Infrastructure: existing API route and Supabase RPC remain the trusted persistence boundary.
- Presentation: inventory page calls the use-case; it does not construct stock-adjustment HTTP requests itself.

## Migration phases
1. Foundation: architecture rules, shared result/error conventions, domain/application split for inventory.
2. Inventory: item catalogue, adjustments, wastage, transfers, batches, purchasing, recipe/BOM, ledger.
3. Orders & billing: idempotent order lifecycle, payment/refund boundaries, invoice and cash closing.
4. Platform: auth/tenant context, plugin registry, permissions, audit logging, integrations.
5. Offline & devices: local command queue, sync engine, conflict policy, printer/device adapters.
6. UI simplification: reusable layouts, feature navigation, role-aware workflows, responsive POS surfaces.
7. Verification: unit tests, route tests, SQL/RLS tests, migration checks, build/typecheck/lint, E2E and hardware tests.

## Non-goals / safety
- Do not rename database tables, RPCs, plugin codes, or routes as part of structural refactoring.
- Do not combine Restaurant Core with optional plugin modules.
- Do not bypass RLS with service-role calls from client-facing flows.
- Do not deploy migrations or change production data as part of refactoring commits.
- A feature is not complete until its behaviour and permissions are covered by automated tests.

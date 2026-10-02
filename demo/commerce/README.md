# Fieldwork — Scout ecommerce pilot

A local SQLite-backed application for exercising Scout against authentication, roles, frontend flows, backend rules, and durable state. Run `node demo/commerce/server.ts`, then open http://127.0.0.1:4320. State lives under ignored `artifacts/commerce-data`; override with `SCOUT_DEMO_DATA`. No payment provider is connected.

Synthetic accounts: `customer@scout.local`, `other@scout.local`, `admin@scout.local`, all with demo password `scout-demo`. These are public local-demo credentials, not real accounts. Cookie sessions expire after an hour. Customer orders are owner-scoped; only administrators can create products.

Agreed rules: prices are integer USD cents; cart quantities cannot exceed available stock; checkout rechecks stock transactionally; idempotency keys prevent duplicate orders; carts clear only after successful checkout. Orders, items, stock and sessions persist in SQLite.

## Verify

- `node --test demo/commerce/store.test.ts tests/commerce.test.ts`: store rules, persistence, API authorization and real browser flows.
- Open `demo/commerce/project.json` from Scout's **Projects** screen. Review and approve the four browser task drafts before using the UI runner.
- `node demo/commerce/pilot.ts --live`: explicitly execute the four checked-in synthetic contracts with Codex. This creates in-memory approvals for that acceptance run and uses the configured model account. Each attempt has a temporary database/server and independent read-only SQLite verification, and captures Scout's normal evidence and reports. The checked-in catalog remains unapproved.

## Guided connection example

Start the demo with `SCOUT_TEST_MODE=1 node demo/commerce/server.ts` to expose loopback test-only namespace endpoints. In **Connect application**, use the app URL, a guest role, and per-attempt isolation:

- Setup: `[{"method":"POST","path":"/test/namespaces","body":{"id":"{{attemptId}}"}}]`
- Cleanup: `[{"method":"DELETE","path":"/test/namespaces/{{attemptId}}"}]`
- Task start path: `/t/{{attemptId}}/`
- Outcome request: `/test/state/{{attemptId}}`, with an explicit JSON field and expected value.

These hooks are disabled without the test-mode flag. Each namespace has its own database. The supplied custom adapter demonstrates prepared authentication and direct database verification; the generic connection demonstrates explicit HTTP setup, outcome reads and cleanup.

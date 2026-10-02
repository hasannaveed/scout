# Connecting an app

An app integration consists of a project JSON file, a reviewed task catalog, and a trusted local TypeScript or JavaScript adapter. Keep these in the app's test configuration directory. The runnable reference is [fixture/project.json](../fixture/project.json), [fixture/catalog.json](../fixture/catalog.json), and [fixture/adapter.ts](../fixture/adapter.ts).

## Project configuration

```json
{
  "version": 1,
  "name": "My app test environment",
  "catalog": "./catalog.json",
  "adapter": { "module": "./adapter.ts", "options": {} },
  "agent": { "provider": "codex", "reasoningEffort": "low" },
  "maxActions": 20,
  "timeoutMs": 180000,
  "retainVideo": "all",
  "artifacts": "./artifacts"
}
```

Paths resolve from this file, independently of the current working directory. Set the optional agent `model` and `executable` as needed. Only Codex is implemented. `adapter.options` is private app configuration passed to its factory; the module executes with coordinator privileges, so review it as executable code. Catalog content cannot choose modules.

## Reviewed tasks

```json
{
  "version": 1,
  "tasks": [{
    "id": "products.create",
    "title": "Create a product",
    "status": "draft",
    "goal": "Add a product with the supplied name and price.",
    "data": { "name": "Sample {{attempt_id}}", "price": "19.00" },
    "checks": [{ "id": "persisted", "description": "The exact product remains after refresh." }],
    "setup": { "accountRole": "catalog_manager" },
    "effects": ["create_product"]
  }],
  "suites": [{ "id": "smoke", "title": "Smoke tasks", "taskIds": ["products.create"] }]
}
```

Use `catalog show` and `catalog approve --digest` as described in the README. The approval covers all task content except the status and approval record. Editing the goal, data, checks, setup, effects, title, or ID requires review again. The digest detects changed content; it is not a signed identity or authorization mechanism. Adapter changes must be reviewed separately. Runs record an entry-module hash, which does not fingerprint imported dependencies.

Only `goal`, resolved `data`, and the adapter's `startUrl` reach the task agent. Keep navigation hints and implementation details out of public data. `{{attempt_id}}` is the sole supported template, expanded recursively inside data strings for unique test records. `setup`, `effects`, and `checks` stay private. They are descriptive contracts for the adapter, not executable scripts or automatic side-effect enforcement. All declared checks are required.

## Adapter contract

Export `createAdapter(options)` returning the [AppAdapter interface](../src/adapter.ts). Its `prepare(context)` runs once per task attempt. The context contains the resolved task, unique attempt ID, cancellation signal, optional nonsecret `accountRef`, and `deferCleanup(name, callback)`.

1. Validate the task's supported role, side effects, and setup. Establish an isolated test state and prepare the appropriate account.
2. Register cleanup immediately after each resource is acquired. Cleanup runs in reverse order, including when setup fails partway through. Make callbacks tolerant of resources already removed. A cleanup failure stops subsequent tasks in the suite.
3. Return an ordinary starting URL, optional additional `allowedOrigins`, and optional Playwright `storageState`. Use the regular home or landing page; discovering navigation is part of the task. Origin entries must be exact HTTP(S) origins without paths or credentials.
4. Return `verify(page, events)` to inspect the outcome after the agent stops. It receives the recorded evidence events and a private Playwright page and can use read-only database/API checks inside its closure. Return `{id, name, status, reason}` for each catalog check. Status is `satisfied`, `unsatisfied`, or `unknown`. Missing results become unknown; duplicate or unexpected IDs are setup errors. Verify exact task data and persistence, not only a toast or click.
5. Return `classify(events, checks)` to attribute recorded errors. Each finding has `{eventId, kind, reason}`, where kind is `application`, `unresolved`, or `unrelated`. Cite actual evidence for the attribution. Unclassified browser errors and HTTP responses of 400 or greater default to unresolved. Explain expected errors explicitly; do not ignore all console errors or failed requests.

The supplied fixture adapter demonstrates this contract. `tests/runner.test.ts` also exercises a different app with a prepared account cookie and a membership visibility check.

The task agent receives screenshots and can return only validated visible-interface actions. It receives no adapter, page handle, private checks, source files, or previous attempts. Setup and verification can access implementation details in the coordinator; they must not expose them through the public brief or visible debug UI.

## Current operational limits

Project CLI and review attempts run adapters inside bounded worker processes. Setup, verification, cleanup, and worker exit have watchdogs. Keep adapter I/O bounded and honor cancellation for clean shutdown; forced termination quarantines uncertain resources. `timeoutMs` bounds the agent phase, with separate hook limits in `execution`. Trusted in-process helper APIs remain available for tests. Browser sessions are single-tab Chromium; popups, downloads, service workers, and unapproved origins are blocked. Integrations depending on them need additional design and tests before support.

Keep credentials out of catalog data, setup descriptions, and URLs because these are persisted. Prepare authentication through storage state or adapter-owned account handling. Fixed viewport masks can redact screenshots and finalized recordings; they do not automatically detect sensitive data. Console messages are not generally redacted. Test accounts and synthetic data are the current supported operating practice.

Suite summaries preserve earlier failures, linked retries, and unattempted tasks. Explicit dead-owner recovery preserves available evidence without inventing a pass or assuming cleanup. Set `adapter.parallelSafe: true` only when every prepared fixture/account is isolated; configured account references are leased across workers. See [execution operations](execution.md).

## Guided HTTP connections

Open **Connect application** to configure a running test URL, exact additional browser origins, role-to-local-storage-state mappings, setup/cleanup request recipes, and task/check outcome mappings. **Validate connection** performs only URL and local session-file checks; it does not seed data or validate session expiry. **Save connection adapter** writes `scout-connection.ts` and updates project settings without overwriting the original adapter. Stale project edits are rejected.

A recipe is `{ "method": "POST", "path": "/test/setup", "body": { "id": "{{attemptId}}" }, "status": 200 }`. Cleanup is registered before setup. Mutating tasks require per-attempt setup and cleanup referencing `{{attemptId}}`; adapters remain serial by default. Templates also support `{{data.field}}`. Your application must implement the explicit test endpoints; Scout does not invent them. Verifiers use GET-only JSON field/equality checks keyed by `task-id/check-id`; missing checks, roles, or unresolved assumptions block preparation. HTTP failures produce unknown outcomes, never a pass. Use a custom adapter for SQL, complex login, or other application-specific protocols.

## Completing generated browser tasks

With a guided connection saved, open a task and choose **Complete connection**. Supply synthetic inputs, the starting role/path, explicit prerequisite resolutions, and an outcome mapping for every required check. Saving retains source evidence, records the previous task in revision history, clears approval, and binds the task to its connection's setup, cleanup, roles and relevant verifier mappings. Changed connection rules block old approvals in both review and execution.

**Validate setup & cleanup** exercises the configured private hooks with a fresh preflight namespace and reads baseline outcomes, then cleans up even after failure. It does not run the browser goal or report a task pass. Review the resulting baseline and intended effects before approving the completed contract. Complex protocols still use a custom adapter.

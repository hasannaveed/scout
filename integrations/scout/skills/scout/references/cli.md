# Scout operations

All examples use `scout` (or `node /absolute/Scout/src/scout.ts`). Use absolute `--project` paths to avoid choosing the wrong workspace. Every response is one JSON object on stdout: `{ "version": 1, "ok": true, "data": ... }` or `{ "version": 1, "ok": false, "error": { "code": "...", "message": "..." } }`. Read `error.message`; do not silently repeat rejected writes. Exit 0 means successful operation or accepted job, 1 means terminal work did not pass/readiness failed, 2 means invalid request/configuration, 3 means stale state. `ok:true` with exit 1 still contains the actual failed result.

The local coordinator starts on demand without opening a browser. CLI and UI use the same mutation queue, repository jobs, project/catalog and evidence. Logs go to `<artifacts>/.review/coordinator.log`, never stdout. The worker continues after the calling CLI exits. Stop it with `workbench stop` (waits for cancellation/cleanup). Enabled local triggers run while it is alive. If another foreground workbench owns the same project, Scout locates it. Projects with a shared artifact root cannot have separate coordinators. A project switch changes the registered coordinator location and mutation token.

## Inspect first

```sh
scout project show --project /app/.scout/project.json
scout doctor --project /app/.scout/project.json
scout doctor --project /app/.scout/project.json --agent
scout catalog list --project /app/.scout/project.json
scout repository show --project /app/.scout/project.json
scout results --project /app/.scout/project.json
```

`doctor --agent` also checks isolated Codex startup with dummy credentials, without a paid request. Runtime authentication and app setup remain execution-time checks. `init --directory /app/.scout` requires a new directory and creates an unknown-verifier scaffold. It does not connect an application automatically.

## Plan, clarify and draft

```sh
scout repository scan --project /app/.scout/project.json --directory /app
scout repository analyze --project /app/.scout/project.json --focus 'Checkout, persistence and ownership' --max-files 24
scout status --project /app/.scout/project.json --id JOB_ID --wait
scout repository show --project /app/.scout/project.json
scout repository answers --project /app/.scout/project.json --answers-file /tmp/answers.txt --revision CURRENT_REVISION
scout repository analyze --project /app/.scout/project.json --wait
scout repository export --project /app/.scout/project.json --output /tmp/plan.json
```

`repository show` returns `revision`, `plan` (recommendations, questions, gaps, limitations), `answers`, source inventory, history and job. `repository export` includes captured excerpts; `--id` exports a historical plan. Analysis has the existing 15-minute deadline; `--wait` waits for that job and returns terminal status, then export/show retrieves its plan. Failed/cancelled reanalysis preserves the previous completed plan.

Mutation inputs are JSON files passed as `--input /tmp/request.json`:

| Command | Input object |
| --- | --- |
| `repository review` | `{ "planId": "...", "id": "recommendation-id", "disposition": "accepted" }` (also pending/deferred/rejected) |
| `repository proposals` | No input; returns planId and exact proposals |
| `repository apply` | `{ "planId": "...", "selected": [{ "id": "...", "proposalDigest": "...", "previousDigest": null }] }` using current preview fields |
| `repository workspace` | `{ "planId": "...", "name": "App testing", "baseUrl": "http://127.0.0.1:3000", "recommendationIds": ["..."] }` |
| `catalog save` | `{ "task": TASK, "digest": "current-task-digest" }`; omit digest for a new ID |
| `catalog suite` | `{ "suite": { "id": "smoke", "title": "Smoke", "taskIds": ["..."] }, "digest": "current-suite-digest" }`; omit digest for new suite |

Applying proposals requires a project whose `sourceRoot` matches the analyzed repository. Only accepted browser recommendations become proposals. A generated workspace is separate and unapproved; switch to its returned project path before editing its tasks.

TASK uses the existing catalog v1 contract:

```json
{
  "id": "checkout.ownership",
  "title": "Customer cannot view another customer's order",
  "status": "draft",
  "goal": "Attempt to view the supplied order and confirm that access is denied.",
  "data": { "orderReference": "synthetic-order" },
  "setup": { "role": "customer" },
  "checks": [{ "id": "denied", "description": "Access denied without exposing another customer's order." }],
  "effects": []
}
```

Define real prerequisites/checks before using this example. Goal/data reach the tester; checks/setup/effects/source references stay private. Existing source and origin metadata must be preserved when editing. Inspect with `catalog show --task ID`; it returns `task` and `currentDigest`. Do not send computed fields `digest` or `executable` in TASK. Saving strips approval. After explicit user review: `catalog approve --task ID --digest REVIEWED_DIGEST`.

## Connect

`connection show` returns `{config,managed,digest}`. `connection save` takes `{ "config": CONNECTION, "digest": "reviewed-project-digest" }`. This replaces the project adapter selection with Scout's managed HTTP adapter, preserving the original adapter file. Keep an existing custom adapter unless that switch is intended.

CONNECTION is `{version:1,baseUrl,allowedOrigins,roles,isolation,setup,cleanup,checks}`:

- `roles`: role names mapped to `{}` or `{ "storageState": "/local/session.json" }`.
- `isolation`: `read-only` (no write setup/reset, no task effects), or `per-attempt` (setup and cleanup must include `{{attemptId}}`).
- `setup`/`cleanup`: arrays of `{ "path": "/actual/test/endpoint", "method": "POST", "body": {}, "status": 200 }`. Methods: GET/POST/DELETE/PUT. Only configure application-owned, known endpoints.
- `checks`: keys `task-id/check-id`, values `{ "path": "/actual/read-only/state/{{attemptId}}", "field": "saved", "equals": true }`. GET only; nested fields use dots. Template values can use `{{data.name}}`. Do not invent verifier semantics.

`connection validate` checks the saved connection; optional input is `{config:CONNECTION}`. It does not provision state. `connection complete` takes `{id,digest,projectDigest,data,role,startPath,outcomes,resolution}`: current task/project digests, synthetic task data, configured role, a relative start path, outcome rules keyed by check ID, and explicit prerequisite resolution. This creates an unapproved task and binds the connection. `connection exercise` takes `{ "id": "task-id" }` and exercises real configured setup, baseline reads and cleanup. `ready:true` here does not establish task completion.

## Execute and hand off

```sh
scout run --project /app/.scout/project.json --task checkout.ownership
scout status --project /app/.scout/project.json --id JOB_ID
scout cancel --project /app/.scout/project.json --id JOB_ID
scout status --project /app/.scout/project.json --id JOB_ID --wait
scout results --project /app/.scout/project.json --run RUN_ID
scout findings --project /app/.scout/project.json --key 'RUN_ID/attempts/ATTEMPT_ID'
scout workbench --project /app/.scout/project.json --key 'RUN_ID/attempts/ATTEMPT_ID' --event 7
```

`run --suite ID` runs a saved suite. `--wait` waits for terminal work and sets the result exit code. Without it, success only means the job was accepted. Interrupting a waiting CLI leaves the job running; explicitly cancel by ID. `status` lists active work, persisted browser jobs, repository job, run summaries and live progress. Read `runId` from the finished job. `results` returns complete results, input snapshots, absolute report/screenshots/video paths and workbench URLs; it never implies that missing results passed. `findings` separates functional evidence, rule-based UX observations and append-only review notes.

`findings note` input: `{ "attemptId": "...", "eventId": 7, "kind": "functional", "disposition": "confirmed", "note": "What the evidence establishes" }`. Kinds functional/ux; dispositions open/confirmed/dismissed/resolved. Notes do not change verdicts.

`workbench --task ID`, `--run ID`, or `--key KEY [--event N]` returns the exact context. Use the event form for finding evidence; `--open` launches the OS browser. UI refresh reads CLI changes. Re-read current task/project/repository revisions before making subsequent edits; stale writes must trigger renewed review. `recover` preserves interrupted evidence and never claims cleanup. Inspect quarantined resources before release.

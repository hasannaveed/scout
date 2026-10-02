# Execution, exploration, and local automation

Project files accept an optional `execution` object. Existing projects receive the defaults below.

```json
{
  "browser": { "width": 1100, "height": 760, "locale": "en-US", "timezoneId": "UTC", "colorScheme": "light", "masks": [] },
  "concurrency": 1,
  "retries": 0,
  "setupTimeoutMs": 60000,
  "verificationTimeoutMs": 30000,
  "cleanupTimeoutMs": 15000,
  "accounts": []
}
```

Settings exposes these fields, optional `maxTokens`, and `pricing` with `inputPerMillion`, `cachedInputPerMillion`, `outputPerMillion`, and a three-letter `currency`. Rates are supplied by the user and saved in attempt snapshots. A token cap is enforced between decisions, so one response may overshoot; unavailable usage stops a capped attempt. The Codex app-server integration uses structured `outputSchema` responses and `thread/tokenUsage/updated` notifications, described in the [official protocol documentation](https://learn.chatgpt.com/docs/app-server).

A browser mask is `{ "x": 0, "y": 0, "width": 180, "height": 40 }` in viewport pixels. Masks apply to every screenshot before persistence or model observation, and to finalized recordings using FFmpeg. They do not detect secrets or alter DOM state. Raw video temporarily lives under the denied `.private-video/` directory, is excluded from exports, and is removed after conversion or dead-owner recovery. Clips are made from the finalized recording and inherit its masks. Allow adequate cleanup time for video encoding.

## Workers, accounts, and retries

Project CLI/review runs load adapters in disposable worker processes. Setup, agent execution, verification, and cleanup have watchdogs; cancellation first allows cleanup, then terminates the process group after the configured grace period. Forced termination produces an incomplete result with a cleanup warning, never a pass. Imported adapters cannot block the coordinator's event loop.

Set `adapter.parallelSafe: true` only after checking fixture isolation. Account references are simple nonsecret identifiers, assigned one per worker from `execution.accounts` and passed to `prepare(context).accountRef`. The adapter resolves their credentials. A worker holds its lease across retries. The same artifact root coordinates dashboard, CLI, and schedule leases. Without accounts, a parallel-safe adapter must create independent state per attempt; the fixture does so with a new server/store on each prepare.

Ordinary account leases release only after clean cleanup. Failed cleanup or interrupted execution quarantines them. Automation shows leases and offers release only after explicit cleanup acknowledgment; a still-running owner cannot have an active lease stolen. Recovery never automatically reuses uncertain resources. Inspect remote resources and detached processes yourself when a worker was killed.

Retries apply only to `agent_stuck` and `inconclusive`, up to three extra attempts. Every attempt remains on disk and includes `retryOf`. A later pass does not erase the original failure or make the suite all-passed. Functional application failures are not automatically retried.

The exported `runTask` function and legacy fixture-only helper accept trusted in-process callbacks for infrastructure tests. They are not the project CLI worker boundary. The scripted fixture harness is calibrated for the default 1100×760 layout; independent Codex runs use the selected profile.

## Exploration scopes

Scopes are stored in `scopes.json` beside the project file. The UI can create, edit, review, and approve them. Each case names an approved task and its exact digest; optional `data` supplies reviewed overrides of existing public fields. Task setup, effects, and verification cannot be changed by the planner. Scope approval covers every case/data variation and the session budgets. Changing the scope invalidates approval; changing a referenced task blocks the scope until repinned and reviewed.

The bundled `product-creation` scope includes eight cases: persistence, blank name, negative price, cancellation, draft refresh, duplicate submission, zero price, and maximum price. Each uses an isolated fixture. The duplicate case uses a native double-click with ordinary hit-testing; validation/cancel/reload checks require evidence that the workflow was exercised.

```sh
npm run cli -- scope show --project fixture/project.json --scope product-creation
npm run cli -- explore --project fixture/project.json --scope product-creation --harness
# Omit --harness to use Codex for both case selection and independent execution.
npm run cli -- explore --project fixture/project.json --scope product-creation
```

Codex selects a remaining case, or stops, using public goals/data and prior agent screenshots/actions. It receives no source, setup, private checks, verification events, network logs, or verdicts. Case execution gets a fresh Codex thread/browser and adapter state. Prior observations only inform the separate planner. The scope's exact reviewed variants are authorized by the trusted coordinator, never by model-generated approval.

The session limits case count, elapsed time, and optional total reported tokens (planner plus case agents). Cleanup can extend beyond the session deadline. A failed reset/cleanup stops further cases and quarantines the resource. `exploration.json`, `scope-snapshot.json`, `catalog-snapshot.json`, per-case evidence, and a standalone report retain expected contracts and actual outcomes. Session reports list omitted cases and never assign a website-wide pass. Task-completion pass rates exclude exploration cases. Convert any useful case into a draft regression from its attempt page.

## Local triggers

Automation can enable an interval trigger or source-change trigger for an approved task/suite. Enabling Codex execution explicitly authorizes repeated model calls. No trigger is enabled by default. Pause a trigger to stop future starts; cancel an active run separately. Triggers pin task IDs/digests and block on approval or selection changes. Changed source alone does not approve new task contracts.

The review process checks triggers every five seconds, serializes scheduled runs, persists a run claim before execution, and skips catch-up after downtime. A repository trigger debounces changes for five seconds and respects its minimum interval. Source hashing covers supported JS/TS/HTML/CSS/Vue/Svelte/SQL files under the project directory: up to 3,000 files, eight directory levels, 5 MB per file, excluding hidden/dependency/build/artifact folders and symlinks. This is a bounded local watcher, not a GitHub webhook or background service.

For a system timer or CI job, process a due local trigger explicitly:

```sh
npm run cli -- schedule tick --project fixture/project.json
```

## Evidence storage

Settings → Manage evidence storage previews finalized top-level runs older than the selected age. Passing-only is the default and excludes exploratory sessions, which have no blanket pass. A second screen lists exact directories and requires typing `DELETE`. A changed or expired preview is rejected. Active/unfinished runs, metadata, and leases are excluded. Deletion removes full runs and their attempts/media; append-only deletion metadata remains under `.review/deletions.jsonl`. Export evidence before deletion. No automatic background purge runs.

## CI commands and reports

`node src/main.ts ci run --project fixture/project.json --task products.success --harness --output artifacts/ci` runs the existing approved fixture task without a model. Omit `--harness` and select an approved application task/suite to run Codex. No CI command approves or generates browser task contracts automatically.

The output directory contains `report.json`, `junit.xml`, `summary.md`, and an `evidence/` directory with ordinary Scout reports, screenshots and retained recordings. Exit code 0 means the selected gate passed; 1 means the gate failed, including setup failure; 2 means command arguments were invalid. Empty selection, unattempted/cancelled/interrupted tasks, and uncertain cleanup always fail.

`--policy strict` is the default and fails if any attempt failed. `--policy last-attempt` permits a successful retry for an otherwise completed task; original failures remain in JUnit and evidence, and retried tasks are listed explicitly. It never excuses uncertain cleanup or incomplete runs. Export an existing suite with `ci report --directory <run-directory> --output <report-directory>`; that export references the original evidence rather than copying it.

The inactive templates under `docs/ci/` can be copied to `.github/workflows/` after connecting a remote. The offline template runs infrastructure checks; the live template is manual-only and expects a prepared Linux runner with local Codex authentication. Neither template is installed or run remotely by this build. Action usage follows the official [setup-node](https://github.com/actions/setup-node), [checkout](https://github.com/actions/checkout), and [upload-artifact](https://github.com/actions/upload-artifact) documentation.

## Code-test CLI

Use `native generate --project <project.json> --plan <coverage-plan.json> --ids <recommendation-ids>`, then `native show --project <project.json> --id <draft-id>`. Review the saved source and requirements before `native approve ... --digest <displayed-digest>`. `native run ...` executes only a current approved draft, emits structured results and returns nonzero unless all tests passed. Each run also writes Node's JUnit report under `artifacts/.review/native-runs/<run-id>/`; timeout/cancellation can leave that reporter file incomplete, so `result.json` remains authoritative. Generated imports and approvals refer to the local repository; regenerate and review if moving the project to another checkout.

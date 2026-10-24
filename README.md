# Scout — local task testing workspace

Tests whether a website goal can be completed through its interface. The full design is in [SPEC.md](SPEC.md).

Implemented: bounded exploratory sessions, local recurring/source triggers, isolated parallel workers and account leases, browser profiles, token/cost accounting, evidence masking/clips, automated UX signals, model-assisted discovery, and a local review dashboard, task and suite authoring, digest-bound catalog approval, source-evidence discovery and proposal review, live run controls, attempt history and comparisons, screenshots and recordings with an event timeline, evidence bundles, append-only functional and UX review notes, regression drafts, CLI onboarding, interrupted-run recovery, and redesigned standalone reports. The underlying runner uses restricted screenshot-based browser controls, isolated Codex execution, independent verification, and error classification. The reference product fixture has no database, account system, or frontend framework. Each fixture attempt gets its own in-memory server; data survives browser refresh and is discarded when that server stops.

Live Codex attempts and deterministic scripted harness checks are both available, and are labeled separately in JSON and HTML. The scripted callback is trusted test code, not a sandbox for arbitrary agent code. The live agent runs in a separate isolated process and receives serialized screenshots and user task data only.

See [execution, exploration, and automation](docs/execution.md) for the new controls and their operating limits.

## Use Scout from an agent

Scout can complete its primary browser-testing workflow without opening the dashboard. Install the repository-local [Codex or Claude Code plugin](docs/plugins.md), or invoke the JSON CLI directly:

```sh
node src/scout.ts project show --project fixture/project.json
node src/scout.ts catalog show --project fixture/project.json --task products.success
node src/scout.ts run --project fixture/project.json --task products.success --harness --wait
node src/scout.ts results --project fixture/project.json
node src/scout.ts workbench --project fixture/project.json
node src/scout.ts workbench stop --project fixture/project.json
```

The harness example makes no model calls. For live execution, omit `--harness` after checking provider readiness and reviewing the exact task and connection. The skill plans with repository context; the isolated Codex tester receives only its public goal/data and browser observations. Claude Code can orchestrate Scout but does not provide a Claude tester.

The CLI starts or locates Scout's existing local coordinator. The optional workbench uses that same project's tasks, plans, jobs, findings and evidence. See [agent CLI and lifecycle](docs/agent-cli.md), [portable skill](integrations/scout/skills/scout/SKILL.md), and [verification and limitations](docs/agent-workflow-validation.md).

## Setup

Use Node.js 24 or later. TypeScript runs through Node's built-in type stripping; `typecheck` checks types separately.

```sh
npm ci
npx playwright install chromium
```

If browser system libraries are missing, follow Playwright's platform installation guidance. Browsers and the video encoder use Playwright's normal persistent cache (`~/.cache/ms-playwright` on this Linux setup). If an older terminal still sets a temporary browser location, run `unset PLAYWRIGHT_BROWSERS_PATH` before installation or testing. Project npm dependencies stay in the local `node_modules` directory. The `ffmpeg-static` dependency installs the encoder used for masks and clips. Live Codex requests send the public goal/data and screenshots to the configured model; optional model discovery sends the selected source excerpts. Artifact storage and coordination remain local.

## Open the review workspace

```sh
npm run dev
```

Open **http://127.0.0.1:4310**. This is the testing tool's review application; the product fixture is a separate website.

- **Projects:** create, open and switch local workspaces without restarting the UI.
- **Connect application:** configure test URLs, roles/session files, isolated setup/reset and read-only outcome checks; complete browser task contracts before approval.
- **Code tests:** generate Node tests from recommendations, review their exact code, approve and execute with bounded runtime and saved results.
- **Overview:** real saved results, catalog readiness, recent activity, and evidence findings. Harness checks and exploration cases are excluded from task-completion pass rates.
- **Task catalog:** create/edit tasks, inspect private checks and setup, approve the displayed revision, and organize suites. Edits invalidate approval; stale edits are rejected.
- **Runs & history:** choose a reviewed task or suite, adjust budgets/recording retention, execute, inspect progress, cancel, and compare two preserved attempts.
- **Evidence:** inspect phase-filtered actions, linked screenshots, recordings and approximate synchronized event markers. Render a short clip or download a complete `tar.gz` evidence bundle or recording.
- **Findings:** inspect functional findings and append separate UX observations. Add review dispositions without changing execution evidence, or draft a regression task linked to an attempt/event.
- **Discovery:** analyze local repositories across frontend, backend, schemas and permissions; review evidence-linked recommendations, clarify requirements, preserve plan history, and preview incremental catalog proposals.
- **Exploration:** review bounded scopes, let Codex select cases, inspect each case and omitted coverage, or run the fixture harness without model calls.
- **Automation:** opt into recurring/source-triggered runs, pause them, and inspect quarantined resource leases.
- **Settings:** configure profiles, masks, concurrency/retries, hook deadlines, token limits and cost rates, manage evidence retention, run preflight, and recover interrupted attempts.

In **New run**, choose **Fixture harness** for an offline infrastructure check without a model call. **Independent agent** uses the configured Codex account and may incur model usage charges. The fixture's `validation` suite includes reviewed blank-name and negative-price cases; these pass only when submission was exercised, visible validation appeared, and no invalid product persisted.

For another project:

```sh
npm run cli -- init --directory ./my-project
npm run cli -- review --project ./my-project/project.json --port 4311
npm run cli -- discover --project ./my-project/project.json --directory /path/to/repository
npm run cli -- recover --project ./my-project/project.json
```

`init` requires a new directory and never overwrites an existing project. Its adapter template returns unknown verification until you implement the real app's isolated setup, checks, and cleanup. Do that before approving tasks. Source discovery never executes repository files.

For codebase analysis, open **Discovery** to scan any local repository folder and build a Codex coverage plan across frontend, backend, schemas, permissions, and existing tests. Review citations and questions, then generate a separate workspace with unapproved browser tasks and recommendations for other test types. See [repository analysis](docs/repository-analysis.md) for the workflow, supported source formats, and explicit coverage limits.

See [the review guide](docs/review.md), [adapter guide](docs/adapters.md), and [delivery status](docs/delivery-status.md) for exact behavior and remaining specification work.

## Open the fixture

```sh
npm run fixture
```

Open `http://127.0.0.1:4173`. Create a product and refresh to confirm it persists. Stop the process to discard its products.

Select a fault outside the browser:

```sh
FIXTURE_SCENARIO=false-success npm run fixture
```

| Scenario | Behavior |
| --- | --- |
| `success` | Product saves and remains after refresh |
| `hidden-control` | The create control is absent |
| `obstructed-control` | A status overlay intercepts pointer access to the create control |
| `false-success` | The UI reports success and displays a product that disappears after refresh |
| `save-error` | Saving returns HTTP 500 and shows an error |

Use `PORT` to change the listening port. The fixture binds only to loopback. Scenario configuration and private state inspection are not exposed through debug endpoints or browser labels. The normal app API exists for the fixture's frontend; it is not a task-agent tool.

The overlay scenario still permits keyboard navigation. An agent that finds a normal keyboard path may complete the task; the runner must judge the evidence rather than blindly copying expected fault labels.

## Run a scripted infrastructure check

```sh
npm run check:fixture -- --scenario success --retain-video all --max-actions 12 --timeout-ms 30000
```

The budgets above are example harness settings, not calibrated agent defaults. Choose `all` or `failures` explicitly for video retention. The command starts and stops its own fixture server and opens a fresh browser context. It does not need the manually started fixture.

The command prints the path to `artifacts/<attempt-id>/report.html`. Open that file in a browser. Artifacts include:

- `input.json`: approved task snapshot, resolved data, adapter fingerprint, limits, and execution kind; this private snapshot is not sent to a task agent.
- `brief.json`: the exact public goal, task data, and starting URL.
- `attempt.json`: latest lifecycle phase and finalization status.
- `events.jsonl`: timestamped actions, browser response/error metadata, screenshots, and verification events.
- `result.json`: verdict, reason, checks, findings, and artifact references.
- `screenshots/`: before/after action observations and verification evidence.
- `video/`: finalized browser viewport recording, subject to the chosen retention setting.
- `report.html`: readable evidence timeline, images, playback, and approximate video seeks.

Run `--scenario unavailable` to exercise the setup-failure path with a server that is actually stopped. Other scenarios use the same names as the table above. The scripted driver knows the fixture's layout and is only used to test the runner. Hidden and obstructed controls cause this driver to get stuck; that alone is not reported as proof of an app defect.

Exit codes: `0` means the scripted task passed with clean cleanup; `1` means a failed/cancelled attempt or cleanup failure; `2` means invalid invocation or failure outside finalized execution. A deliberately faulty scenario is expected to return `1`.

Press Ctrl+C to cancel. A cancellation never passes, and available recordings are finalized during cleanup. Forced process termination can still prevent finalization; explicit dead-owner recovery is available through `recover` and the review UI. It does not claim cleanup occurred or repair a partial recording.

## Run an independent Codex agent

The initial adapter supports Linux with `bubblewrap` (`bwrap`), Codex CLI **0.153.4, 0.154.0, 0.156.1, 0.160.0, or 0.164.0**, and existing file-backed Codex authentication. Run `codex login` in your normal environment if needed. This adapter reads authentication without changing your user configuration or persisting task conversations into your Codex history. If authentication needs refreshing and the read-only credential mount prevents it, refresh the login outside the runner.

```sh
npm run cli -- doctor --project fixture/project.json
npm run cli -- catalog validate --project fixture/project.json
npm run cli -- run --project fixture/project.json --suite success
```

Run one task using `--task products.success` instead of `--suite success`. The `calibration` suite runs all six fixture scenarios and is expected to contain failures. Each task starts a fresh agent, browser session, and fixture server. A task failure does not erase evidence or prevent later tasks from running; cancellation or failed cleanup stops the suite.

The CLI prints `artifacts/<run-id>/report.html`, which links to each attempt's screenshots, video, findings, and verification. `summary.json` records all attempted and unattempted tasks; `catalog-snapshot.json` preserves the reviewed inputs. Exit codes are `0` for every selected task passing with clean cleanup, `1` for a run that did not fully pass, and `2` for invalid configuration or invocation. `npm run cli -- report --directory artifacts/<run-id>` locates an existing suite report.

Project paths resolve relative to the project file. [fixture/project.json](fixture/project.json) separates agent settings from app-specific configuration. See [the adapter guide](docs/adapters.md) to connect another app without editing runner code.

Task edits invalidate their approval. Review the task, then explicitly approve the displayed content digest:

```sh
npm run cli -- catalog show --project fixture/project.json --task products.success
npm run cli -- catalog approve --project fixture/project.json --task products.success --digest <reviewed-digest>
```

Catalog review does not execute adapters or call a model. All selected approvals are checked before a suite starts. The hand-authored reference fixture tasks ship approved; source candidates can be turned into unapproved draft tasks in the review UI. Discovery never approves its own proposals.

The earlier single-fixture command remains available as `npm run task -- --config fixture/codex.example.json`. Its configuration format is:

```json
{
  "agent": {
    "provider": "codex",
    "model": "gpt-6-astra",
    "reasoningEffort": "low",
    "executable": "codex"
  },
  "scenario": "success",
  "maxActions": 20,
  "timeoutMs": 180000,
  "retainVideo": "all",
  "artifacts": "artifacts"
}
```

These are example trial settings, not calibrated defaults. Omit `model` to use Codex's bundled default; the resolved model and effort appear in the report. Configured models must exist in the installed bundled catalog. Project execution settings support reported token accounting, optional user-supplied price estimates, and token stopping between model decisions. A single response can exceed the remaining token budget. `executable` accepts a native Linux Codex binary or its standard npm launcher, not an arbitrary command line. Other provider names fail with an explicit unsupported-provider error rather than silently switching to Codex.

Each attempt starts a new app-server process and ephemeral thread. Its filesystem namespace excludes the repository, artifact directories, prior runs, user configuration, custom skills, and plugins. The Codex process uses only its authentication, runtime files, and an empty temporary working directory. The driver receives no Playwright handles, app adapter, verification contracts, scenario label, shell, or API client.

Codex's automatic skills are disabled. A temporary copy of its bundled model catalog preserves model IDs and capacities while removing tool-mode, patch, search, and delegation hints that can override feature flags. This leaves the model with **zero advertised tools**: it returns one JSON action per screenshot; only the coordinator can execute that action. The offline integration test inspects both top-level and context-embedded tools to verify this. Any unexpected tool-operation event or server request stops the attempt. The original installed catalog and Codex settings are untouched.

If isolated startup fails, see [Linux setup troubleshooting](docs/linux-setup.md). The `doctor` command checks real namespace/catalog startup with dummy credentials and reports version incompatibility separately.

The adapter currently rejects other Codex versions until its tool-boundary tests have been validated for them. No unrestricted fallback is used when namespace setup, authentication, or version validation fails. This is a deliberately narrow first adapter, not a general-purpose executable-plugin mechanism.

To add another provider later, implement the small `Agent` interface in `src/agent.ts` and register its validated configuration and creation path. Browser execution, verification, and reporting do not depend on Codex's protocol. No unused provider packages are installed now.

## Validate changes

```sh
npm run typecheck
npm test
```

Tests start loopback servers and Chromium. They check fixture isolation and persistence, misleading saves, failed saves, brief sanitization, forbidden browser actions, result classification, recording retention, cancellation, catalog approvals, missing verification/error findings, authenticated sessions, and suite cleanup. When Codex and bubblewrap are installed, an offline mock-model test also checks actual Codex request contents and the filesystem namespace; otherwise that check is explicitly skipped. Tests make no paid model calls. Test artifacts are written to uniquely named temporary directories for inspection.

## Current boundaries

- The generic runner accepts trusted local app adapters. The fixture is the only supplied adapter; a second synthetic membership app validates the interface in tests. The developer's actual app has not been connected.
- App-specific behavior is in `fixture/`; reusable browser, evidence, verdict, and reporting code is in `src/`.
- The browser gateway accepts screenshots, viewport clicks/double-clicks, typing into focused visible controls, a small keyboard allowlist, scrolling, and browser history/reload. It accepts no selectors, scripts, arbitrary URLs, or direct requests.
- Internal browser checks inspect visibility and focus without exposing DOM/source information to the driver. Screenshot-only observation is the current implementation; semantic observations are not implemented.
- Extra pages, downloads, and service workers are blocked. HTTP and WebSocket traffic is limited to the starting origin and explicitly configured additional origins. Adapters may prepare Playwright storage state for authentication; it is not copied into the public brief or input snapshot.
- Verification is private. The fixture uses a reload plus in-process state inspection. Adapters must verify without creating or repairing the outcome. Missing checks become unknown; omitted browser errors and HTTP failures require review and cannot silently pass.
- Project CLI/review attempts load trusted adapter code in bounded workers. Hook deadlines terminate ordinary process groups and quarantine uncertain cleanup. Detached processes and remote resources still require adapter-owned cleanup and inspection. Trusted in-process test helpers remain available.
- Video seeks use elapsed time relative to page creation and are approximate. Actual bounded clips are rendered from finalized recordings; timeline alignment is not frame-accurate.
- Typed text is omitted from action metadata and URL query strings are omitted from request logs. Task data and private setup descriptions are saved in snapshots. Console text, screenshot pixels, and video are not generally redacted. Use synthetic data and account references rather than secrets in the catalog.
- This build is local and Codex-only, using the fixture selected by the owner. Exploration is limited to reviewed cases and exact variants; it makes no exhaustive coverage claim. See [execution and exploration](docs/execution.md) and [delivery status](docs/delivery-status.md).

Next: select and integrate 2–3 controlled tasks from the real app, including appropriate test accounts, side effects, and trustworthy outcome checks.

Implementation references: [Node.js TypeScript execution](https://nodejs.org/api/typescript.html), [Playwright video recording](https://playwright.dev/docs/videos), [Codex app-server](https://developers.openai.com/codex/app-server), and [Codex configuration](https://developers.openai.com/codex/config-reference).

## Ecommerce pilot

The SQLite-backed Fieldwork demo covers customer login, cart and checkout, persisted orders, inventory management and role restrictions. Open `demo/commerce/project.json` in the project library, or run `node demo/commerce/server.ts` for the standalone store. See [pilot instructions](demo/commerce/README.md) for accounts, isolated data, guided HTTP setup and the live Codex acceptance command.

CI usage and inactive GitHub Actions templates are documented in [execution](docs/execution.md). Run `npm run cli -- ci run --project fixture/project.json --task products.success --harness --output artifacts/ci` for a local report with JUnit and linked browser evidence.

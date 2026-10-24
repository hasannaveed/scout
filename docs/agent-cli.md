# Scout from a coding agent

Scout's primary workflow is repository-informed browser testing: inspect the app, resolve missing expectations, review browser goals and their application connection, approve exact revisions, then execute through the isolated engine. The browser workbench is optional. It displays the same saved project, catalog, repository plan, jobs, runs, notes and evidence as the CLI.

## Local installation

From the Scout checkout, use Node 24+, `npm ci`, and `npx playwright install chromium`. Run `node /absolute/path/to/Scout/src/scout.ts ...` from any application repository, or `npm run --silent scout -- ...` from Scout. The package also declares a `scout` bin for an explicit local npm installation/link. Nothing in setup or plugin loading installs global configuration, authenticates a provider, runs repository scripts, or approves tasks automatically.

```sh
node src/scout.ts init --directory /tmp/my-app-scout
node src/scout.ts project show --project /tmp/my-app-scout/project.json
node src/scout.ts doctor --project fixture/project.json --agent
node src/scout.ts repository scan --project /tmp/my-app-scout/project.json --directory /path/to/app
node src/scout.ts repository analyze --project /tmp/my-app-scout/project.json --max-files 24 --wait
node src/scout.ts repository show --project /tmp/my-app-scout/project.json
```

Use explicit `--project` for multi-project work. Otherwise Scout searches ancestors for `.scout/project.json` or `project.json`; it does not guess that the bundled fixture is your application. Initialization never overwrites a directory. Existing custom adapters and project formats remain supported.

The complete command procedures, JSON request schemas, approval sequence and result semantics are maintained with the portable skill in [CLI reference](../integrations/scout/skills/scout/references/cli.md). `node src/scout.ts --help` reports the installed interface. The older `node src/main.ts` commands remain compatible; add `--json` to use the shared agent interface. Optional native Node tests and CI retain their existing commands.

```sh
node src/scout.ts catalog show --project fixture/project.json --task products.success
# After the developer reviews this exact contract:
node src/scout.ts catalog approve --project fixture/project.json --task products.success --digest REVIEWED_DIGEST
node src/scout.ts run --project fixture/project.json --task products.success --wait
node src/scout.ts results --project fixture/project.json
node src/scout.ts workbench --project fixture/project.json --run RUN_ID
```

`--harness` on a fixture run avoids a model call and is labeled as an infrastructure check. It does not measure independent browser-agent behavior. For a non-fixture application, finish its trusted adapter or managed HTTP connection first; analysis cannot invent authentication, reset or verifier semantics.

Every agent command emits exactly one JSON envelope on stdout. Success is `{version:1,ok:true,data:...}`; command errors are `{version:1,ok:false,error:{code,message}}`. Exit codes: 0 operation succeeded/job accepted; 1 terminal work did not pass or readiness failed; 2 invalid request/configuration; 3 stale state. A failed run can have `ok:true` because the command successfully retrieved a failing result; inspect both the exit code and result. `--output /path/file.json` saves the data object while stdout keeps its envelope. Log/progress output never mixes with JSON.

## Coordinator and workbench

The agent CLI starts or locates Scout's existing loopback coordinator, without opening a browser. This reuses its mutation queue, repository jobs, worker processes, account leases, cancellation, deadlines, evidence and optional local triggers. It is not a second engine or scheduler. The local service can serve the workbench, but no browser window is required for any primary operation.

The service descriptor, owner claim, log and browser-job journal live under `<artifacts>/.review/`. Browser jobs persist ID, selection, status and final run ID. `run` returns after acceptance; `--wait` waits for completion. Closing/interruption of the calling CLI does not cancel its job. Use `cancel --id ID` and then `status --id ID --wait`; cancellation waits for cleanup and available evidence. A coordinator restart marks outstanding jobs interrupted and preserves results. `recover` handles dead-owner evidence using existing conservative recovery rules. Never infer cleanup from a dead process.

`workbench --task ID`, `--run ID`, or `--key KEY [--event N]` returns a context-specific URL. The event form opens the relevant finding or screenshot evidence. Add `--open` to launch the system browser. The existing visual design, project library, notes, history, clips and exports remain available. Refresh reads CLI edits. Before writing from conversation, reread current revisions and submit the reviewed task/project/plan/suite digest. Refreshing a digest does not authorize overwriting another edit or approve changed content.

`workbench stop` gracefully stops the coordinator, cancelling active work and finalizing evidence. A foreground `node src/main.ts review ...` also registers its URL and can be reused. Enabled local triggers run while either form of coordinator is alive; none are enabled by default. Two separate coordinators may not own the same artifact root. A normal UI project switch moves the registration to the new project and rotates its mutation token. Old clients are rejected.

## Provider and host boundaries

Scout's browser tester still requires the existing Linux/bubblewrap Codex engine, file-backed authentication and a validated Codex version (currently 0.153.4, 0.154.0, 0.156.1, 0.160.0 or 0.164.0). `doctor --agent` checks compatibility and isolated startup without paid calls. A newer coding-agent host can orchestrate Scout but does not automatically become a supported isolated tester version. No fallback to the coding agent's shell, browser tools, source context, custom skills or plugins is allowed.

Claude Code packages the same planning/orchestration skill; it does not supply a Claude-powered tester. Live analysis sends selected source to the configured Codex account, and live browser testing sends the public brief and screenshots. Coordination and saved state remain local. Installing a plugin alone does not supply the CLI, browser binaries, authentication or app-specific setup.

See [local plugin packaging and testing](plugins.md) for host-specific installation and verification, and [implementation/validation report](agent-workflow-validation.md) for tested coverage and gaps.

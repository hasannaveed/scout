# Agent workflow validation

## Implemented

The JSON CLI operates the existing local coordinator and project files. It covers discovery/readiness, saved repository analysis and clarification, recommendation review and browser drafts, task/suite authoring, application connection mappings, exact-revision approval, background execution/status/cancellation, complete results/findings/evidence paths, review notes, recovery and exact workbench URLs. The skill and two host packages use that CLI; no MCP server is required.

The coordinator remains the single mutation owner. Shared task review logic replaces duplicated CLI/UI behavior on the agent path. The previous foreground CLI is retained, and `--json` selects the agent interface. Project/catalog v1 formats, approvals, source metadata, run history, evidence and isolated workers are retained. Changing a task invalidates approval; connection changes block execution until the contract is reviewed again. Stale task, suite, connection, plan-review and clarification writes are rejected.

## Verification results

`npm test` passed all 88 tests with zero skips, including real Chromium, worker cleanup, evidence encoding and installed Codex 0.164.0 against an offline model endpoint. The final stale-plan guards also passed 16 focused CLI/repository/incremental regressions. `npm run typecheck` and `git diff --check` passed. Graphify was refreshed with AST-only `graphify update .`; no semantic/model extraction ran.

## Deterministic acceptance

`tests/agent-cli.test.ts` exercises repository scan and multi-pass analysis using the existing structured model mock pattern, questions, saved answers and reanalysis, browser draft proposals, task review, approval, fixture worker execution, durable job history, complete persisted results and actual workbench screenshot/event/run views. It also exercises JSON success/failure output through subprocesses, on-demand coordinator startup, stale approvals, failed runs and cancellation retaining video and screenshots.

The ecommerce acceptance uses the existing SQLite pilot adapter with a reviewed customer/admin access-boundary goal. CLI planning, task creation/approval, job control, persistence and evidence handoff run against real browser/verifier behavior. A trusted test-only suite callback uses the shared runner with a scripted completion response after the forbidden admin page is loaded; its verdict depends on the independent pilot verifier. This is explicitly labeled `scripted-harness`, not independent model discovery. The ordinary fixture checks exercise production worker dispatch. Separate ecommerce regressions exercise login, checkout, persisted orders, admin creation, incorrect final-state rejection and namespace cleanup.

A second CLI ecommerce check configures the existing guided HTTP adapter with real pilot namespace/reset endpoints, completes task mappings, exercises setup/baseline verification/cleanup, rejects old project digests and blocks approval/execution after connection changes. It explicitly does not report a baseline read as browser-task completion.

Coordinator tests verify reuse, exclusive ownership, old-project request rejection, registration movement after UI project switching and graceful release. Existing browser tests preserve design/functionality on desktop and mobile. Existing Codex isolation tests use the installed runtime and an offline model endpoint to check zero advertised tools, no automatic skills/plugins, and no source/prior-run access. No production test-only bypass flag or provider implementation is added.

## Packaging

Both host manifests use one contained portable skill. Codex local marketplace discovery/install was exercised with a temporary `CODEX_HOME`; Claude's plugin and marketplace passed strict local validation. The skill frontmatter/reference validator passes. No global host configuration or home-directory install was performed.

## Practical limits

At the initial plugin delivery, no new paid model acceptance was performed. Live planning quality, live independent browser success and conversational skill behavior are not established by deterministic tests. Historical pilot acceptance remains described separately in delivery-status.md. Codex 0.164.0 was initially the packaging-test host only. During subsequent AIM setup, all eight installed-runtime isolation checks and the complete 88-test suite passed again before 0.164.0 was added to the supported tester list. The existing Linux isolation prerequisites remain mandatory; no tool or namespace restriction was relaxed.

Other applications still need actual requirements, authentication, reset and verifier integration. Unknown expectations stay unknown; task completion claims cannot establish passes. Native generation remains optional Node-only support. No hosted service, account system, billing, remote Git integration or additional tester provider is included. Public plugin directory submission remains blocked on owner decisions such as licensing; local loading works.

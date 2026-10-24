# Implementation against SPEC.md

The local-first build uses Codex, the bundled product fixture, and the owner-approved SQLite ecommerce pilot. The previously deferred local execution, exploration, discovery, and evidence features are implemented.

| Area | Implemented |
| --- | --- |
| Project setup | Non-overwriting initializer, project library/switching, guided HTTP connections, role/session configuration, setup/reset and verifier validation |
| Catalog | Create/edit, strict validation, digest-bound approval, stale-edit rejection, suites, revision log |
| Discovery | Local repository onboarding; multi-language source inventory; multi-pass Codex analysis across UI/backend/schemas/authorization/tests; evidence-linked coverage plans, clarification/reanalysis, persisted review, cancellation, exports and separate draft-workspace generation; legacy UI-label scan retained |
| Execution | Codex and separately labeled fixture harness, worker processes, parallel-safe adapter opt-in, account leases, controlled retries, cancellation, live evidence |
| Budgets | Action/time limits, reported token usage, token stopping between decisions, optional user-supplied cost rates, setup/verification/cleanup deadlines |
| Profiles | Chromium viewport, locale, timezone, color scheme, fixed viewport masks |
| Exploration | Digest-approved finite scopes with pinned task contracts and exact data variants, adaptive Codex case selection from public observations, fresh case resets, session budgets, explicit omitted cases |
| Fixture calibration | Persistence, blank-name/negative-price validation, cancellation, draft reload, duplicate submission, zero and maximum price, plus original hidden/obstructed/misleading/error/unavailable scenarios |
| Automation | Opt-in local intervals and debounced source triggers, pinned task approvals, no replay of missed runs, no overlapping scheduler jobs |
| Evidence | Phase-filtered screenshots/actions/video, approximate event synchronization, downloads, actual rendered clips, masked screenshots/finalized video, self-contained archives |
| Retention | Passing-video policy; preview-based age/outcome removal of finalized run directories with explicit deletion confirmation and audit |
| Findings | Independent functional checks, rule-based UX observations with evidence/confidence, append-only reviewer notes, regression drafts |
| History | All saved attempts, retries retaining original failures, comparison of contracts/profiles, separate exploration coverage |
| Recovery | Atomic snapshots, dead-owner recovery, worker process-group termination, quarantined uncertain resources, explicit inspected lease release |
| UI | Responsive local workspace, exploration/session views, automation, execution/privacy settings, refreshed product fixture, standalone reports |

## Verification and practical limits

Automated tests run actual Chromium, fixture servers, worker processes, FFmpeg masking/clipping, and UI interactions. The Codex boundary test uses an offline mock model through the installed runtime. Tests make no paid model calls. The fixture's complete eight-case scripted exploration also produces a reviewable demonstration session. Harness results establish infrastructure behavior, not independent model success or universal human usability.

Exploration chooses among finite reviewed cases and exact data variations. It does not invent expectations for unspecified business rules, approve its own contracts, or provide exhaustive coverage. Cases reset independently; cross-case stateful sequences must be authored as a single approved task with adapter-owned checks.

Token caps stop before the next browser action after a model response; one model response can exceed the remaining budget. Missing usage fails closed when a token cap is set. Cost estimates use explicitly configured rates, not assumed current prices.

Adapters remain trusted code inside bounded child processes. Process-group termination handles ordinary child processes; remote resources or deliberately detached processes may outlive a worker. Interrupted cleanup quarantines its lease and requires inspection. Browser behavior is limited to one Chromium tab and the restricted gateway.

Visual masks cover configured screen rectangles, not automatically detected secrets. Screenshots are masked before persistence and model observation. Raw recordings temporarily exist in a private directory until finalization; they are denied by the review server and exports and removed during dead-owner recovery. Use synthetic test data.

Repository analysis reads bounded source windows and reports omitted files and unresolved requirements. It recommends browser, API, integration, unit, and manual cases; only browser cases become Scout task drafts. Browser contracts can be completed through guided HTTP setup and outcome mappings; complex protocols still need custom adapters. API/unit/integration recommendations can generate reviewed executable Node tests when the repository uses node:test. It does not guarantee exhaustive understanding of an arbitrary codebase. See [repository analysis](repository-analysis.md).

Source triggers operate while the local review process is running (or via explicit CLI ticks). Discovery and source hashing are bounded; no installation commands or repository scripts run during scans. Video timeline seeks remain approximate.

## Intentionally outside this build

Additional model providers and hosted/team services are excluded by the owner's **Codex-only, local** decision. The ecommerce pilot follows the owner-approved demo rules. Connecting another application still requires its actual business rules, setup/reset mechanism and test-account configuration. Scout is the provisional name. License, final public name, and contribution policy remain project-owner decisions before public release; they do not block local use.

## Repository-to-execution milestones (2026-10-02)

Guided HTTP connections, completed browser contracts, reviewed executable Node tests, incremental source plans/catalog proposals, and an in-app project library are implemented. Connections remain explicit about app-specific setup/reset and read-only outcome requirements. Native generation currently supports an existing Node test runner; other frameworks are reported as unsupported. Incremental dependency detection is conservative and does not claim full semantic coverage.

The new Fieldwork pilot uses SQLite, authenticated customer/admin sessions, products, cart, transactional idempotent checkout, persisted orders, owner-scoped access and independent database verification. All four independent Codex browser goals passed in run `2d9f2492-0c61-4c06-afb3-7217eb674601` on 2026-10-02 with Codex 0.160.0. The installed-runtime offline isolation tests passed before enabling this version. Automated browser/API/store checks also cover incorrect final-state rejection, quantity limits, rollback, persistence across reopen, and namespace cleanup. This is one acceptance run, not a statistically measured reliability guarantee.

CI packaging now provides strict/default and explicit last-attempt policies, JSON/JUnit/Markdown reports, nonzero failure exits, and bundled run evidence. GitHub Actions examples are inactive templates under `docs/ci`; no remote was connected or workflow executed. Code-test runs also write Node JUnit reports and a failing completion report for timeouts or missing results.

Final milestone regression: 78 automated tests passed with no skips, including the installed Codex isolation check. A separate live repository-analysis pass against Fieldwork produced an evidence-linked plan, then Codex generated `cart-boundaries.test.mjs`. After code review and digest approval, its real assertions passed in native run `9c01129f-2931-461c-b450-9b4c48949b64`; they exercise malformed quantities/IDs, cumulative stock, empty stock, unchanged inventory and separate customer carts. Source plans, generated code, approval and results are saved in ignored local artifacts. This supplements deterministic generation tests and does not establish exhaustive coverage.

## Skill/plugin-driven local workflow (2026-10-24)

A JSON CLI now exposes the shared persisted workflow without opening a dashboard: repository plans/questions/answers, browser drafts, connections and verification mapping, explicit revision approval, background job status/cancel, results/findings/evidence, and context-specific workbench links. The optional workbench reuses the existing coordinator and files. One portable skill ships with separate Codex and Claude manifests and local marketplaces; Claude orchestration still requires the Codex testing engine. See [agent CLI](agent-cli.md), [local plugin testing](plugins.md) and [validation details](agent-workflow-validation.md). No additional tester provider, framework support or hosted infrastructure was added.

Current validation: 88 automated tests passed without skips, plus the final focused stale-plan regressions and typecheck. Plugin validation used Codex 0.164.0 and Claude Code 2.1.310 without paid model calls. No new live model acceptance was performed.

Codex 0.164.0 compatibility is now enabled after rerunning all eight offline provider/isolation checks and the full 88-test suite with no skips. This is a version-compatibility addition only; the fresh-session, filesystem, tool, plugin and verifier boundaries are unchanged.

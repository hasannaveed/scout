# Interface Task Testing — Product and Technical Specification

Status: the local-first build now includes task completion, bounded exploratory sessions, reviewed source/model proposals, configurable worker execution, account leases, profiles, token/cost accounting, local triggers, visual masking and clips, automated UX observations, and the responsive review workspace. The owner selected the fixture as the initial application and Codex as the sole provider, with local hosting only. See README.md and docs/delivery-status.md for current behavior and practical limits.

The staged sections below preserve the original plan. Features labeled “later” in that plan are now implemented where listed in delivery-status.md; those historical stage boundaries do not override the owner's subsequent instruction to continue. Exploration uses finite reviewed cases/variants and fresh resets; it never reports a website-wide pass.

The skill/plugin-driven local workflow is implemented as described in [agent CLI](docs/agent-cli.md). A portable planning/orchestration skill uses a JSON CLI over the existing local coordinator, shared persisted projects and isolated engine; the browser workbench is optional. Host packaging does not change the browser tester provider or its isolation.

## 1. Purpose

Build an open-source tool that tests whether a user can complete a goal through a website's interface. Use repository knowledge to identify intended capabilities, then test those capabilities using an independent agent that receives no implementation knowledge.

The primary output for a defined task or test case is a functional pass/fail result with evidence and an explicit failure reason. Exploratory sessions summarize the cases attempted and findings produced, without assigning a blanket website pass. Failure to complete a task is evidence about that attempt; it does not automatically establish that a human could not complete it.

The initial customer is the developer's own app. App-specific setup and checks must live outside the reusable runner so other developers can later connect their repositories and running websites.

### Product principles

- Discoverability is part of the test. Do not supply navigation recipes.
- Enforce browser constraints in tools and process boundaries, not only prompts.
- Define expected outcomes before executing tasks.
- Preserve failed attempts even when a retry succeeds.
- Keep observation, agent interpretation, and verification findings distinguishable.
- Keep UX feedback separate from functional results.
- Distinguish completing a user goal from deliberately exploring edge cases. Both use the same interface restrictions and independent verification boundaries.
- Start with useful, reviewable coverage rather than claiming exhaustive discovery.
- Follow YAGNI: implement only the agreed current stage and actual pilot-app needs. Do not scaffold later-stage services, plugin systems, or provider abstractions without a concrete requirement.

### Non-goals

This tool does not replace unit, integration, security, load, or dedicated accessibility testing. It does not prove universal human usability, automatically repair the app, or test unrestricted actions on arbitrary production accounts. Initial releases do not train a custom model or provide a hosted multi-tenant service.

## 2. Users and primary workflows

### Developer onboarding

1. Register a repository and an already running test website.
2. Configure allowed origins, test accounts, app setup, and artifact handling.
3. Run a preflight check for website availability, authentication, fixtures, and browser support.
4. Discover candidate capabilities, or author tasks manually.
5. Review and approve the initial task catalog.
6. Execute selected tasks and inspect their evidence.

### Catalog maintenance

Discovery proposes additions and changes against an existing catalog. A reviewer accepts, edits, rejects, or defers each proposal. Rediscovery never silently replaces approved goals or verification contracts. Source changes can mark tasks as needing review without automatically disabling them.

### Local and CI execution

A developer selects tasks, a role, and a browser profile. The coordinator prepares isolated attempts, executes them, verifies results, collects artifacts, and performs cleanup. CI consumes the same runner and machine-readable results. Later releases support scheduling and repository-triggered runs.

### Testing modes — later implementation

The full product supports two agent objectives. A mode changes what the agent is trying to establish, not which tools or implementation details it can access.

| Aspect | Task completion | Exploratory testing |
| --- | --- | --- |
| Question | Can a user accomplish this goal through the interface? | What incorrect or unexpected behavior occurs within this feature and scope? |
| Agent behavior | Discover a workable UI path and complete the supplied task | Select input and workflow variations, investigate anomalies, and test edge cases |
| Input | Reviewed goal, task data, account context, and limits | Reviewed testing scope, permitted data variations, account context, and limits |
| Stopping point | Completion claim, stuck, cancellation, or budget exhaustion | Scope covered, no further useful cases, cancellation, or budget exhaustion |
| Output | Independently verified task result and evidence | Individual case results, findings, coverage limitations, and session evidence |

Task-completion agents may recover or find alternative normal UI paths within their budget. They are not asked to exhaustively test variations. "Whatever is possible" always means normal permitted interface interaction; it never authorizes source access, direct API calls, injected JavaScript, or forced actions on hidden controls.

Exploratory agents deliberately exercise unusual but in-scope interactions. For product creation, examples include blank fields, long names, price boundaries, duplicate submission, correcting invalid input, cancelling midway, back navigation, and refreshing during a workflow. Whether a value or operation is valid depends on the app's requirements; these examples are case candidates, not universal rules.

Distinguish predefined cases from autonomous exploration without introducing a third mode:

- A reviewed negative or edge-case task can run as a normal task with an independently checkable outcome, such as "Attempt to save a product without a name and confirm it is rejected."
- An exploratory session lets the tester choose and adapt cases within a reviewed scope, such as "Explore product creation, focusing on validation, cancellation, and duplicate submission."

A request to "break the website" must be bounded by an approved feature/workflow, accounts, allowed side effects, permitted input variations, environment, and budgets. It does not expand the tool into unrestricted security or load testing. Agents cannot enlarge this scope or approve additional side effects themselves.

UX observations remain a separate stream in both modes. A functional pass can coexist with confusing navigation, and a tester finding a defect does not itself establish poor usability.

### Failure investigation

A developer opens the result, sees the goal and outcome first, follows the action timeline, inspects relevant screenshots and errors, and exports a reproduction bundle. They may rerun the same task as a new attempt or add a review disposition to the existing result.

## 3. Product surfaces

The full product consists of a CLI, a local browser-based review application, and reusable execution components. The target website is a separate application.

### CLI

Proposed commands, subject to implementation design:

```text
<tool> init
<tool> doctor
<tool> discover
<tool> catalog validate
<tool> run --task <id>
<tool> run --suite <id>
<tool> report <run-id>
<tool> review
```

Commands should provide useful errors and structured output. Running approved tasks must not require the review UI. The CLI and UI must use the same catalog validation and execution services.

### Review application

| Surface | Main contents and actions |
| --- | --- |
| Project setup | Repository, website, adapter, account roles, preflight results |
| Catalog | Tasks, review status, roles, source evidence, verification coverage |
| Task detail | Public brief, private setup and checks, revision history, approval |
| Run setup | Mode, task or exploratory scope selection, profiles, budgets, side effects, preflight |
| Run progress | Attempt states, elapsed time, latest evidence, cancel |
| Result detail | Verdict, reason, verification, timeline, screenshots, recording, errors |
| History | Attempts by task, app revision, environment, configuration |
| Findings | Functional issues and separately categorized UX observations |

Exploratory result views additionally show cases attempted, their inputs and expected/actual behavior, confirmed defects, findings needing review, stop reasons, and untested areas. Mode and scope must be visible so a task-completion attempt is not compared directly with a broader exploratory session as though they measured the same thing. Exact CLI flags and review-screen layouts are deferred until implementation.

Result pages lead with the requested outcome and the evidence supporting the verdict. Screenshots must be navigable alongside their associated actions. The full review application includes a video player with action markers synchronized with screenshots, errors, and verification results. It supports downloadable recordings, clips around failures, and comparisons between runs. Source evidence belongs in catalog review, never in the execution agent's view.

## 4. System architecture and trust boundaries

```mermaid
flowchart LR
    Repo[Repository] --> Discovery[Discovery worker]
    Discovery --> Review[Catalog review]
    Review --> Catalog[Approved catalog]
    Catalog --> Coordinator[Run coordinator]
    Adapter[App adapter and account setup] --> Coordinator
    Coordinator --> Agent[Fresh task agent]
    Agent --> Gateway[Restricted browser gateway]
    Gateway --> Website[Test website]
    Gateway --> Evidence[Evidence recorder]
    Coordinator --> Verifier[Independent verifier]
    Verifier --> Website
    Verifier --> State[Optional app state checks]
    Verifier --> Results[Result evaluator]
    Evidence --> Results
    Results --> Report[CLI and review application]
```

### Discovery worker

Reads repository content and produces proposed capabilities with source references, confidence, relevant roles, and suggested completion contracts. It has no authority to approve its own catalog changes.

### Coordinator

Owns run state, configuration, account leasing, fixtures, budgets, cancellation, verification, and cleanup. It constructs a sanitized agent brief from an explicit allowlist of fields. It never forwards the complete task definition to the agent.

### Task agent

Receives only a goal, user-relevant data, starting URL, necessary account context, and execution limits. Each attempt starts with a fresh conversation and isolated browser session. It has no repository mount, shell, general network client, adapter access, verification tools, previous transcripts, or previous findings.

An exploratory session likewise starts with a fresh tester and browser context. Its public brief includes the approved testing objective and scope. It may use its own observations from earlier cases in that session to choose the next case; this is recorded session context, not memory from previous runs. Private verifier diagnostics and source knowledge are never fed back into the tester. Mode selection must not weaken the isolation boundary.

### Browser gateway

Provides constrained observation and interaction. The model cannot access the underlying unrestricted browser driver. Browser automation internals may inspect geometry and actionability, but must not expose hidden state or arbitrary execution to the agent.

### Verifier

Receives private completion contracts and the attempt's outputs. It can use approved state checks and independent browser observations. Its findings go to the evaluator, not back into the task agent's conversation. Prefer deterministic checks for verdicts; model-based interpretations must be identified as such.

### App adapter

Provides app-specific accounts, fixtures, setup, checks, and cleanup. Repository-provided adapter code is executable code and must be explicitly configured as trusted; discovery must never automatically execute repository scripts.

## 5. Capability discovery

Look for user-facing evidence in routes, pages, components, forms, menus, authorization logic, documentation, and existing tests. Backend operations can corroborate capabilities but are insufficient evidence that a feature should be available through the UI.

Each candidate includes:

- Stable proposed capability identifier and plain-language description.
- Relevant roles and feature flags, with unknowns clearly marked.
- Source references tied to a repository revision or content fingerprint.
- Evidence of UI exposure, or an explicit statement that it was not found.
- Suggested tasks, setup requirements, side effects, and outcome checks.
- Confidence and unresolved assumptions for human review.

Discovery should distinguish CRUD actions, multi-step workflows, and negative outcomes such as permission denial. It should suggest important role and state variations without generating every possible combination.

Later discovery may propose negative cases and exploratory scopes with requirement evidence. These remain reviewable proposals. Findings from exploration can also propose catalog additions, but neither a discovery worker nor a tester can approve its own regression tasks.

Catalog states: `draft`, `approved`, `needs_review`, `disabled`, and `archived`. Only approved revisions execute by default. Changes to executable task content invalidate its approval. Historical runs retain their original catalog snapshot.

Coverage means coverage of the reviewed catalog. Reports must not describe discovered capabilities as a complete inventory of the app.

## 6. Task contract

A task is a user goal plus the conditions needed to judge its outcome. It is not a click script.

### Public agent brief

- Goal in user language.
- Starting URL, normally a consistent app landing page.
- User data needed to complete the goal.
- Necessary account or role context.
- User-relevant constraints, such as a requested visibility setting.

### Private execution contract

- Task ID, version, approved status, and capability references.
- Account role, fixture references, required feature flags, and prerequisites.
- Verification checks, their deadlines, and required/optional status.
- Task-related error attribution rules.
- Allowed side effects, environment restrictions, and cleanup hooks.
- Agent/browser profile and resource budgets.

Example, expressed as a conceptual contract rather than a finalized file format:

```yaml
id: products.create
version: 1
status: approved
agent_brief:
  goal: Create a product using the supplied details.
  start: app_home
  data:
    name: "Task Test Product {{attempt_id}}"
    price: "19.00"
    currency: USD
execution:
  account_role: catalog_manager
  fixture: empty_test_catalog
  effects: [create_product]
  verification:
    - check: product_matches_supplied_fields
      required: true
    - check: product_visible_after_reload
      required: true
  cleanup: remove_attempt_products
```

The coordinator resolves templates once, saves the resolved snapshot, and gives the agent only public fields. Names and IDs used for verification must uniquely correlate records with the attempt.

A task whose purpose is login starts unauthenticated. Other tasks can start with an authenticated session so login is not repeatedly tested as an incidental prerequisite. That choice must appear in the report.

### Exploratory scope and case contracts — later implementation

An exploratory session requires a reviewed scope describing the feature/workflow, testing objective, accounts, initial state, permitted mutations and data ranges, exclusions, and action/time/case or model-usage budgets. The coordinator gives the tester only the public parts needed to perform the testing. App-specific expectations, state checks, reset operations, and error attribution remain private. This is a conceptual contract; the current catalog schema does not yet accept exploratory fields.

For each selected case, record its identifier, intent, inputs, initial state, and expected behavior or open question before execution. Link the actual observations and subsequent verification to that case. Tests chosen within the approved scope need no separate approval for each input variation, but their hypotheses are not automatically accepted as requirements.

Expected behavior must be grounded in reviewed requirements, contracts, or clearly identified user-facing promises. Code knowledge can inform reviewed contracts without reaching the tester, but existing implementation behavior alone does not prove intended behavior. When a rule is unknown, such as whether a free product or duplicate name is allowed, keep the observation as needing review rather than inventing a rule and declaring a defect. Later clarification is recorded separately from the original expectation.

## 7. Browser interaction policy

Allowed actions include observing rendered content, clicking visible controls, typing, keyboard navigation, scrolling, selecting options, using browser back/forward, refreshing, and approved file upload or download interactions.

The default observation mode combines screenshots with a filtered semantic representation of rendered controls. Record the observation mode as part of the run profile. Screenshot-only execution may be a later profile; an accessibility-assisted run is not identical to a visual-only run.

The gateway must:

- Require targets to be rendered, enabled, and reachable through normal interaction.
- Check obstruction and viewport position before clicking.
- Use normal scrolling to bring off-screen controls into view and record that scrolling.
- Exclude hidden DOM content, application stores, source code, and network payloads from agent observations.
- Reject arbitrary JavaScript, direct API calls, forced actions, DOM mutation, and hidden-element selectors.
- Allow only configured origins, including explicitly needed authentication domains.
- Prevent reading local files except explicitly supplied upload fixtures.
- Keep raw console logs and network diagnostics in the evidence channel, away from the task agent.

Navigation starts at the supplied URL and follows interface links or browser history. The agent cannot guess internal routes from conventions. A task may explicitly supply a URL when knowing that URL is part of the user scenario; record this as a different starting condition.

Website text and repository comments are untrusted input. Instructions within them cannot grant new tools, change the task, or weaken browser policy.

## 8. Attempt lifecycle and isolation

Lifecycle:

```text
queued → preflight → setup → executing → verifying → cleanup → finalized
```

Every phase can produce a recorded error. Cleanup is attempted after execution or verification failure and after cancellation when feasible. A runner crash must be recoverable as an interrupted attempt, never inferred as a pass.

Fresh model context and browser storage do not isolate server state. Each attempt needs a unique tenant, leased account, isolated fixture namespace, or another adapter-defined isolation mechanism. An adapter declares whether parallel runs are safe. Default execution is serial.

Account leases and fixture namespaces are not released for reuse until cleanup is confirmed. Failed cleanup quarantines them and records recovery instructions.

Agent limits include elapsed time, actions, model usage, repeated no-progress behavior, and tool failures. These must be recorded and configurable. Final default numbers should be chosen through calibration, not embedded in the product contract.

The agent may recover from errors through the UI within its budget. A new agent attempt is a separate result. No recovery or rerun may remove earlier task-related application errors.

In an exploratory session, finish capturing and independently verifying a case before a reset can erase its evidence. Independent cases must begin from a known baseline; use adapter-owned reset/setup and fresh browser state where needed. Deliberate sequences, such as invalid submission followed by correction, can share state but must be identified as one sequence. Tester memory may remain within the session, while data and browser-state dependencies are explicit. Failed cleanup/reset stops dependent cases and marks them unattempted. Exact reset hooks are deferred to implementation.

Cancellation records partial evidence and its phase. It does not count as evidence of an application defect.

## 9. Completion verification

Each required check returns `satisfied`, `unsatisfied`, or `unknown`, with evidence and a diagnostic explanation. `unknown` means the check could not determine the outcome; it is not a successful check.

Verification may include:

1. UI persistence: the result remains visible after reload or navigating away and back.
2. State correctness: an adapter checks that the intended entity and field values exist.
3. Workflow effects: an invitation, permission change, or other expected effect occurred in a controlled test integration.
4. Negative outcome: an unauthorized operation was prevented or invalid data was not saved.

State checks must not create or repair the target outcome. Browser verification runs after the agent stops and records its own actions separately. Its account, session, and navigation method must be identified in the evidence.

For eventual consistency, each check has a bounded polling window. Record observations and timeout. Arbitrary fixed sleeps should not define correctness.

A verifier may use a known route or implementation-aware lookup to inspect the result, but this cannot establish that the task agent discovered or accessed the relevant UI. If discoverability or continued user access is part of the contract, require agent-side evidence for that part.

If the agent claims success and a required check disproves it, the attempt fails. If the agent claims failure but all completion requirements are demonstrably satisfied, the outcome may pass with the agent's conflicting claim retained.

For a negative test, success means the app handled the attempted operation correctly. Evidence must show that the tester reached and exercised the relevant UI condition, and that the expected protection or validation worked. Merely failing to find the form, never submitting the invalid input, or leaving the state unchanged is insufficient. Where required, check both the visible feedback and absence of an unwanted persisted change; a rejection message alone cannot establish correctness.

Exploratory cases use the same independent-verification rules. The tester's bug claim is a finding candidate, not a verified defect. If no suitable independent check exists, retain the case evidence with an unknown outcome or a finding needing review. Optional reproduction runs are separate attempts, and inability to reproduce does not erase the original observation.

## 10. Results and failure classification

Store the following separately:

- Lifecycle status: completed, cancelled, or interrupted.
- Agent completion claim and stop reason.
- Per-check verification results.
- Application error findings and attribution confidence.
- Functional verdict: `pass` or `fail` for completed attempts.
- Primary failure category and additional contributing findings.
- Cleanup and runner health.
- Human review annotations.

Cancelled and interrupted attempts have no functional verdict. They still block a suite from being reported as fully passed. Completed attempts with setup failure receive a fail verdict and an environment/setup reason; no task execution is implied.

| Verdict/category | Definition |
| --- | --- |
| Pass | Every required completion check is satisfied and no task-related application error is confirmed |
| Fail / application | Direct evidence of broken application behavior, a violated completion contract attributable to the app, or a confirmed task-related application error |
| Fail / agent_stuck | The agent cannot complete the goal and available evidence does not establish an application defect |
| Fail / environment_setup | Preconditions, browser infrastructure, credentials, fixtures, or verification infrastructure prevent a valid result |
| Fail / inconclusive | Evidence or attribution is insufficient or contradictory and review is required |

The inconclusive category prevents uncertain cases from being forced into an application defect or setup diagnosis. It can be presented as “Needs review” alongside the failed attempt.

A hidden or missing button is not automatically a proven app defect just because the agent did not find it. Stronger evidence includes a visible obstructing overlay, a reproducible nonresponsive control, or independent confirmation that an approved capability is unavailable under valid prerequisites.

Confirmed application failure takes priority over agent exhaustion. Infrastructure problems that invalidate an observation must be considered before treating it as app evidence. Retain all contributing findings and the evaluator's explanation.

### Error attribution

Collect uncaught exceptions, console errors, failed requests, and error responses. Relate them to the active task using timestamps, action intervals, origin, approved adapter rules, and verification evidence. Temporal proximity alone is insufficient.

Expected validation failures and intentionally denied requests are not automatically application errors. A confirmed unexpected task-related error fails the attempt even if the requested entity was created. Unresolved potentially relevant errors require review; unrelated errors remain visible without automatically failing the task.

In deliberate negative cases, associate expected rejection rules with the specific case, action, and intended protection. An expected HTTP 4xx response or validation message can support a passing case if independent checks confirm the required outcome. Do not suppress all errors based on a status code or mark all tester-triggered failures expected: crashes, unintended saves, duplicate effects, and other contract violations remain application failures. Expected errors stay in the evidence with their attribution explanation. Mode alone never changes an unexpected failure into a pass.

Cleanup failure does not rewrite an established functional result. It creates a separate operational failure and blocks a clean CI result by default.

Suite summaries distinguish functional failures, setup failures, stuck/inconclusive attempts, and incomplete attempts. Skipped or disabled tasks are excluded from executed-task rates and reported separately. A recovered retry does not turn the original suite into an unqualified pass.

### Exploratory session results — later implementation

Apply the existing functional result categories to each defined and verifiable case. Separately report session lifecycle, scope, case counts, confirmed defects, findings needing review, evidence gaps, stop reason, and areas not attempted. A case where the app correctly rejects an invalid action passes; a tester being unable to reach that action is stuck or inconclusive according to the evidence.

Completing an exploration budget does not imply that the website passed. Use statements such as "12 cases attempted; two confirmed defects; one finding needs review" or "No issues found in the explored cases." Do not claim exhaustive coverage, assign unknown cases a pass, or merge exploration counts into ordinary task-completion success rates. Any future CI gate must explicitly define which case results or finding categories it evaluates.

## 11. Evidence and reproducibility

Every event includes a run ID, attempt ID, sequence number, UTC timestamp, monotonic elapsed time, phase, and source. Browser actions also record intent, action type, a user-readable target description, URL, result, and relevant before/after observations.

Default artifacts:

- Resolved task and execution profile snapshots, excluding secrets.
- Starting, before-action, after-action, error, and final screenshots.
- Browser viewport recordings covering task execution and browser-based verification, with timestamp mappings to the action timeline.
- Agent-visible observations and concise stated action intent; do not require hidden model reasoning.
- Browser action trace, navigation history, console errors, and request failure metadata.
- Verification checks with supporting evidence.
- App revision when known, catalog revision, runner version, browser version, model identifier, viewport, locale, and timezone.
- Setup/cleanup results and stop reasons.

Network payloads and full response bodies are off by default. Tokens, cookies, passwords, authorization headers, and sensitive query parameters must be redacted before persistence. Screenshots and recordings can contain personal data; use test accounts and support app-specific masking, restricted artifact access, retention, and deletion. Structured-log redaction does not imply that pixels in screenshots or video have been masked. Configurable visual masking is a later-stage feature; Stage 1 must describe this limitation accurately.

### Screenshots and browser recordings

Stage 1 captures the browser viewport, not the entire desktop. Recording begins before the agent's first interaction and covers browser verification through its final observation. Record separate browser pages or verifier contexts as separate video segments when necessary, with their own time origins and page identifiers. A phase with no browser activity, such as a database check, remains represented in the event timeline.

Link every available screenshot and recording offset to its corresponding action or event. Label agent and verifier activity separately. The static Stage 1 report provides ordinary video playback and timestamp links so a developer can inspect where an attempt stalled. The action log remains authoritative for interaction targets, typed-input descriptions, and timing; video alone may not show them clearly.

Capture screenshots at the start, before and after browser actions, on errors, and at the final state. Evidence capture must not repair page state, dismiss overlays, or perform extra task actions. Record capture failures explicitly and finalize available videos when closing browser contexts, including after cancellation where possible. A crash may leave a partial or unavailable recording; never describe it as complete.

Retain recordings for failed, cancelled, and interrupted attempts by default. Retention of passing-attempt recordings is configurable; choose the initial setting before implementation. Report when an artifact was deliberately discarded rather than treating it as a capture failure. Stage 1 needs only local retention behavior, not a background retention service.

The full product adds synchronized action markers, failure clips, recording downloads, cross-run comparisons, configurable artifact retention, and sensitive-content masking. Stage 1 does not require custom video editing, desktop capture, or a dedicated media service.

Artifact collection failure is explicit. Missing evidence required to substantiate a verdict prevents an unqualified pass. Optional screenshot loss can remain an operational warning if independent required evidence is intact.

Reproduction bundles include the goal, starting state description, supplied nonsecret data, observed action sequence, expected/actual outcome, and linked artifacts. They support replaying conditions, not promises of identical model behavior.

Exploratory evidence additionally identifies the session, approved scope revision, case/sequence, input variation, expectation and its basis, state dependencies, resets, and observations leading to each finding. Each case and finding links to its relevant screenshots, action interval, and recording offsets. Preserve both expected validation errors and unexpected failures. Private verification and source references remain outside the tester's view.

After review, a useful exploratory finding may become a draft regression task with explicit starting conditions, nonsecret data, allowed effects, and independent completion checks. Link it to the original finding and evidence, require catalog approval, and keep the original outcome unchanged. Reproduction click sequences are developer evidence; they must not silently become navigation instructions for an independent task agent.

## 12. App adapter and configuration boundaries

Logical configuration areas:

| Area | Contents |
| --- | --- |
| Project | Repository location, base URL, allowed origins, revision metadata |
| Catalog | Approved tasks and suites |
| Adapter | Setup, account provisioning, checks, cleanup, discovery hints |
| Profiles | Browser, viewport, locale, model, budgets |
| Local secrets | Credential references resolved outside committed files |
| Artifacts | Local output path, redaction, retention |

Proposed adapter operations:

```text
preflight(project)
prepare(task, attempt) -> fixtureHandle
acquireAccount(role, attempt) -> accountHandle
createBrowserSession(accountHandle) -> sessionHandle
verify(check, attemptContext) -> checkResult
cleanup(fixtureHandle, attemptContext) -> cleanupResult
releaseAccount(accountHandle)
```

Handles are opaque to the task agent. Hooks have timeouts, structured errors, and documented idempotency rules. Verification hooks are read-only with respect to the target outcome; setup and cleanup have explicit mutation scope. Partial setup must still provide enough bookkeeping for cleanup.

Support remote repositories and websites later through explicit preparation workflows. Do not execute unknown install or startup commands as a side effect of discovery.

## 13. Persistence and component design

Suggested core entities: Project, CapabilityCandidate, Task, TaskRevision, Suite, Run, Attempt, AccountLease, Event, Artifact, VerificationResult, ErrorFinding, ReviewAnnotation, and UXFinding.

Use versioned structured files for portable catalog/configuration and exportable results. An embedded database can index local run history for the review application; large artifacts remain on disk. A run retains immutable input snapshots. Review annotations are append-only records rather than edits to execution evidence.

Suggested implementation direction is a TypeScript core, a browser automation driver behind the restricted gateway, and a small local web UI. This is a proposal, not a dependency commitment. Select exact libraries and model integration after a short feasibility check against the actual app and available runtime.

Approved implementation stack for Stage 1: TypeScript on Node.js, Playwright with Chromium, and a plain HTML/CSS/JavaScript fixture UI. The initial gateway uses screenshots and viewport coordinates; filtered semantic observations remain unimplemented. Agent selection is configurable, with Codex as the first implemented backend. The Linux Codex adapter uses a fresh filesystem namespace and ephemeral thread; model requests advertise no tools and return validated JSON browser decisions. Model identity, reasoning effort, executable, and run limits are configurable. Scripted runs explicitly identify themselves as harness validation, separately from independent-agent outcomes. Additional providers are deferred until needed.

Keep model-provider integration separate from browser execution. Require structured tool calls, cancellation, usage accounting, and fresh contexts. Do not require broad provider support in the initial stage.

The local server binds to loopback by default. A hosted service would require a separate design for tenant isolation, authentication, artifact access, and remote worker security.

## 14. UX feedback, later stage

Produce UX findings after functional evaluation, using the attempt's evidence. Findings may cover unclear labels, repeated backtracking, excessive steps, layout obstruction, weak feedback, and keyboard navigation problems observed during execution.

Each finding includes a specific observation, screenshot/action references, suggested improvement, severity, and confidence. Distinguish observed friction from speculation. UX findings cannot alter functional verdicts. Avoid a single usability score until its meaning has been validated.

## 15. Reliability and validation of the testing tool

Validate the runner using a controlled fixture website containing known scenarios:

- A successful creation flow with persistent data.
- Hidden, clipped, disabled, and obscured controls.
- A misleading success toast with no persisted change.
- A server error during the task, including a case where data still saves.
- Expected form validation and unrelated console noise.
- Delayed persistence and verifier outage.
- Expired authentication, broken setup, and failed cleanup.
- Attempts to request hidden DOM access, API calls, or policy bypass.
- Interruption, cancellation, and missing evidence.
- Screenshot/action associations, recording offsets, agent/verifier phase labels, video finalization, and configured retention behavior.

Measure verdict correctness, application-failure precision, stuck frequency, unknown verification, repeated-run variability, artifact completeness, runtime, and model cost. Evaluate a sample manually to distinguish runner limitations from real app failures.

Boundary tests must demonstrate that the agent cannot access private task fields, source content, earlier attempts, or unrestricted tools. Browser policy tests must be executable checks, not only prompt reviews.

Before adding exploratory mode, extend calibration with correct rejection of invalid input, validation messages followed by an incorrect save, duplicate submissions, cancellation and correction flows, unknown business rules, deliberate stateful sequences, reset failures, and budgets ending before planned cases run. Check that expected errors can pass, confirmed defects fail, unknown expectations require review, omitted cases are visible, and tester-generated hypotheses do not bypass scope approval. These are future acceptance criteria, not a claim about current fixture coverage.

## 16. Staged delivery

### Stage 0 — Finalize contracts and select pilot tasks

Deliver this specification's agreed result model, agent boundary, catalog shape, and adapter contract. Select 5–10 real tasks for the developer's app and identify account/fixture needs. Resolve stack and runtime choices through a bounded feasibility check.

Exit: tasks have explicit starting conditions and independently checkable outcomes; the limited implementation scope is approved.

### Stage 1 — Limited practical runner for one app

Implementation order agreed with the developer: first build a small controlled fixture app inside this repository, then implement the Stage 1 runner against it, then integrate 2–3 selected tasks from the developer's existing app. The existing app's full functionality is outside this initial integration scope.

The fixture has one product-creation workflow and selectable known scenarios: successful persistence, a hidden create control, an obstructed create control, a misleading success message without persistence, an application error during saving, and an unavailable website. Website unavailability is exercised with the fixture server stopped rather than a page pretending to be offline. The fixture exists to validate the runner; it is not a second product or a generalized demo platform.

Scenario selection and expected outcomes belong to the test harness. Do not reveal scenario labels, expected verdicts, fault switches, or implementation details in the task agent's brief or browser-facing UI. Each scenario uses the same goal and ordinary starting page. Known fixture truth is used to evaluate the tester separately from the evidence available to the task agent; a hidden-control scenario must not teach the runner to equate failure to find a control with proof of an application defect.

Deliver a CLI, manually reviewed task files, one app adapter, one model integration, one desktop browser profile, serial execution, fresh agent/browser contexts, restricted browser actions, setup/cleanup, independent checks, error capture, screenshots, browser viewport recordings, and a static readable report with structured artifacts, video playback, and action-linked timestamps.

Include all result categories and evidence boundaries from the outset. Implement a minimal generic contract validator, not a generalized adapter ecosystem. Capability discovery is manual at this stage; it is an intentional omission from the full product workflow.

Implemented catalog approvals are SHA-256 content digests with review timestamps. All selected tasks must have current approval before any adapter executes. Every attempt retains its task snapshot and a separate public brief. Suites execute serially, retain each attempt, and stop after cancellation or cleanup failure. A missing completion check becomes unknown, and unclassified browser errors or failed HTTP responses prevent an unqualified pass. The concrete project and adapter formats are documented in `docs/adapters.md`.

Current implementation: project attempts run hooks in bounded worker processes with phase deadlines, process-group termination, and quarantined uncertain cleanup. Explicit dead-owner recovery preserves interrupted evidence. Trusted in-process helpers remain available for infrastructure tests. Prepared sessions and explicit additional origins are supported. On 2026-10-02 the SQLite ecommerce pilot validated login, prepared customer/admin sessions, checkout, inventory and role restrictions with independent Codex browser runs. Other applications still require their own connection contracts.

Keep app-specific configuration and hooks separate from runner code. Do not build automatic discovery, an interactive dashboard, a database-backed history service, scheduling, CI integrations, parallel workers, multiple providers, UX analysis, or advanced video tooling in Stage 1. Resolve unclear implementation choices with the developer rather than treating proposals in this specification as approved selections.

The mode expansion does not change the current Stage 1 implementation scope. Defer autonomous exploration, mode-selection UI/CLI, and session-level case reporting until separately scheduled.

Exit: selected pilot tasks run end to end; known seeded failures are detected with correct reasons; success requires persistence evidence; isolation and browser restrictions are verified; interrupted runs cannot pass; reports link actions to screenshots and playable recording timestamps and distinguish verifier activity. Set measurable calibration thresholds in Stage 0 after choosing representative tasks.

### Stage 2 — Repository discovery and catalog review

Deliver candidate extraction with source evidence, incremental proposals, approval/versioning, and catalog review screens. The discovery worker remains separate from execution.

Exit: rediscovery preserves approved edits, backend-only operations are visibly uncertain, and source knowledge cannot leak into agent briefs.

### Stage 3 — Developer-ready open-source product

Deliver polished local review/history UI, adapter documentation, reference adapters, reproducible installation, CI integration, exports, task filtering, robust recovery, and artifact retention controls.

Exit: a developer can connect a second structurally different app without editing runner internals. Choose the license and contribution policy before public release.

### Stage 4 — Broader coverage and repeatability

Deliver isolated parallel execution, additional roles and browser profiles, controlled retries, recurring runs, regression comparisons, and additional model integrations as demand warrants.

Exit: concurrency does not contaminate fixtures, historical comparisons identify changed run conditions, and retry summaries preserve original failures.

### Testing-mode expansion — future increment, scheduling deferred

Implement the expansion in two steps after agreeing representative app cases:

1. Add a small reviewed set of negative and edge-case tasks using the existing task runner. Establish intended behavior, trustworthy verification, expected-error attribution, and clean state between attempts. No autonomous case generator is needed for this step.
2. Add bounded exploratory sessions that choose cases within approved scopes, track case/sequence state, verify outcomes, produce session summaries, and propose reviewed regression tasks. Reuse the browser gateway, evidence recorder, model integration, and adapter boundaries.

Exit: both modes preserve source independence and ordinary UI restrictions; expected rejection passes while defects remain failures; case contamination is prevented; exploration reports only measured coverage; and discoveries can become approved regression tasks without changing historical evidence. Exact delivery-stage placement, schemas, budgets, and interaction protocols remain implementation decisions. Do not scaffold these features as part of the current documentation update.

### Stage 5 — UX observations and optional shared service

Deliver evidence-backed UX findings as a separate report stream. Consider hosted coordination and team review only after local execution is reliable and useful. Hosting is optional, not necessary to complete the core product.

## 17. Decisions and remaining questions

Proposed defaults: local-first; CLI plus review UI; reviewed catalogs; preauthenticated sessions except for login tasks; serial execution first; deterministic verification where practical; separate UX findings; adapter-owned setup; no automatic retry masking.

Remaining real-app pilot decisions:

1. The pilot app's stack, repository, running environment, and authentication method.
2. The first 2–3 pilot goals, account roles, and supported starting states.
3. Available fixture isolation and trustworthy state checks.
4. Permitted real-app data handling for model calls. Codex is the implemented configurable runtime.
5. Per-task budgets and calibration acceptance thresholds.
6. The pilot's recording retention setting. The fixture example explicitly retains all recordings; failure-only retention is also implemented.

Resolve before public release: project name, license, supported runtime platforms, version compatibility policy, and support/contribution expectations.

Resolve before implementing the testing-mode expansion: representative features and edge cases, reviewed business rules, permitted testing scope and side effects, case-reset strategy, session budgets, exact mode/scope configuration, case protocol, and any CI gating rules. The two-mode distinction and shared isolation principles are specified; these operational choices remain open.

This specification describes the full intended product while making Stage 1 independently useful. Later stages add discovery, review ergonomics, portability, and coverage without weakening the independence of task execution.

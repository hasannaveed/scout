# Local review application

Start with `npm run dev`, or `npm run cli -- review --project <project.json> --port 4310`. The server binds only to `127.0.0.1` and prints the exact URL to open. No hosted account or frontend build step is needed.

## Review and execute

Create a task with a user goal, public data, private setup, named independent checks, and allowed effects. The checks must exist in your configured trusted adapter. Saving an executable edit invalidates approval. Approval displays the full contract and binds to its SHA-256 content digest. Stale edits receive a conflict response. Approval never runs a model or imports the adapter.

Create suites from existing tasks. A run validates every selected approval before loading the adapter. The run dialog states its allowed effects and execution kind. Only the bundled fixture offers a scripted harness. The configured Codex provider is used for independent-agent attempts; live model usage is not part of the automated test suite.

Runs use configured worker concurrency (serial by default) and preserve the original catalog snapshot. The review server owns at most one active run; cancellation waits for available evidence and cleanup. A separate CLI process is not controlled by the dashboard's cancel button. App adapters must still isolate their data and honor cancellation. Configure potentially sensitive tasks against synthetic test data.

## Inspect and compare

The overview uses actual artifact history, never seeded demo results. The independent-agent pass rate excludes harness checks, exploration cases, and incomplete attempts. Every finding retains its originating execution kind.

Open an attempt to see the functional verdict, reason, goal, checks, and separate cleanup status. Filter the timeline by setup, agent, verifier, or cleanup. Select an event to view its screenshot or nearest preceding observation, explicitly labeled. Video playback highlights the corresponding event. Seeks are approximate relative to page creation, not frame-accurate synchronization.

Select two attempts in history to compare their verdicts, checks, duration, model, and final screenshots. Different task digests or execution kinds produce a visible warning. Rerunning uses the current approved task and creates a new attempt; it never rewrites the previous result.

Functional review notes and UX observations are append-only. Each can refer to a specific event and carry an open, confirmed, dismissed, or resolved disposition. They do not change the runner's verdict. “Draft regression” copies the original contract into an unapproved task with an attempt/event reference; adjust its goal and checks before approving it.

## Discovery

The main Discovery screen now provides [repository analysis](repository-analysis.md): local folder selection, a source inventory, multi-pass Codex reasoning, a coverage plan with evidence and clarification questions, and isolated draft-workspace generation. The lightweight scanner below remains in “Quick UI-label discovery for the current project.”

The scanner reads supported UI source files under the project file's directory. The CLI can take a different repository using `--directory`. It extracts static button/heading/label text, file/line references, and SHA-256 fingerprints. It skips symlinks, hidden directories, dependencies, build output, artifacts, and the review frontend. Scanning is bounded to 1,500 files, eight directory levels, 200 KB per file, and 150 candidates.

Candidates are heuristic evidence, not verified capabilities. Review can draft a task, defer, or reject. Repeated scans retain the disposition for unchanged candidate fingerprints. Draft task source references are private catalog fields and are never forwarded to the execution agent. Existing approved tasks are never silently replaced by discovery. Dynamic labels, permissions, state prerequisites, and business rules still require review.

## Files and exports

Existing artifact directories are indexed directly, including earlier standalone attempts. Live JSON snapshots use atomic replacement. The review application stores its own data beneath `<artifacts>/.review/`:

- `annotations.jsonl`: append-only evidence review notes.
- `revisions.jsonl`: task saves/approvals and prior task content.
- `discovery.json`: source candidates and their review dispositions.

“Export evidence” creates a streaming `tar.gz` archive containing the attempt's input, brief, lifecycle, result, events, standalone report, screenshots, retained video, and review notes. It excludes symlinks and unrelated files. `/api/export?key=…` remains available for a lightweight JSON reproduction description. Both contain private task data and potentially unredacted media; inspect before sharing.

Artifact serving supports video byte ranges, rejects paths outside the configured artifact root (including symlink escapes), and denies hidden review files. Mutations require a per-server session token and reject foreign origins/hosts. This is a loopback development tool, not an authenticated shared hosting service.

## Recovery

Use `npm run cli -- recover --project <project.json>` or the Settings action after a runner crash. Recovery skips live owners and unknown ownership. An absent owner's unfinished attempt becomes interrupted with no functional verdict and a cleanup warning. Already-written results remain unchanged. Available unmasked recording files stay on disk without a completeness claim. Private raw video awaiting masking is removed during dead-owner recovery.

Recovered suites stop and cannot be labeled all-passed. Remaining tasks stay unattempted. Inspect adapter resources before reusing accounts or namespaces. Recovery never kills a process or attempts to repair the application outcome. PID reuse can conservatively prevent recovery; unknown or reused ownership requires manual inspection.

## Expanded local workflows

See [execution operations](execution.md) for approved exploration scopes, adaptive case selection, local schedules/source triggers, worker deadlines, account leases, retries, profile/privacy settings, token/cost accounting, and evidence storage. The Findings UX tab includes rule-based observations with event references, confidence, severity, and suggestions; these do not alter functional verdicts. Discovery offers optional Codex proposals in addition to the source-label scanner. Render an actual recording clip from any finalized attempt with a retained video.

## Project library

Open **Projects** (or the workspace name) to open an existing project.json or create a new draft directory. Generated repository workspaces are registered automatically and have an **Open workspace** button. Switching keeps the same local server URL, changes the active catalog/settings/history, and rotates the mutation token. Active execution, cleanup, or repository analysis blocks switching. Inactive project schedules do not run in this server. Removing a library entry does not delete project files. The library persists alongside the original review workspace's metadata.

## Conversation handoff

Use `node src/scout.ts workbench --project <project.json> --task <id>`, `--run <id>`, or `--key <attempt-key> [--event <event-id>]` to obtain the exact local view. `--open` launches it. The agent CLI uses the same coordinator and files; refresh sees CLI changes, and current revision digests protect edits from either surface. See [agent CLI](agent-cli.md).

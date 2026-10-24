# Repository analysis

Scout can inspect a local repository or source folder and use Codex to recommend tests across its frontend, backend, schemas, authorization, and existing tests. Open **Discovery**, enter the folder, and choose **Scan folder**. Git is optional; clone a remote repository locally before selecting it.

## Workflow

1. **Inspect the inventory.** The scan is read-only. Files are grouped by source role, with line counts and content fingerprints. You can open source excerpts before starting model analysis.
2. **Choose a focus and budget.** Describe important workflows or risks, or leave the focus empty for broad coverage. Choose 24, 80, or 160 initial files. Codex receives source excerpts and owner context through the existing isolated provider. This uses the configured model account.
3. **Analyze.** A planning pass selects entry points and related files. Scout balances that selection across source layers. Groups of up to ten files are analyzed with at most two groups in parallel, with one follow-up reading round per group. A synthesis pass connects the findings and produces a prioritized coverage plan.
4. **Review the evidence.** Recommendations include the goal, test type, priority, rationale, roles, preconditions, steps, expected results, effects, assumptions, and file/line citations. Citation validation rejects sources or lines that were not actually supplied to the model. Code relationships distinguish observed facts from inferences. This validates provenance, not the correctness of every model interpretation.
5. **Clarify.** Open questions and coverage gaps identify missing business rules and runtime prerequisites. Add answers above the plan and reanalyze. A new completed analysis archives the previous plan. Unchanged evidence and recommendation content retain their review decisions; changed recommendations return to pending review. The previous plan remains available if reanalysis fails or is cancelled.
6. **Create a draft workspace.** Select recommendations, supply a project name and optional test URL, and create a separate local workspace. It includes `project.json`, browser task drafts in `catalog.json`, an `adapter.ts` scaffold, `coverage-plan.json`, and integration requirements. The current project's catalog and source repository are not modified.

Accept/defer/reject records recommendation review; accepting never approves execution. A generated workspace does not implement the application's authentication, reset, or independent verifier automatically. Its verifier returns `unknown` until completed. API, integration, unit, and manual cases remain recommendations for the appropriate application test runner. Only browser recommendations become Scout catalog tasks, all initially unapproved. Source references remain private catalog metadata.

The generated project records `sourceRoot` so source-change detection resolves against the analyzed repository rather than the generated workspace. Open it using the command shown after creation, then finish the adapter and review task contracts before running anything.

## Scope and limits

The inventory supports common JavaScript/TypeScript, Python, Ruby, Go, Rust, Java/Kotlin, C#, PHP, Swift, C/C++, Elixir, Scala, and other source formats, plus SQL, Prisma, GraphQL, protobuf, JSON, YAML, manifests, configuration and documentation. Other readable text files can also be indexed. This is language-agnostic source reasoning with heuristic classification, not a compiler or a complete semantic index for every language.

- Inventory limits: 20,000 visited entries, 2,500 readable files, 20 directory levels, 512 KB per file, and 24 MB total source content.
- Hidden files, dependency/generated directories, common secret filenames, symlinks, binary files, logs, lockfiles, and CSV datasets are excluded. Git ignore rules apply to untracked files when Git is available. Built-in rules still apply to tracked files.
- Common secret literals are redacted before model input and captured excerpts. Redaction is best-effort; selecting a repository authorizes reading it, and starting Codex analysis shares selected source with the configured provider. No repository scripts, installs, application code, or tests run during analysis.
- Each source read covers at most 160 lines and 10,000 characters. Long lines may be truncated. Initial windows cover entry points and later source signals; the model can request up to six additional windows per group. Additional reads can exceed the initial file selection budget.
- At most 8 / 18 / 34 model turns for the 24 / 80 / 160-file presets (planning, up to two turns per group, and synthesis). A 15-minute analysis timeout and a cancel control bound the job. Token usage is recorded when the provider reports it; file budgets are not token or cost guarantees.
- Plans contain at most 80 recommendations. The UI and export disclose the exact files read, omitted files, source windows, model call count, and coverage gaps. Even when every file has an excerpt, every line has not necessarily been analyzed.

Analysis runs in the background and survives page navigation. Completed plans, dispositions, scan snapshots, and workspace paths persist under the current project's `artifacts/.review/repository.json`. A server restart marks an unfinished job interrupted, preserves the last completed plan, and does not restart model calls. Rescanning preserves the old plan as visibly stale evidence until reanalysis. Clarification answers remain saved. Source reads reject files changed since the scan; citations for completed plans show their captured evidence.

## CLI

```bash
npm run cli -- repository scan --project fixture/project.json \
  --directory /path/to/repository --output /tmp/source-inventory.json

npm run cli -- repository analyze --project fixture/project.json \
  --directory /path/to/repository --max-files 80 \
  --focus "Checkout validation, refunds, and order ownership" \
  --answers-file /path/to/clarifications.txt --output /tmp/coverage-plan.json
```

The CLI accepts an initial budget from 8 to 160 files. `--focus`, `--answers-file`, and `--output` are optional. Without `--output`, results are printed as JSON. The legacy CLI analysis exports a standalone plan. The agent interface (`node src/scout.ts repository ...`, or `src/main.ts ... --json`) uses the same persisted plans, answers, jobs, dispositions and draft workflow as the UI; see [agent CLI](agent-cli.md).

Quick UI-label discovery remains available in a collapsed section on Discovery for compatibility. It is a separate lightweight scanner for the current project.

## Verification

Tests exercise mixed-language source scanning, Git exclusions, symlink and path boundaries, changed-source rejection, secret redaction, balanced selection, multi-pass model response handling, source citation validation, question refinement, cancellation/restart recovery, catalog isolation, source provenance, and the full desktop/mobile UI flow. Automated tests use deterministic model responses; they do not establish the quality or completeness of a live model's recommendations.

A manual live smoke check on 2026-09-25 used the installed Codex 0.156.1 with the bundled fixture and an eight-file initial budget. Four model turns inspected excerpts from nine of ten inventoried files and produced 13 recommendations (five browser, three API, four integration, one unit) and five clarification questions. The plan distinguished per-server memory from durable persistence and calibration faults from intended behavior. This checked the real provider/schema/citation pipeline; it did not execute the recommended tests or establish exhaustive coverage.

## Executable Node tests

The **Code tests** screen detects an existing `node --test` command and can ask Codex to generate API, integration, and unit test files from the current plan's captured source. Other frameworks are shown as unsupported rather than replaced. Files are stored separately under the project's private review directory; syntax checks do not execute application imports. Missing requirements block approval. Review every import, assertion, side effect, and cleanup operation before approving the exact draft digest.

Approved files run as local Node processes with the user's permissions, not in the browser-agent sandbox. Runs have deadlines, bounded output, cancellation, process-group cleanup, and saved results. An empty, skipped, incomplete, timed-out, or failed test run cannot pass. Source or generated-file changes invalidate execution. Code-test results are separate from browser-agent outcomes; model-generated assertions still require human review.

## Incremental updates

Rescans report added, changed, removed and affected files. JavaScript/TypeScript relative imports expand the affected set to known dependents. Shared schemas, authorization/configuration changes and unsupported language imports trigger broad analysis. Dynamic relationships can be missed; choose full analysis when needed. Unchanged excerpts and recommendations can be reused; changed evidence returns recommendations to pending. Previous plans can be exported from history. Interrupted jobs still require restarting analysis.

Accept browser recommendations, then use **Preview catalog updates** to review additions or evidence changes in the connected project. Applying proposals preserves existing reviewer-authored goals, inputs, setup and checks, records revisions, and removes approval when evidence changes. Recommendations never silently overwrite approved task contracts.

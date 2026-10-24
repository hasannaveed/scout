# Agent workflow implementation

Scout keeps the current project/catalog v1 files, repository review plans, suite/attempt snapshots and evidence. Browser testing is primary; native Node test generation remains optional.

## Existing surfaces and shared core

| Operation | Existing CLI | Existing workbench/core | Change |
| --- | --- | --- | --- |
| Initialize, doctor, approved foreground run, report | Yes | Project, runner, worker, suite | Preserve; add JSON agent entry point |
| Source analysis | Standalone exports | Persisted repository review jobs and plans | CLI uses the same persisted review operations |
| Questions, answers, recommendation review, browser drafts | No | Repository review, workspace/proposals | Expose through CLI |
| Task edits, connection mappings | Approval only | Review routes, connection/task-contract modules | Share task operations; expose current digests |
| Background run/status/cancel | Signals only | Review coordinator and bounded workers | Reuse coordinator; no new scheduler |
| Results, findings, evidence | Static report | Persisted history and review annotations | JSON access and exact workbench links |

The agent CLI is a client of Scout's existing loopback coordinator. It starts or locates that process without opening a browser; the optional workbench is a view on that same process and project files. This choice preserves one mutation queue, one repository job owner and existing worker/cancellation behavior rather than introducing a second scheduler or cross-process cache. The existing foreground CLI remains available. No MCP server is needed.

Slices: (1) shared task operations and coordinator lifecycle, (2) JSON CLI and persisted jobs/clarifications, (3) portable skill and host manifests, (4) workbench handoff and fixture/pilot acceptance. Each slice receives focused tests before continuing; final validation runs the full suite and typecheck. Deterministic model substitutes are test-only; packaging never makes paid calls.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reportStyle, escapeHtml } from './report-style.ts';
import type { EvidenceEvent } from './evidence.ts';
import type { Check, Finding, Verdict } from './result.ts';
import type { AgentMetadata } from './agent.ts';
import type { usage } from './execution.ts';

export type RunResult = Verdict & {
  attemptId: string; executionKind: 'scripted-harness' | 'independent-agent'; agent?: AgentMetadata; lifecycle: 'completed' | 'cancelled' | 'interrupted';
  taskId?: string; taskDigest?: string;
  goal: string; checks: Check[]; findings: Finding[]; agentClaim: 'completed' | 'stuck' | null;
  cleanupError?: string; video?: string; videoStartMs?: number; videoRetention: 'all' | 'failures';
  videoDiscarded: boolean; events: EvidenceEvent[];
  stopReason?: string; usage?: ReturnType<typeof usage>; retryOf?: string;
};
export async function writeReport(directory: string, result: RunResult) {
  const esc = escapeHtml;
  const badge = (value: string | null) => `<span class="badge ${esc(value)}">${esc(value ?? result.lifecycle)}</span>`;
  const rows = result.events.map(event => {
    const seconds = Math.max(0, (event.elapsedMs - (result.videoStartMs ?? 0)) / 1000);
    return `<tr class="event-row" data-phase="${esc(event.phase)}" data-time="${seconds.toFixed(2)}"><td><code>${event.id}</code></td><td>${badge(event.phase)}<p class="subtle">${(event.elapsedMs / 1000).toFixed(1)}s</p>${result.video ? `<button data-seek="${seconds.toFixed(2)}">Play ↗</button>` : ''}</td><td><strong>${esc(event.type.replaceAll('-', ' '))}</strong><p class="subtle">${esc(event.timestamp)}</p><details><summary>Event details</summary><pre>${esc(JSON.stringify(event.detail, null, 2))}</pre></details>${event.screenshot ? `<a href="${esc(event.screenshot)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(event.screenshot)}" alt="${esc(event.type)} screenshot"></a>` : ''}</td></tr>`;
  }).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(result.taskId ?? 'Task result')} — Interface</title><style>${reportStyle}</style></head><body>
  <header><a href="report.html">interface</a><span>LOCAL EVIDENCE REPORT</span></header><main><p class="eyebrow">${esc(result.taskId ?? 'Task attempt')} · ${esc(result.attemptId)}</p>
  <div class="summary"><div>${badge(result.verdict)} ${result.category ? badge(result.category) : ''}<h1>${esc(result.goal)}</h1><p>${esc(result.reason)}</p></div><a class="button" href="result.json" download>Download result</a></div>
  <aside class="note ${result.executionKind === 'scripted-harness' ? 'warning' : ''}">${result.executionKind === 'scripted-harness' ? 'Scripted harness check. This verifies runner infrastructure; it is not an independent-agent usability result.' : 'Independent task-agent attempt. Failure to finish does not automatically prove a human could not finish.'}</aside>
  ${result.cleanupError ? `<aside class="note warning"><strong>Cleanup needs attention.</strong> ${esc(result.cleanupError)}</aside>` : ''}
  <div class="stats"><div class="stat"><strong>${result.checks.filter(check => check.status === 'satisfied').length}/${result.checks.length}</strong><span>Checks satisfied</span></div><div class="stat"><strong>${result.events.length}</strong><span>Recorded events</span></div><div class="stat"><strong>${((result.events.at(-1)?.elapsedMs ?? 0) / 1000).toFixed(1)}s</strong><span>Recorded duration</span></div><div class="stat"><strong>${result.findings.length}</strong><span>Application findings</span></div></div>
  <div class="grid"><section class="panel"><div class="panel-head"><h2>Verification</h2></div><div class="panel-body">${result.checks.map(check => `<div class="check">${badge(check.status)}<div><strong>${esc(check.name)}</strong><p>${esc(check.reason)}</p></div></div>`).join('') || '<p>No completed checks were recorded.</p>'}</div></section>
  <section class="panel"><div class="panel-head"><h2>Run conditions</h2></div><div class="panel-body"><p>Lifecycle: ${esc(result.lifecycle)}<br>Completion claim: ${esc(result.agentClaim ?? 'No claim')}<br>Recording retention: ${esc(result.videoRetention)}</p>${result.agent ? `<p>Agent: ${esc(result.agent.provider)}<br>Model: ${esc(result.agent.model ?? 'unknown')}<br>Reasoning: ${esc(result.agent.reasoningEffort ?? 'default')}<br>Tokens: ${esc(result.agent.inputTokens ?? 'unavailable')} input / ${esc(result.agent.outputTokens ?? 'unavailable')} output</p>` : ''}${result.usage?.available ? `<p>Reported total: ${result.usage.totalTokens} tokens${result.usage.estimatedCost === undefined ? '' : `<br>Estimated cost: ${esc(result.usage.currency)} ${result.usage.estimatedCost.toFixed(5)}`}</p>` : ''}<p>Stop reason: ${esc(result.stopReason ?? result.lifecycle)}</p><code>${esc(result.taskDigest ?? '')}</code></div></section></div>
  <section class="panel"><div class="panel-head"><h2>Application findings</h2></div><div class="panel-body">${result.findings.map(finding => `<div class="check">${badge(finding.kind)}<div><strong>Event ${finding.eventId}</strong><p>${esc(finding.reason)}</p></div></div>`).join('') || '<p>No application findings.</p>'}</div></section>
  <section class="panel"><div class="panel-head"><h2>Browser recording</h2>${result.video ? `<a href="${esc(result.video)}" download>Download recording ↗</a>` : ''}</div><div class="panel-body">${result.video ? `<video id="recording" controls preload="metadata" src="${esc(result.video)}"></video><p class="subtle">Timeline seeks are approximate, based on browser page creation time; screenshots identify the exact action observations.</p>` : `<p>${result.videoDiscarded ? 'Passing recording discarded by the selected retention setting.' : 'No finalized recording available.'}</p>`}</div></section>
  <section class="panel"><div class="panel-head"><h2>Action timeline</h2><select id="phase-filter" aria-label="Filter timeline phase"><option value="all">All phases</option><option value="setup">Setup</option><option value="agent">Agent</option><option value="verifier">Verifier</option><option value="cleanup">Cleanup</option></select></div><div class="table-wrap"><table class="timeline"><thead><tr><th>Event</th><th>Phase / time</th><th>Evidence</th></tr></thead><tbody>${rows}</tbody></table></div></section>
  <p class="subtle">Typed values are omitted from action logs. Task data, screenshots, and recordings are not generally redacted. Review evidence before sharing.</p></main><footer>Interface · Independent execution. Evidence-backed outcomes.</footer>
  <script>document.querySelector('#phase-filter').addEventListener('change',event=>{document.querySelectorAll('.event-row').forEach(row=>{row.hidden=event.target.value!=='all'&&row.dataset.phase!==event.target.value;});});document.addEventListener('click',event=>{const button=event.target.closest('[data-seek]');const video=document.querySelector('#recording');if(button&&video){video.currentTime=Number(button.dataset.seek);video.scrollIntoView({block:'center'});document.querySelectorAll('.event-row.active').forEach(row=>row.classList.remove('active'));button.closest('tr').classList.add('active');}});</script></body></html>`;
  await writeFile(join(directory, 'report.html'), html);
}

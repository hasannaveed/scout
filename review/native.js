function nativePage() {
  const n = state.native;
  return heading('Code tests', 'Generate, review, and run application tests with Node’s test runner.', '<button data-action="native-generate" class="primary">Generate from recommendations</button>') + liveBanner() +
    panel('Test framework', `<div class="panel-body"><strong>${esc(n.framework.name)}</strong><p>${esc(n.framework.reason)}</p><p>Generated code runs with your local user permissions after review. Test outcomes remain separate from independent browser-agent results.</p>${state.lastJob?.error ? `<p role="alert">${esc(state.lastJob.error)}</p>` : ''}</div>`) +
    panel('Generated drafts', n.drafts.map(d => `<div class="list-row"><div class="grow"><strong>${d.files.length} test ${d.files.length === 1 ? 'file' : 'files'}</strong><small>${date(d.createdAt)} · ${d.requirements.length} unresolved requirements</small></div>${badge(d.approval ? 'approved' : 'draft')}<button data-action="native-review" data-id="${d.id}">Review code</button>${d.approval ? `<button data-action="native-run" data-id="${d.id}">Run tests</button>` : ''}</div>`).join('') || empty('No generated tests', 'Analyze a repository, then select API, integration, or unit recommendations.')) +
    panel('Code test results', n.runs.map(r => `<details class="panel-body"><summary>${esc(human(r.status))} · ${date(r.startedAt)} · ${r.counts?.passed ?? 0}/${r.counts?.tests ?? 0} passed</summary><pre>${esc(r.output ?? r.error ?? 'Running…')}</pre></details>`).join('') || empty('No code test runs', 'Review a generated draft before executing it.'));
}
async function nativeAction(action, id) {
  if (action === 'native-generate') {
    const ids = state.native.recommendations.filter(r => ['unit', 'api', 'integration'].includes(r.kind) && !['rejected', 'deferred'].includes(r.disposition)).map(r => r.id);
    if (!ids.length) throw new Error('The current plan has no eligible code-test recommendations.');
    await api('native/generate', { ids }); await refresh();
  } else if (action === 'native-review') {
    const d = state.native.drafts.find(d => d.id === id);
    modal('Review generated code', `<div class="dialog-body"><p>These files execute with local user permissions. Review imports, assertions, network calls, data changes, and cleanup before approval.</p>${d.requirements.length ? `<h3>Resolve before execution</h3>${repoList(d.requirements)}<p>Clarify the coverage plan and generate a new draft.</p>` : ''}${d.files.map(f => `<h3>${esc(f.name)}</h3><pre>${esc(f.source)}</pre>`).join('')}</div><div class="dialog-footer"><button data-action="close-dialog">Close</button><button data-action="native-approve" data-id="${d.id}" ${d.requirements.length || !d.files.length ? 'disabled' : ''}>Approve reviewed code</button></div>`);
  } else if (action === 'native-approve') { const d = state.native.drafts.find(d => d.id === id); await api('native/approve', { id, digest: d.digest }); closeModal(); await refresh(); }
  else if (action === 'native-run') { await api('native/run', { id }); await refresh(); }
}

export type Check = { id?: string; name: string; status: 'satisfied' | 'unsatisfied' | 'unknown'; reason: string };
export type Finding = { kind: 'application' | 'unresolved' | 'unrelated'; reason: string; eventId: number };
export type Verdict = {
  verdict: 'pass' | 'fail' | null;
  category: 'application' | 'agent_stuck' | 'environment_setup' | 'inconclusive' | null;
  reason: string;
};

export function evaluate(input: {
  lifecycle: 'completed' | 'cancelled' | 'interrupted';
  checks: Check[];
  findings: Finding[];
  agentClaim: 'completed' | 'stuck' | null;
  environmentError?: string;
  evidenceError?: string;
}): Verdict {
  if (input.lifecycle !== 'completed') return { verdict: null, category: null, reason: `Attempt ${input.lifecycle}.` };
  if (input.environmentError) return { verdict: 'fail', category: 'environment_setup', reason: input.environmentError };
  const applicationError = input.findings.find(finding => finding.kind === 'application');
  if (applicationError) return { verdict: 'fail', category: 'application', reason: applicationError.reason };
  if (input.evidenceError) return { verdict: 'fail', category: 'inconclusive', reason: input.evidenceError };
  if (input.findings.some(finding => finding.kind === 'unresolved')) {
    return { verdict: 'fail', category: 'inconclusive', reason: 'Potentially relevant application errors need review.' };
  }
  if (!input.checks.length || input.checks.some(check => check.status === 'unknown')) {
    return { verdict: 'fail', category: 'inconclusive', reason: 'Required completion checks could not establish the outcome.' };
  }
  if (input.checks.every(check => check.status === 'satisfied')) {
    return { verdict: 'pass', category: null, reason: 'All required completion checks passed.' };
  }
  // Failed verification alone does not prove an app defect when the agent never
  // reached the action. The adapter must supply evidence for application attribution.
  return { verdict: 'fail', category: input.agentClaim === 'stuck' ? 'agent_stuck' : 'inconclusive',
    reason: input.agentClaim === 'stuck' ? 'The agent stopped before verified completion.' : 'The claimed outcome was not verified; review the evidence.' };
}

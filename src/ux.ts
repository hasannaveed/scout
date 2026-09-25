import type { RunResult } from './report.ts';
export type UXObservation = { id: string; kind: 'ux'; source: 'rule-based'; severity: 'low' | 'medium'; confidence: 'high' | 'medium'; eventIds: number[]; observation: string; suggestion: string };
// Measured friction signals, not aesthetic opinions or functional verdicts.
export function analyzeUX(result: RunResult): UXObservation[] {
  const actions = result.events.filter(event => event.phase === 'agent' && event.type === 'action');
  const findings: UXObservation[] = [];
  const add = (id: string, events: typeof actions, observation: string, suggestion: string) => {
    findings.push({ id, kind: 'ux', source: 'rule-based', severity: 'low', confidence: 'medium', eventIds: events.map(event => event.id), observation, suggestion });
  };
  const backtracks = actions.filter(event => event.detail.type === 'back');
  if (backtracks.length >= 3) add('backtracking', backtracks, `${backtracks.length} back-navigation actions occurred during this attempt.`, 'Review whether labels and navigation make the destination clear. Backtracking alone does not establish a usability defect.');
  const rejected = actions.filter(event => event.detail.status === 'rejected');
  if (rejected.length >= 2) add('interaction-rejections', rejected, `${rejected.length} attempted interactions were rejected by the browser gateway.`, 'Inspect the linked screenshots for obscured or unavailable controls; coordinate mistakes by the agent are also possible.');
  const repeated: typeof actions = [];
  for (let i = 2; i < actions.length; i++) {
    const group = actions.slice(i - 2, i + 1);
    if (group.every(event => event.detail.type === 'click') && group.every(event => event.detail.x === group[0].detail.x && event.detail.y === group[0].detail.y)) repeated.push(...group);
  }
  if (repeated.length) add('repeated-clicks', [...new Map(repeated.map(event => [event.id, event])).values()], 'The same position was clicked at least three times consecutively.', 'Inspect feedback after the first click. Repeated clicks may reflect weak feedback or the tester’s strategy.');
  return findings;
}

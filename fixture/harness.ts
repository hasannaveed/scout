import type { ScriptedDriver, Decision } from '../src/run-fixture.ts';

// Deliberately knows the fixture layout. Only for deterministic infrastructure
// checks; never use this driver to make claims about independent task discovery.
export function scriptedProductDriver(): ScriptedDriver {
  let index = 0;
  return async ({ brief, observation }) => {
    if (observation.error) return { type: 'finish', claim: 'stuck' };
    const draftEnd: Decision[] = brief.goal.includes('cancel the draft') ? [{ type: 'key', key: 'Escape' }] : brief.goal.includes('reload the page before saving') ? [{ type: 'reload' }] : brief.goal.includes('double-clicking') ? [{ type: 'doubleClick', x: 657, y: 525 }] : [{ type: 'key', key: 'Tab' }, { type: 'key', key: 'Tab' }, { type: 'key', key: 'Enter' }];
    const actions: Decision[] = [
      { type: 'click', x: 980, y: 233 },
      ...(brief.data.name ? [{ type: 'type' as const, text: String(brief.data.name) }] : []),
      { type: 'key', key: 'Tab' },
      { type: 'type', text: String(brief.data.price) },
      ...draftEnd,
      { type: 'finish', claim: 'completed' },
    ];
    return actions[index++] ?? { type: 'finish', claim: 'stuck' };
  };
}

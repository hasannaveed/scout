import type { Page } from 'playwright';
import type { EvidenceEvent } from '../src/evidence.ts';
import type { Check, Finding } from '../src/result.ts';
import { isScenario, startFixture } from './server.ts';
import type { Product, Scenario } from './server.ts';
import type { AppAdapter } from '../src/adapter.ts';
import { approveTask } from '../src/catalog.ts';
import type { Task } from '../src/catalog.ts';

export type ProductTask = { goal: string; data: { name: string; price: string }; startUrl: string };
export function productTask(url: string, attemptId: string): ProductTask {
  return { goal: 'Add a product with the supplied name and price to the catalog.',
    data: { name: `Sample product ${attemptId}`, price: '19.00' }, startUrl: url };
}

export async function verifyProduct(page: Page, task: ProductTask, inspect: () => Product[]): Promise<Check[]> {
  await page.reload({ waitUntil: 'networkidle', timeout: 10000 });
  const stored = inspect().filter(product => product.name === task.data.name && product.price === task.data.price);
  const rows = page.getByRole('list', { name: 'Products', exact: true }).getByRole('listitem');
  const row = rows.filter({ has: page.getByText(task.data.name, { exact: true }) });
  const visible = await row.count() === 1 && await row.isVisible()
    && await row.getByText(`$${task.data.price}`, { exact: true }).isVisible();
  return [
    { id: 'product-saved', name: 'Product saved with correct fields', status: stored.length === 1 ? 'satisfied' : 'unsatisfied',
      reason: stored.length === 1 ? 'Exactly one matching product exists.' : 'Expected one matching saved product.' },
    { id: 'product-visible', name: 'Product visible after refresh', status: visible ? 'satisfied' : 'unsatisfied',
      reason: visible ? 'The matching product and price remain visible after reload.' : 'The matching product and price are absent after reload.' },
  ];
}

export function fixtureTask(scenario: Scenario | 'unavailable'): Task {
  // Trusted, hand-authored fixture contract. Discovery never calls approveTask.
  return approveTask({ id: `products.${scenario}`, title: `Create product (${scenario})`, status: 'draft',
    goal: 'Add a product with the supplied name and price to the catalog.',
    data: { name: 'Sample product {{attempt_id}}', price: '19.00' },
    checks: [{ id: 'product-saved', description: 'One matching product exists in saved state.' },
      { id: 'product-visible', description: 'The product and price remain visible after reload.' }],
    setup: { scenario }, effects: ['create_product'],
  });
}

export function validationTask(kind: 'blank-name' | 'negative-price'): Task {
  return approveTask({ id: `products.${kind}`, title: kind === 'blank-name' ? 'Reject a product without a name' : 'Reject a negative price', status: 'draft',
    goal: kind === 'blank-name' ? 'Attempt to add a product without a name using the supplied price, and confirm that validation prevents saving.' : 'Attempt to add the supplied product with a negative price, and confirm that validation prevents saving.',
    data: { name: kind === 'blank-name' ? '' : 'Invalid price {{attempt_id}}', price: kind === 'negative-price' ? '-1.00' : '19.00' },
    checks: [{ id: 'validation-exercised', description: 'The attempted invalid submission shows the expected field validation in the open form.' },
      { id: 'no-product-saved', description: 'No product exists in the isolated saved state.' }], setup: { scenario: 'success', validation: kind }, effects: [],
  });
}

async function verifyValidation(page: Page, kind: string, inspect: () => Product[]): Promise<Check[]> {
  const expected = kind === 'blank-name' ? 'Enter a product name.' : 'Enter a price between $0.00 and $999,999.99.';
  const visible = await page.locator('#editor[open]').isVisible() && await page.getByText(expected, { exact: true }).isVisible();
  return [{ id: 'validation-exercised', name: 'Invalid submission rejected visibly', status: visible ? 'satisfied' : 'unsatisfied', reason: visible ? 'The submitted form shows the expected field validation.' : 'No evidence that the required invalid submission was exercised.' },
    { id: 'no-product-saved', name: 'No invalid product persisted', status: inspect().length === 0 ? 'satisfied' : 'unsatisfied', reason: inspect().length === 0 ? 'The isolated product store is empty.' : 'An invalid submission produced a saved product.' }];
}

export function workflowTask(kind: 'cancel' | 'refresh-draft' | 'duplicate'): Task {
  const goals = { cancel: 'Start creating the supplied product, then cancel the draft without saving it.',
    'refresh-draft': 'Enter the supplied product as a draft, then reload the page before saving. Confirm the draft was not saved.',
    duplicate: 'Add the supplied product by double-clicking its save control. Confirm that only one product is created.' };
  const task = fixtureTask('success');
  return approveTask({ ...task, id: `products.${kind}`, title: { cancel: 'Cancel a product draft', 'refresh-draft': 'Reload an unsaved draft', duplicate: 'Prevent duplicate submission' }[kind],
    goal: goals[kind], setup: { scenario: 'success', workflow: kind }, effects: kind === 'duplicate' ? ['create_product'] : [],
    checks: [{ id: 'workflow-exercised', description: 'The required draft interaction was performed through the interface.' },
      ...(kind === 'duplicate' ? task.checks : [{ id: 'no-product-saved', description: 'No draft product was persisted.' }])] });
}
async function verifyWorkflow(page: Page, kind: string, task: ProductTask, inspect: () => Product[], events: EvidenceEvent[]): Promise<Check[]> {
  const actions = events.filter(e => e.phase === 'agent' && e.type === 'action' && e.detail.status === 'performed');
  const typed = actions.find(e => e.detail.type === 'type' && e.detail.targetDescription === 'Product name' && Number(e.detail.characters) > 0);
  const exercised = Boolean(typed && actions.some(e => e.id > typed.id && (kind === 'cancel'
    ? (e.detail.type === 'key' && e.detail.key === 'Escape' || e.detail.targetDescription === 'Cancel')
    : kind === 'refresh-draft' ? e.detail.type === 'reload' : e.detail.type === 'doubleClick' && e.detail.targetDescription === 'Save product')));
  const dismissed = !await page.locator('#editor[open]').isVisible();
  return [{ id: 'workflow-exercised', name: 'Requested workflow exercised', status: exercised && dismissed ? 'satisfied' : 'unsatisfied',
    reason: exercised && dismissed ? 'The requested interaction followed entry into the product draft.' : 'No complete evidence of the requested draft workflow.' },
    ...(kind === 'duplicate' ? await verifyProduct(page, task, inspect) : [{ id: 'no-product-saved', name: 'Draft did not persist', status: inspect().length === 0 ? 'satisfied' as const : 'unsatisfied' as const, reason: inspect().length === 0 ? 'The isolated store is empty.' : 'An unsaved draft was persisted.' }])];
}

export function createAdapter(): AppAdapter {
  return {
    id: 'product-fixture',
    async prepare({ task, deferCleanup, signal }) {
      signal.throwIfAborted();
      const scenario = task.setup.scenario;
      if (typeof scenario !== 'string' || (!isScenario(scenario) && scenario !== 'unavailable')) throw new Error('Fixture task needs a supported setup.scenario.');
      if (typeof task.data.name !== 'string' || typeof task.data.price !== 'string') throw new Error('Fixture task needs name and price strings.');
      const fixture = await startFixture({ scenario: scenario === 'unavailable' ? 'success' : scenario });
      deferCleanup('fixture server', async () => {
        try { await fixture.close(); } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ERR_SERVER_NOT_RUNNING')) throw error;
        }
      });
      signal.throwIfAborted();
      if (scenario === 'unavailable') await fixture.close();
      const brief = { goal: task.goal, data: { name: task.data.name, price: task.data.price }, startUrl: fixture.url };
      return { startUrl: fixture.url,
        verify: (page, events = []) => task.setup.workflow ? verifyWorkflow(page, String(task.setup.workflow), brief, fixture.inspectProducts, events) : task.setup.validation ? verifyValidation(page, String(task.setup.validation), fixture.inspectProducts) : verifyProduct(page, brief, fixture.inspectProducts),
        classify: (events, checks) => attributeFixtureErrors(events, checks, fixture.url),
      };
    },
  };
}

export function attributeFixtureErrors(events: EvidenceEvent[], checks: Check[], baseUrl: string): Finding[] {
  const findings: Finding[] = [];
  const saves = events.filter(event => event.type === 'response' && event.detail.url === `${baseUrl}/api/products` && event.detail.method === 'POST' && event.phase === 'agent');
  for (const event of saves) {
    if (Number(event.detail.status) >= 500) findings.push({ kind: 'application', eventId: event.id, reason: 'Saving the product returned an unexpected server error.' });
  }
  if (saves.some(event => event.detail.status === 201) && checks.some(check => check.status === 'unsatisfied')) {
    findings.push({ kind: 'application', eventId: saves.find(event => event.detail.status === 201)!.id,
      reason: 'The application acknowledged product creation, but the required persisted outcome did not occur.' });
  }
  for (const event of events.filter(event => ['console-error', 'page-error', 'request-failed'].includes(event.type))) {
    // Only this fixture's known browser-generated HTTP diagnostic can be associated
    // with a captured failed save. Arbitrary simultaneous errors remain unresolved.
    const knownSaveDiagnostic = event.type === 'console-error' && saves.some(save => Number(save.detail.status) >= 500)
      && /^Failed to load resource: the server responded with a status of 500/.test(String(event.detail.message));
    if (!knownSaveDiagnostic) findings.push({ kind: 'unresolved', eventId: event.id, reason: `Review ${event.type} recorded during the attempt.` });
  }
  return findings;
}

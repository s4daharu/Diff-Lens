import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createUpdateOffer } from '../src/lib/appUpdate';

type Reply = 'other-windows' | 'activate' | 'redundant';

function worker(state: string, reply?: Reply) {
  const target = Object.assign(new EventTarget(), {
    state,
    messages: [] as unknown[],
    move(next: string) { target.state = next; target.dispatchEvent(new Event('statechange')); },
    postMessage(message: unknown, [port]: MessagePort[]) {
      target.messages.push(message);
      if (reply === 'other-windows') port.postMessage('other-windows');
      else if (reply) queueMicrotask(() => target.move(reply === 'activate' ? 'activated' : 'redundant'));
    },
  });
  return target;
}

function setup(waiting: ReturnType<typeof worker> | null, active: object | null = {}) {
  let reloads = 0;
  const host = { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
    location: { reload: () => { reloads++; } } } as unknown as Window;
  const registration = Object.assign(new EventTarget(), {
    active, waiting, installing: null as ReturnType<typeof worker> | null, update: async () => {},
  });
  const offer = createUpdateOffer();
  offer.observe(host, registration as unknown as ServiceWorkerRegistration);
  return { offer, registration, reloads: () => reloads };
}

test('an update is offered once downloaded, never for a first install or a failed download', () => {
  assert.equal(setup(worker('installed'), null).offer.available(), false);
  assert.equal(setup(worker('installed')).offer.available(), true);

  const { offer, registration } = setup(null);
  let changes = 0;
  offer.subscribe(() => { changes++; });
  const broken = worker('installing');
  registration.installing = broken;
  registration.dispatchEvent(new Event('updatefound'));
  broken.move('redundant');
  assert.equal(offer.available(), false);
  const next = worker('installing');
  registration.installing = next;
  registration.dispatchEvent(new Event('updatefound'));
  assert.equal(changes, 0);
  registration.waiting = next;
  next.move('installed');
  assert.equal(offer.available(), true);
  assert.equal(changes, 1);
});

test('nothing reloads until applied, then only after the new release is active', async () => {
  const next = worker('installed', 'activate');
  const { offer, reloads } = setup(next);
  assert.equal(reloads(), 0);
  assert.deepEqual(next.messages, []);
  assert.equal(await offer.apply(), 'reloading');
  assert.deepEqual(next.messages, ['apply-update']);
  assert.equal(reloads(), 1);
});

test('another open window or a retired worker leaves this window alone', async () => {
  for (const [reply, outcome] of [['other-windows', 'other-windows'], ['redundant', 'failed']] as const) {
    const { offer, reloads } = setup(worker('installed', reply));
    assert.equal(await offer.apply(), outcome);
    assert.equal(reloads(), 0);
  }
  assert.equal(await createUpdateOffer().apply(), 'failed');
});

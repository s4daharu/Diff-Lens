export type UpdateOutcome = 'reloading' | 'other-windows' | 'failed';

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const REPLY_TIMEOUT_MS = 8000;

/** Tracks a downloaded release that is waiting, and applies it only on request. */
export function createUpdateOffer() {
  const listeners = new Set<() => void>();
  let waiting: ServiceWorker | null = null;
  let page: Window | undefined;

  const setWaiting = (next: ServiceWorker | null) => {
    if (next === waiting) return;
    waiting = next;
    listeners.forEach(notify => notify());
  };

  return {
    observe(host: Window, registration: ServiceWorkerRegistration) {
      page = host;
      // A first install also passes through "waiting"; it replaces nothing.
      const refresh = () => setWaiting(registration.active ? registration.waiting : null);
      const follow = (worker: ServiceWorker | null) => worker?.addEventListener('statechange', refresh);
      follow(registration.installing);
      follow(registration.waiting);
      registration.addEventListener('updatefound', () => follow(registration.installing));
      refresh();

      // Browsers look for updates on navigation; an installed window may stay open for days.
      let checked = Date.now();
      host.document.addEventListener('visibilitychange', () => {
        if (host.document.visibilityState !== 'visible' || Date.now() - checked < CHECK_INTERVAL_MS) return;
        checked = Date.now();
        registration.update().catch(() => { /* Offline: try again later. */ });
      });
    },
    available: () => waiting !== null,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    /** Resolves "reloading" once this window is on its way to the new release. */
    apply(): Promise<UpdateOutcome> {
      const worker = waiting;
      const host = page;
      if (!worker || !host) return Promise.resolve('failed');
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        const finish = (outcome: UpdateOutcome) => {
          clearTimeout(timer);
          worker.removeEventListener('statechange', onState);
          channel.port1.close();
          resolve(outcome);
        };
        const onState = () => {
          if (worker.state === 'activated') {
            finish('reloading');
            host.location.reload();
          } else if (worker.state === 'redundant') finish('failed');
        };
        const timer = setTimeout(() => finish('failed'), REPLY_TIMEOUT_MS);
        worker.addEventListener('statechange', onState);
        channel.port1.onmessage = ({ data }) => { if (data === 'other-windows') finish('other-windows'); };
        worker.postMessage('apply-update', [channel.port2]);
      });
    },
  };
}

export const appUpdate = createUpdateOffer();

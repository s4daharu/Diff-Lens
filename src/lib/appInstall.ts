// The browser decides whether an install is possible. An offer is ephemeral:
// never infer eligibility from the UA or store it with a comparison/session.
type InstallPrompt = Event & { prompt(): Promise<unknown> };

function isSecureWebPage(host: Window): boolean {
  return host.isSecureContext && ['https:', 'http:'].includes(host.location.protocol);
}

export function createInstallOffer() {
  const listeners = new Set<() => void>();
  const seen = new WeakSet<Event>();
  let pending: InstallPrompt | undefined;
  const setPending = (next?: InstallPrompt) => {
    const changed = Boolean(next) !== Boolean(pending);
    pending = next;
    if (changed) listeners.forEach(notify => notify());
  };

  return {
    // Listen for the document's lifetime, not just while the Header is mounted.
    observe(host: Window) {
      if (!isSecureWebPage(host)) return;
      const displayMode = host.matchMedia?.('(display-mode: standalone)');
      const standalone = () => displayMode?.matches ||
        ('standalone' in host.navigator && host.navigator.standalone === true);
      let installed = false;
      host.addEventListener('beforeinstallprompt', (event) => {
        if (installed || standalone() || seen.has(event) ||
            !('prompt' in event) || typeof event.prompt !== 'function') return;
        event.preventDefault();
        seen.add(event);
        setPending(event as InstallPrompt);
      });
      displayMode?.addEventListener?.('change', () => {
        if (standalone()) setPending();
      });
      host.addEventListener('appinstalled', () => {
        installed = true;
        setPending();
      });
    },
    available: () => Boolean(pending),
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    request() {
      const offer = pending;
      if (!offer) return;
      setPending();
      // Must run on the original click stack. The editor doesn't need to know
      // the user's choice, and a failed prompt must not retire a newer offer.
      try { void Promise.resolve(offer.prompt()).catch(() => {}); } catch { /* Already unavailable. */ }
    },
  };
}

export const appInstall = createInstallOffer();

export async function registerOfflineShell(
  host: Window,
  onRegistered?: (registration: ServiceWorkerRegistration) => void,
): Promise<void> {
  try {
    if (!isSecureWebPage(host)) return;
    const workers = host.navigator.serviceWorker;
    if (!workers) return;
    const script = new URL('./sw.js', host.document.baseURI);
    if (script.origin !== host.location.origin) return;
    const registration = await workers.register(script.href); // Default scope: this deployment directory only.
    onRegistered?.(registration);
  } catch {
    // A browser policy, disabled storage or failed fetch must never block comparison.
  }
}

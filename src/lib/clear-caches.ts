// Client-side: wipe service-worker runtime caches that can hold one user's
// personalised responses/pages, so the next person on the same phone never
// sees them (offline fallback or slow-network fallback). Call before sign-out.
//
// Safe to call anywhere: no-ops on the server / without Cache Storage, never
// throws, and gives up after a short timeout so sign-out is never blocked.

const USER_SCOPED_CACHES = ['api-cache', 'others', 'pages', 'pages-rsc', 'pages-rsc-prefetch', 'start-url'];

export async function clearAppCaches(timeoutMs = 1500): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;

  const work = (async () => {
    try {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => USER_SCOPED_CACHES.includes(n) || n.startsWith('pages'))
          .map((n) => caches.delete(n)),
      );
    } catch {
      // best effort
    }
  })();

  await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))]);
}

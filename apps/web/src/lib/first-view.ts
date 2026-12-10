import { useEffect, useSyncExternalStore } from "react";

/*
 * index.html asks Convex for the first view's data over HTTP while the app's script still
 * downloads (first-view.ts in apps/web), and preloads its first photo. A page shows that answer
 * until its own live query arrives, then the live one: they ask for the same thing.
 */

export type FirstViewPage = "home" | "search" | "listing";

type FirstView = { page: FirstViewPage; path: string; value?: unknown };

declare global {
  interface Window {
    __ofryFirstView?: FirstView;
  }
}

const EVENT = "ofry:first-view";

function subscribe(onChange: () => void) {
  addEventListener(EVENT, onChange);
  return () => removeEventListener(EVENT, onChange);
}

function read(page: FirstViewPage): unknown {
  const first = window.__ofryFirstView;
  // Only on the address it was asked for: after a click to another listing it would be the wrong one.
  if (first?.page !== page || first.path !== location.pathname + location.search) return undefined;
  return first.value;
}

/** The early answer for `page` while `live` is still loading; nothing once `live` has arrived. */
export function useFirstView<T>(page: FirstViewPage, live: unknown): T | undefined {
  const early = useSyncExternalStore(subscribe, () => read(page));
  const arrived = live !== undefined;
  useEffect(() => {
    // The live query answered: coming back to this page later must not show the old answer.
    if (arrived && window.__ofryFirstView?.page === page) window.__ofryFirstView = undefined;
  }, [arrived, page]);
  return arrived ? undefined : (early as T | undefined);
}

import { lazy, Suspense, useSyncExternalStore } from "react";

import { toasterSlot } from "@/lib/toast";

const Toaster = lazy(() => import("./toaster"));

/** Mounts the toast area the first time something calls `toast` from lib/toast. */
export function Toasts() {
  const wanted = useSyncExternalStore(toasterSlot.subscribe, toasterSlot.wanted);
  if (!wanted) return null;
  return (
    <Suspense fallback={null}>
      <Toaster />
    </Suspense>
  );
}

import type { ExternalToast } from "sonner";

/**
 * Toasts without the toast library in the first view. The first toast loads sonner and mounts
 * its Toaster (see `Toasts` in components/toaster-slot.tsx), then shows; later ones show at once.
 */
type Sonner = typeof import("sonner");
type Message = Parameters<Sonner["toast"]["success"]>[0];

let wanted = false;
const listeners = new Set<() => void>();
let markMounted: () => void = () => {};
const mounted = new Promise<void>((resolve) => {
  markMounted = resolve;
});
let library: Promise<Sonner> | undefined;

export const toasterSlot = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  wanted: () => wanted,
  mounted: () => markMounted(),
};

function show(call: (sonner: Sonner) => void) {
  if (!wanted) {
    wanted = true;
    for (const listener of listeners) listener();
  }
  library ??= import("sonner");
  void Promise.all([library, mounted]).then(([sonner]) => call(sonner));
}

export const toast = {
  success: (message: Message, options?: ExternalToast) => show((s) => s.toast.success(message, options)),
  error: (message: Message, options?: ExternalToast) => show((s) => s.toast.error(message, options)),
  warning: (message: Message, options?: ExternalToast) => show((s) => s.toast.warning(message, options)),
};

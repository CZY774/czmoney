import { writable } from "svelte/store";

export interface Toast {
  id: string;
  type: "success" | "error" | "warning" | "info";
  title?: string;
  message: string;
  duration?: number;
  action?: { label: string; callback: () => void };
  // Set by dismiss(): the component plays the exit wipe, then the toast is removed
  leaving?: boolean;
}

// Timings shared with the component and the tests
export const ENTER_MS = 380;
export const EXIT_MS = 220;
export const DEFAULT_VISIBLE_MS = 1000;
export const LONG_VISIBLE_MS = 8000;

// Errors and toasts with an action stay long enough to read and tap
export function visibleMs(
  toast: Pick<Toast, "type" | "duration" | "action">,
): number {
  if (toast.duration) return toast.duration;
  return toast.type === "error" || toast.action
    ? LONG_VISIBLE_MS
    : DEFAULT_VISIBLE_MS;
}

function createToastStore() {
  const { subscribe, set, update } = writable<Toast[]>([]);

  // Only one toast at a time: the current one, and whether it is already leaving
  let current: { id: string; leaving: boolean } | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let removeTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelTimers() {
    if (hideTimer) clearTimeout(hideTimer);
    if (removeTimer) clearTimeout(removeTimer);
    hideTimer = null;
    removeTimer = null;
  }

  function remove(id: string) {
    if (current?.id === id) {
      cancelTimers();
      current = null;
    }
    update((toasts) => toasts.filter((t) => t.id !== id));
  }

  function dismiss(id: string) {
    if (!current || current.id !== id || current.leaving) return;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    current = { id, leaving: true };
    update((toasts) =>
      toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)),
    );
    removeTimer = setTimeout(() => remove(id), EXIT_MS);
  }

  return {
    subscribe,
    // Replaces the current toast at once: no stacking, no exit for the old one
    add: (toast: Omit<Toast, "id">) => {
      const id = Math.random().toString(36).substring(2, 9);
      cancelTimers();
      current = { id, leaving: false };
      set([{ ...toast, id }]);
      hideTimer = setTimeout(() => dismiss(id), ENTER_MS + visibleMs(toast));
      return id;
    },
    dismiss,
    // Instant removal
    remove,
    clear: () => {
      cancelTimers();
      current = null;
      set([]);
    },
  };
}

export const toastStore = createToastStore();

// Helper functions
export const toast = {
  success: (message: string, title?: string, action?: Toast["action"]) =>
    toastStore.add({ type: "success", message, title, action }),
  error: (message: string, title?: string, action?: Toast["action"]) =>
    toastStore.add({ type: "error", message, title, action }),
  warning: (message: string, title?: string, action?: Toast["action"]) =>
    toastStore.add({ type: "warning", message, title, action }),
  info: (message: string, title?: string, action?: Toast["action"]) =>
    toastStore.add({ type: "info", message, title, action }),
};

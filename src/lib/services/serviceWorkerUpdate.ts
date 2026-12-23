import { toast } from "$lib/stores/toast";

export function registerServiceWorkerUpdateHandler() {
  if (!("serviceWorker" in navigator)) return () => {};

  // Only a tap on Refresh reloads the page. A worker also takes control on a
  // first visit, and a reload there empties a form someone is filling in.
  let refreshAsked = false;

  const offerRefresh = (worker: ServiceWorker) => {
    toast.info("Update ready", "New Version", {
      label: "Refresh",
      callback: () => {
        // Refresh in another tab has already let it take over
        if (worker.state === "activated") {
          window.location.reload();
          return;
        }
        refreshAsked = true;
        worker.postMessage({ type: "SKIP_WAITING" });
      },
    });
  };

  navigator.serviceWorker
    .register("/service-worker.js")
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        offerRefresh(registration.waiting);
      }

      registration.addEventListener("updatefound", () => {
        const newWorker = registration.installing;
        if (!newWorker) return;

        newWorker.addEventListener("statechange", () => {
          if (
            newWorker.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            offerRefresh(newWorker);
          }
        });
      });
    })
    .catch(() => {});

  const handleControllerChange = () => {
    if (!refreshAsked) return;
    refreshAsked = false;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener(
    "controllerchange",
    handleControllerChange,
  );

  return () => {
    navigator.serviceWorker.removeEventListener(
      "controllerchange",
      handleControllerChange,
    );
  };
}

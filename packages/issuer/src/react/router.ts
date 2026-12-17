import { useSyncExternalStore } from "react";

const EVENT = "issuer:navigate";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(EVENT, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(EVENT, listener);
  };
}

/** The browser's path. */
export function useLocationPath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname, () => "/");
}

/** Go to a path on this origin without reloading. */
export function navigate(to: string) {
  if (to === window.location.pathname + window.location.hash) return;
  window.history.pushState(null, "", to);
  window.dispatchEvent(new Event(EVENT));
  if (!to.includes("#")) window.scrollTo(0, 0);
}

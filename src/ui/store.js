import { useSyncExternalStore } from "react";

export const ui = {
  tab: "overview",
  toasts: [],
  modal: null,
  seg: "create",
  code: "",
  offer: null,
  rename: null,
  preview: null,
  rollback: null,
  update: { status: "Checking for updates…", latest: null, rollback: false, store: false },
  startup: { available: false, on: false },
  sendTarget: "",
  histQuery: "",
  dlboxes: [],
  clipFrom: false,
  tabNotice: null,
  scanning: false
};

let version = 0;
const subs = new Set();

export function emit() {
  version++;
  for (const f of subs) f();
}

function subscribe(f) {
  subs.add(f);
  return () => subs.delete(f);
}

const getVersion = () => version;

export function useApp() {
  return useSyncExternalStore(subscribe, getVersion);
}

const deskQuery = typeof matchMedia === "function" ? matchMedia("(min-width: 901px)") : null;

function subscribeDesk(f) {
  if (!deskQuery) return () => {};
  deskQuery.addEventListener("change", f);
  return () => deskQuery.removeEventListener("change", f);
}

export function useDesktop() {
  return useSyncExternalStore(subscribeDesk, () => !!(deskQuery && deskQuery.matches));
}

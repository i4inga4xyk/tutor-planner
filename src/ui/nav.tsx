import { Fragment, useSyncExternalStore, type ReactNode } from "react";

// ---------- navigation ----------

export type Route =
  | { page: "calendar" }
  | { page: "students"; tab?: "active" | "groups" | "archived" }
  | { page: "student"; id: number }
  | { page: "income" }
  | { page: "stats" }
  | { page: "settings" };

// The route lives in the URL hash (#/students, #/student/3, …) so a reload keeps the page.
function parseHash(): Route {
  const [page, arg] = location.hash.replace(/^#\/?/, "").split("!")[0].split("/");
  if (page === "student" && Number(arg)) return { page: "student", id: Number(arg) };
  if (page === "students") return { page: "students", tab: (arg as "groups" | "archived") || undefined };
  if (page === "income" || page === "stats" || page === "settings") return { page };
  return { page: "calendar" };
}

const toHash = (r: Route) =>
  "#/" + r.page + (r.page === "student" ? `/${r.id}` : r.page === "students" && r.tab ? `/${r.tab}` : "");

let route: Route = typeof location !== "undefined" ? parseHash() : { page: "calendar" };
const routeListeners = new Set<() => void>();

export function navigate(r: Route): void {
  route = r;
  if (location.hash !== toHash(r)) history.replaceState(null, "", toHash(r));
  closeAllDialogs();
  routeListeners.forEach((l) => l());
}

/** Dev/preview helper: "#/calendar!lesson=12" opens a dialog on load (used for screenshots). */
export const hashAction = (): [string, number] | null => {
  const m = location.hash.match(/!(\w+)=(\d+)/);
  return m ? [m[1], Number(m[2])] : null;
};

export const useRoute = (): Route =>
  useSyncExternalStore((l) => (routeListeners.add(l), () => routeListeners.delete(l)), () => route);

// ---------- dialogs (a stack; the top one is shown) ----------

type Render = (close: () => void) => ReactNode;
let stack: { id: number; render: Render }[] = [];
let nextId = 1;
const dialogListeners = new Set<() => void>();
const emit = () => dialogListeners.forEach((l) => l());

export function openDialog(render: Render): void {
  stack = [...stack, { id: nextId++, render }];
  emit();
}

/** Closes the current dialog and opens another in its place. */
export function replaceDialog(render: Render): void {
  stack = [...stack.slice(0, -1), { id: nextId++, render }];
  emit();
}

export function closeAllDialogs(): void {
  stack = [];
  emit();
}

export function DialogRoot() {
  const s = useSyncExternalStore((l) => (dialogListeners.add(l), () => dialogListeners.delete(l)), () => stack);
  const top = s[s.length - 1];
  if (!top) return null;
  const close = () => {
    stack = stack.filter((d) => d.id !== top.id);
    emit();
  };
  return <Fragment key={top.id}>{top.render(close)}</Fragment>;
}

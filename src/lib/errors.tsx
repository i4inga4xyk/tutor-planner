import { Component, type ReactNode } from "react";
import { isTauri } from "./db";

/** Logs an error to the console and, in the desktop app, to errors.log in the app's data folder. */
export function reportError(error: unknown, where = ""): void {
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(where, e);
  if (!isTauri()) return;
  const message = `${where ? `[${where}] ` : ""}${e.message}\n${e.stack ?? ""}`;
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("log_error", { message })).catch(() => {});
}

export function installErrorLogging(): void {
  window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message, "window"));
  window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason, "promise"));
}

/** Instead of a blank window, show what went wrong and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportError(Object.assign(error, { stack: `${error.stack ?? ""}\n${info.componentStack ?? ""}` }), "render");
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{ padding: 32, maxWidth: 720, font: "14px system-ui, sans-serif" }}>
        <h2 style={{ marginTop: 0 }}>Something went wrong</h2>
        <p>Your data is safe. Please restart the view; if this keeps happening, send the file <b>errors.log</b> from the app's data folder to the developer.</p>
        <pre style={{ whiteSpace: "pre-wrap", background: "var(--subtle)", padding: 12, borderRadius: 8, fontSize: 12 }}>{error.message}</pre>
        <button className="btn pri" onClick={() => { location.hash = "#/"; location.reload(); }}>Restart view</button>
      </div>
    );
  }
}

import { useEffect, useState, type ReactNode } from "react";
import { initials, tint } from "../data/students";
import { Icon } from "./Icon";

export function Modal({ children, onClose, wide }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dlg ${wide ? "wide" : ""}`} role="dialog">{children}</div>
    </div>
  );
}

export function DialogHead({ title, onClose, children }: { title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="dlg-head">
      <h3>{title}</h3>
      {children}
      <button className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange }: {
  value: T; options: [T, string][]; onChange: (v: T) => void;
}) {
  return (
    <span className="seg">
      {options.map(([v, label]) => (
        <button key={v} className={v === value ? "on" : ""} onClick={() => onChange(v)} type="button">{label}</button>
      ))}
    </span>
  );
}

export function Chips<T extends string | number>({ value, options, onChange }: {
  value: T | null; options: [T, string][]; onChange: (v: T) => void;
}) {
  return (
    <div className="chips">
      {options.map(([v, label]) => (
        <button key={String(v)} type="button" className={`chip ${v === value ? "on" : ""}`} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

export function Avatar({ name, color, large }: { name: string; color: string; large?: boolean }) {
  return (
    <span className={`av ${large ? "lg" : ""}`} style={{ background: tint(color, 0.18), borderColor: color }}>
      {initials(name)}
    </span>
  );
}

export const Dot = ({ color, size = 9 }: { color: string; size?: number }) => (
  <span className="dot" style={{ background: color, width: size, height: size }} />
);

export function Pips({ count, max, due }: { count: number; max: number; due: boolean }) {
  const n = Math.max(max, 1);
  return (
    <span className={`pips ${due ? "due" : ""}`}>
      {Array.from({ length: n }, (_, i) => <i key={i} className={i < count ? "f" : ""} />)}
    </span>
  );
}

// ---------- clipboard + toast ----------

interface ToastMsg {
  text: string;
  action?: { label: string; run: () => void };
}
let toastSetter: ((t: ToastMsg | null) => void) | null = null;

export function Toaster() {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    toastSetter = setMsg;
    return () => { toastSetter = null; };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.action ? 6000 : 1800);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <div className="toast">
      {msg.text}
      {msg.action && (
        <button className="toast-act" onClick={() => { setMsg(null); msg.action!.run(); }}>{msg.action.label}</button>
      )}
    </div>
  );
}

export const toast = (text: string, action?: ToastMsg["action"]) => toastSetter?.({ text, action });

export async function copyText(text: string, message = "Copied"): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
  toast(message);
}

export function CopyButton({ text, label = "Copy", small, message }: { text: string; label?: string; small?: boolean; message?: string }) {
  return (
    <button type="button" className={`btn ${small ? "sm" : ""}`} onClick={() => copyText(text, message)} disabled={!text}>
      <Icon name="copy" size={small ? 12 : 14} />{label}
    </button>
  );
}

// ---------- switch ----------

export function Switch({ on, onChange, label, tone = "good", title }: {
  on: boolean;
  onChange: (on: boolean) => void;
  label?: ReactNode;
  tone?: "good" | "accent";
  title?: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} title={title}
      className={`switch ${tone} ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <span className="track"><span className="knob" /></span>
      {label && <span className="sw-label">{label}</span>}
    </button>
  );
}

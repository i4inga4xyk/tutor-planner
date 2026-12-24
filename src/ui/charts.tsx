import { useState, type ReactNode } from "react";

// Two small SVG charts. Colors: categorical slots 1–2 of the validated default palette
// (blue #257de0, orange #f47230). Every value is also reachable via a tooltip.

function useTooltip() {
  const [tip, setTip] = useState<{ x: number; y: number; text: ReactNode } | null>(null);
  const bind = (text: ReactNode) => ({
    onMouseMove: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, text }),
    onMouseLeave: () => setTip(null),
  });
  const node = tip && <div className="tooltip" style={{ left: tip.x + 14, top: tip.y - 34 }}>{tip.text}</div>;
  return { bind, node };
}

const topBar = (x: number, y: number, w: number, h: number, r = 4) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};
const rightBar = (x: number, y: number, w: number, h: number, r = 4) => {
  r = Math.min(r, w, h / 2);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
};

/** Round axis: a "nice" step (1/2/2.5/5 × 10^k) giving at most 5 intervals. */
function niceScale(v: number): { max: number; ticks: number[] } {
  if (v <= 0) v = 100;
  const raw = v / 5;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw)!;
  const max = Math.ceil(v / step) * step;
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) };
}

export interface GroupedDatum { label: string; a: number; b: number; tipLabel: string }

export function GroupedBars({ data, aName, bName, fmt }: { data: GroupedDatum[]; aName: string; bName: string; fmt: (v: number) => string }) {
  const { bind, node } = useTooltip();
  const W = 640, H = 260, l = 46, r = 6, t = 10, b = 22;
  const pw = W - l - r, ph = H - t - b;
  const { max, ticks } = niceScale(Math.max(...data.map((d) => Math.max(d.a, d.b)), 1));
  const y = (v: number) => t + ph - (v / max) * ph;
  const band = pw / data.length, bw = Math.min(16, band / 2 - 3);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${aName} and ${bName} by month`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={l} x2={W - r} y1={y(v)} y2={y(v)} style={{ stroke: v ? "var(--chart-grid)" : "var(--chart-axis)" }} />
            <text x={l - 6} y={y(v) + 3} textAnchor="end" className="ax">{fmt(v)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = l + band * i + band / 2;
          return (
            <g key={d.label}>
              {d.a > 0 && <path className="bar" d={topBar(cx - bw - 1, y(d.a), bw, y(0) - y(d.a))} fill="#257de0" {...bind(<><b>{fmt(d.a)}</b> {aName.toLowerCase()} · {d.tipLabel}</>)} />}
              {d.b > 0 && <path className="bar" d={topBar(cx + 1, y(d.b), bw, y(0) - y(d.b))} fill="#f47230" {...bind(<><b>{fmt(d.b)}</b> {bName.toLowerCase()} · {d.tipLabel}</>)} />}
              <text x={cx} y={H - 6} textAnchor="middle" className="ax">{d.label}</text>
            </g>
          );
        })}
      </svg>
      {node}
    </>
  );
}

export function HBars({ data, fmt }: { data: { label: string; value: number }[]; fmt: (v: number) => string }) {
  const { bind, node } = useTooltip();
  const W = 360, rowH = 28, lw = 110, bh = 14;
  const H = Math.max(rowH, data.length * rowH);
  const max = Math.max(...data.map((d) => d.value), 1);
  const maxW = W - lw - 64;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Earned by student">
        <line x1={lw} x2={lw} y1={0} y2={H} style={{ stroke: "var(--chart-axis)" }} />
        {data.map((d, i) => {
          const yy = i * rowH + rowH / 2, w = Math.max(2, (d.value / max) * maxW);
          return (
            <g key={d.label}>
              <text x={lw - 8} y={yy + 4} textAnchor="end" className="lb">{d.label.length > 16 ? d.label.slice(0, 15) + "…" : d.label}</text>
              <path className="bar" d={rightBar(lw, yy - bh / 2, w, bh)} fill="#257de0" {...bind(<><b>{fmt(d.value)}</b> · {d.label}</>)} />
              <text x={lw + w + 6} y={yy + 4} className="vl">{fmt(d.value)}</text>
            </g>
          );
        })}
      </svg>
      {node}
    </>
  );
}

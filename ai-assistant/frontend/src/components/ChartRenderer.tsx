export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'histogram';

export interface ChartPoint {
  label: string;
  value: number;
  x?: number;
  y?: number;
}

const PALETTE = ['#22d3ee', '#818cf8', '#34d399', '#f472b6', '#fbbf24', '#fb923c', '#a78bfa', '#38bdf8'];

export default function ChartRenderer({
  type,
  data,
  title,
  xLabel,
  yLabel,
}: {
  type: ChartType;
  data: ChartPoint[];
  title?: string;
  xLabel?: string;
  yLabel?: string;
}) {
  if (!data || data.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
        No numeric data available for this chart selection.
      </div>
    );
  }

  const w = 640;
  const h = 260;
  const pad = { top: 24, right: 24, bottom: 44, left: 52 };
  const iw = w - pad.left - pad.right;
  const ih = h - pad.top - pad.bottom;

  if (type === 'pie') {
    const total = data.reduce((s, d) => s + Math.max(0, d.value), 0) || 1;
    let angle = -Math.PI / 2;
    const cx = 135;
    const cy = 125;
    const r = 90;
    const slices = data.slice(0, 8).map((d, i) => {
      const frac = Math.max(0, d.value) / total;
      const start = angle;
      const end = angle + frac * Math.PI * 2;
      angle = end;
      const x1 = cx + r * Math.cos(start);
      const y1 = cy + r * Math.sin(start);
      const x2 = cx + r * Math.cos(end);
      const y2 = cy + r * Math.sin(end);
      const large = frac > 0.5 ? 1 : 0;
      const path = frac >= 0.999
        ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
      return { path, color: PALETTE[i % PALETTE.length], label: d.label, value: d.value, pct: Math.round(frac * 100) };
    });

    return (
      <div className="space-y-2">
        {title && <div className="text-xs font-semibold text-zinc-300">{title}</div>}
        <div className="flex flex-wrap items-center gap-6">
          <svg viewBox="0 0 270 250" className="w-60 h-56 shrink-0">
            {slices.map((s, i) => (
              <path key={i} d={s.path} fill={s.color} opacity={0.9}>
                <title>{`${s.label}: ${s.value} (${s.pct}%)`}</title>
              </path>
            ))}
          </svg>
          <div className="space-y-1.5 text-xs">
            {slices.map((s, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                <span className="text-zinc-300 truncate max-w-[160px]">{s.label}</span>
                <span className="font-mono text-zinc-400">{s.value} ({s.pct}%)</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (type === 'scatter') {
    const pts = data.filter((d) => Number.isFinite(d.x) && Number.isFinite(d.y));
    const xs = pts.map((d) => d.x as number);
    const ys = pts.map((d) => d.y as number);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const sx = (v: number) => pad.left + ((v - minX) / (maxX - minX || 1)) * iw;
    const sy = (v: number) => pad.top + ih - ((v - minY) / (maxY - minY || 1)) * ih;

    return (
      <div className="space-y-2">
        {title && <div className="text-xs font-semibold text-zinc-300">{title}</div>}
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto">
          <line x1={pad.left} y1={pad.top} x2={pad.left} y2={pad.top + ih} stroke="#3f3f46" />
          <line x1={pad.left} y1={pad.top + ih} x2={pad.left + iw} y2={pad.top + ih} stroke="#3f3f46" />
          {pts.map((p, i) => (
            <circle key={i} cx={sx(p.x as number)} cy={sy(p.y as number)} r={4.5} fill="#22d3ee" opacity={0.85}>
              <title>{`(${p.x}, ${p.y})`}</title>
            </circle>
          ))}
          <text x={pad.left + iw / 2} y={h - 8} fill="#a1a1aa" fontSize={11} textAnchor="middle">{xLabel || 'X'}</text>
          <text x={14} y={pad.top + ih / 2} fill="#a1a1aa" fontSize={11} textAnchor="middle" transform={`rotate(-90 14 ${pad.top + ih / 2})`}>{yLabel || 'Y'}</text>
        </svg>
      </div>
    );
  }

  // Bar, Histogram, Line, Area
  const vals = data.map((d) => d.value);
  const maxVal = Math.max(...vals, 1);
  const minVal = Math.min(...vals, 0);
  const range = maxVal - minVal || 1;
  const sy = (v: number) => pad.top + ih - ((v - minVal) / range) * ih;
  const stepX = iw / Math.max(1, data.length);
  const linePath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${pad.left + i * stepX + stepX / 2} ${sy(d.value)}`)
    .join(' ');
  const areaPath = `${linePath} L ${pad.left + (data.length - 1) * stepX + stepX / 2} ${pad.top + ih} L ${pad.left + stepX / 2} ${pad.top + ih} Z`;

  return (
    <div className="space-y-2">
      {title && <div className="text-xs font-semibold text-zinc-300">{title}</div>}
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = pad.top + ih - t * ih;
          const v = Number((minVal + t * range).toFixed(1));
          return (
            <g key={t}>
              <line x1={pad.left} y1={y} x2={pad.left + iw} y2={y} stroke="#27272a" strokeDasharray="3 3" />
              <text x={pad.left - 8} y={y + 4} fill="#71717a" fontSize={10} textAnchor="end">{v}</text>
            </g>
          );
        })}

        {(type === 'bar' || type === 'histogram') && data.map((d, i) => {
          const bw = type === 'histogram' ? Math.max(6, stepX - 2) : Math.max(6, stepX * 0.65);
          const x = pad.left + i * stepX + (stepX - bw) / 2;
          const y = sy(Math.max(0, d.value));
          const bh = Math.max(1, pad.top + ih - y);
          return (
            <rect key={i} x={x} y={y} width={bw} height={bh} rx={type === 'histogram' ? 1 : 4} fill={PALETTE[type === 'histogram' ? 1 : i % PALETTE.length]} opacity={0.9}>
              <title>{`${d.label}: ${d.value}`}</title>
            </rect>
          );
        })}

        {type === 'area' && <path d={areaPath} fill="#22d3ee" opacity={0.22} />}
        {(type === 'line' || type === 'area') && (
          <>
            <path d={linePath} fill="none" stroke="#22d3ee" strokeWidth={2.5} />
            {data.map((d, i) => (
              <circle key={i} cx={pad.left + i * stepX + stepX / 2} cy={sy(d.value)} r={3.5} fill="#22d3ee">
                <title>{`${d.label}: ${d.value}`}</title>
              </circle>
            ))}
          </>
        )}

        {data.map((d, i) => {
          if (data.length > 12 && i % Math.ceil(data.length / 8) !== 0) return null;
          return (
            <text key={i} x={pad.left + i * stepX + stepX / 2} y={h - 20} fill="#a1a1aa" fontSize={9.5} textAnchor="middle">
              {String(d.label).slice(0, 10)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

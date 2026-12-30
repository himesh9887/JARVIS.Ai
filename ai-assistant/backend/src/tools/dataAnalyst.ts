export interface HistogramBin {
  label: string;
  count: number;
}

export interface ColumnProfile {
  name: string;
  type: 'numeric' | 'categorical';
  missing: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  sum?: number;
  q1?: number;
  q3?: number;
  trendSlope?: number;
  histogram?: HistogramBin[];
  uniqueCount?: number;
  topValues?: Array<{ value: string; count: number }>;
}

export interface CorrelationPair {
  colA: string;
  colB: string;
  r: number;
}

export interface DatasetAnalysis {
  rowCount: number;
  columnCount: number;
  duplicateRows: number;
  totalMissing: number;
  columns: ColumnProfile[];
  correlations: CorrelationPair[];
  sampleRows: Array<Record<string, string>>;
  numericRows: Array<Record<string, number | string>>;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function isMissingVal(v: string): boolean {
  const low = v.trim().toLowerCase();
  return low === '' || low === 'null' || low === 'na' || low === 'n/a' || low === 'nan' || low === 'undefined';
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return Number((sorted[base] + rest * ((sorted[base + 1] ?? sorted[base]) - sorted[base])).toFixed(2));
}

function buildHistogram(nums: number[], bins = 6): HistogramBin[] {
  if (nums.length === 0) return [];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) return [{ label: String(min), count: nums.length }];
  const width = (max - min) / bins;
  const counts = Array(bins).fill(0);
  for (const n of nums) {
    const idx = Math.min(bins - 1, Math.floor((n - min) / width));
    counts[idx]++;
  }
  return counts.map((count, i) => {
    const lo = Number((min + i * width).toFixed(1));
    const hi = Number((min + (i + 1) * width).toFixed(1));
    return { label: `${lo}-${hi}`, count };
  });
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den === 0 ? 0 : Number((num / den).toFixed(3));
}

function linearSlope(nums: number[]): number {
  const n = nums.length;
  if (n < 2) return 0;
  const meanX = (n - 1) / 2;
  const meanY = nums.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (nums[i] - meanY);
    den += (i - meanX) * (i - meanX);
  }
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}

export function parseCsvRows(csvText: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]).map((h, i) => h || `col_${i + 1}`);
  const rows = lines.slice(1).map((line) => {
    const vals = parseCsvLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? '';
    });
    return obj;
  });
  return { headers, rows };
}

export function analyzeRows(headers: string[], rows: Array<Record<string, string>>): DatasetAnalysis {
  const seen = new Set<string>();
  let duplicateRows = 0;
  for (const r of rows) {
    const key = headers.map((h) => r[h] ?? '').join('\u0001');
    if (seen.has(key)) duplicateRows++;
    else seen.add(key);
  }

  let totalMissing = 0;
  const numericSeries = new Map<string, Array<number | null>>();

  const columns: ColumnProfile[] = headers.map((name) => {
    const vals = rows.map((r) => (r[name] ?? '').trim());
    const missing = vals.filter(isMissingVal).length;
    totalMissing += missing;
    const nonEmpty = vals.filter((v) => !isMissingVal(v));
    const nums = nonEmpty.map((v) => Number(v.replace(/,/g, ''))).filter((n) => Number.isFinite(n));

    if (nonEmpty.length > 0 && nums.length / nonEmpty.length >= 0.8) {
      const sorted = [...nums].sort((a, b) => a - b);
      const sum = nums.reduce((a, b) => a + b, 0);
      const mean = sum / nums.length;
      const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
      numericSeries.set(
        name,
        vals.map((v) => {
          if (isMissingVal(v)) return null;
          const n = Number(v.replace(/,/g, ''));
          return Number.isFinite(n) ? n : null;
        })
      );
      return {
        name,
        type: 'numeric',
        missing,
        min: sorted[0],
        max: sorted[sorted.length - 1],
        sum: Number(sum.toFixed(2)),
        mean: Number(mean.toFixed(2)),
        median: quantile(sorted, 0.5),
        q1: quantile(sorted, 0.25),
        q3: quantile(sorted, 0.75),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
        trendSlope: linearSlope(nums),
        histogram: buildHistogram(nums, Math.min(6, Math.max(3, Math.round(Math.sqrt(nums.length))))),
      };
    }

    const freq = new Map<string, number>();
    for (const v of nonEmpty) freq.set(v, (freq.get(v) || 0) + 1);
    const topValues = [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([value, count]) => ({ value, count }));

    return { name, type: 'categorical', missing, uniqueCount: freq.size, topValues };
  });

  // Pairwise correlations for numeric columns
  const numCols = [...numericSeries.keys()].slice(0, 6);
  const correlations: CorrelationPair[] = [];
  for (let i = 0; i < numCols.length; i++) {
    for (let j = i + 1; j < numCols.length; j++) {
      const a = numericSeries.get(numCols[i])!;
      const b = numericSeries.get(numCols[j])!;
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k < rows.length; k++) {
        if (a[k] !== null && b[k] !== null) {
          xs.push(a[k]!);
          ys.push(b[k]!);
        }
      }
      if (xs.length >= 2) {
        correlations.push({ colA: numCols[i], colB: numCols[j], r: pearsonCorrelation(xs, ys) });
      }
    }
  }

  // Build up to 80 chart-ready rows preserving numeric values
  const numericRows = rows.slice(0, 80).map((r) => {
    const out: Record<string, number | string> = {};
    for (const h of headers) {
      const raw = (r[h] ?? '').trim();
      if (numericSeries.has(h) && !isMissingVal(raw)) {
        const n = Number(raw.replace(/,/g, ''));
        out[h] = Number.isFinite(n) ? n : raw;
      } else {
        out[h] = raw;
      }
    }
    return out;
  });

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    duplicateRows,
    totalMissing,
    columns,
    correlations,
    sampleRows: rows.slice(0, 8),
    numericRows,
  };
}

export function analyzeCsv(csvText: string): DatasetAnalysis {
  const { headers, rows } = parseCsvRows(csvText);
  return analyzeRows(headers, rows);
}

export function analyzeJsonDataset(jsonText: string): DatasetAnalysis | null {
  try {
    const parsed = JSON.parse(jsonText);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : null;
    if (!arr || arr.length === 0 || typeof arr[0] !== 'object' || arr[0] === null) return null;
    const headerSet = new Set<string>();
    for (const item of arr.slice(0, 200)) {
      if (item && typeof item === 'object') Object.keys(item).forEach((k) => headerSet.add(k));
    }
    const headers = [...headerSet];
    const rows = arr.map((item: any) => {
      const obj: Record<string, string> = {};
      for (const h of headers) obj[h] = item?.[h] === null || item?.[h] === undefined ? '' : String(item[h]);
      return obj;
    });
    return analyzeRows(headers, rows);
  } catch {
    return null;
  }
}

function escapeCsvCell(val: string): string {
  if (/[",\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
  return val;
}

export function cleanCsvDataset(
  csvText: string,
  options: { dropDuplicates?: boolean; fillMissing?: 'none' | 'median_or_mode' | 'drop_rows' } = {}
): { cleanedCsv: string; stats: { originalRows: number; cleanedRows: number; removedDuplicates: number; filledCells: number; droppedMissingRows: number } } {
  const { headers, rows } = parseCsvRows(csvText);
  const analysis = analyzeRows(headers, rows);
  const dropDupes = options.dropDuplicates !== false;
  const fillMode = options.fillMissing ?? 'median_or_mode';

  const fillValues = new Map<string, string>();
  for (const col of analysis.columns) {
    if (col.type === 'numeric' && col.median !== undefined) {
      fillValues.set(col.name, String(col.median));
    } else if (col.topValues && col.topValues.length > 0) {
      fillValues.set(col.name, col.topValues[0].value);
    }
  }

  const seen = new Set<string>();
  let removedDuplicates = 0;
  let filledCells = 0;
  let droppedMissingRows = 0;
  const cleanedRows: Array<Record<string, string>> = [];

  for (const rawRow of rows) {
    const row: Record<string, string> = {};
    let hasMissing = false;
    for (const h of headers) {
      const v = (rawRow[h] ?? '').trim();
      if (isMissingVal(v)) {
        hasMissing = true;
        if (fillMode === 'median_or_mode' && fillValues.has(h)) {
          row[h] = fillValues.get(h)!;
          filledCells++;
        } else {
          row[h] = '';
        }
      } else {
        row[h] = v;
      }
    }

    if (fillMode === 'drop_rows' && hasMissing) {
      droppedMissingRows++;
      continue;
    }

    if (dropDupes) {
      const key = headers.map((h) => row[h]).join('\u0001');
      if (seen.has(key)) {
        removedDuplicates++;
        continue;
      }
      seen.add(key);
    }
    cleanedRows.push(row);
  }

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...cleanedRows.map((r) => headers.map((h) => escapeCsvCell(r[h] ?? '')).join(',')),
  ];

  return {
    cleanedCsv: lines.join('\n'),
    stats: {
      originalRows: rows.length,
      cleanedRows: cleanedRows.length,
      removedDuplicates,
      filledCells,
      droppedMissingRows,
    },
  };
}

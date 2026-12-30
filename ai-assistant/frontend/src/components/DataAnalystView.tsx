import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Upload, Sparkles, Download, Loader2, Trash2 } from 'lucide-react';
import { api, streamChat } from '../services/api';
import ChartRenderer, { type ChartPoint, type ChartType } from './ChartRenderer';
import MarkdownBlock from './MarkdownBlock';
import type { UploadedFile } from '../types';

export default function DataAnalystView({ providerId, modelName }: { providerId?: string; modelName?: string }) {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [chartType, setChartType] = useState<ChartType>('bar');
  const [selectedCol, setSelectedCol] = useState('');
  const [scatterY, setScatterY] = useState('');
  const [uploading, setUploading] = useState(false);
  const [cleaningMsg, setCleaningMsg] = useState('');
  const [cleanedCsv, setCleanedCsv] = useState('');
  const [cleanedName, setCleanedName] = useState('');
  const [question, setQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [asking, setAsking] = useState(false);

  async function load() {
    const r = await api.files();
    const datasets = (r.files || []).filter((f: UploadedFile) => f.analysis?.columns && Array.isArray(f.analysis.columns));
    setFiles(datasets);
    if (!selectedId && datasets[0]) {
      setSelectedId(datasets[0].id);
      setSelectedCol(datasets[0].analysis.columns[0]?.name || '');
    }
  }

  useEffect(() => { load(); }, []);

  const activeFile = useMemo(() => files.find((f) => f.id === selectedId) || null, [files, selectedId]);
  const analysis = activeFile?.analysis;
  const numericCols = (analysis?.columns || []).filter((c: any) => c.type === 'numeric');
  const activeColObj = (analysis?.columns || []).find((c: any) => c.name === selectedCol) || analysis?.columns?.[0];

  const chartData: ChartPoint[] = useMemo(() => {
    if (!analysis || !activeColObj) return [];
    if (chartType === 'histogram' && activeColObj.histogram) {
      return activeColObj.histogram.map((b: any) => ({ label: b.label, value: b.count }));
    }
    if (chartType === 'scatter') {
      const yCol = scatterY || numericCols[1]?.name || numericCols[0]?.name;
      const rows = analysis.numericRows || [];
      return rows
        .map((r: any, i: number) => ({ label: `#${i + 1}`, value: Number(r[yCol] || 0), x: Number(r[activeColObj.name]), y: Number(r[yCol]) }))
        .filter((p: any) => Number.isFinite(p.x) && Number.isFinite(p.y));
    }
    if (activeColObj.type === 'categorical' && activeColObj.topValues) {
      return activeColObj.topValues.map((tv: any) => ({ label: tv.value, value: tv.count }));
    }
    // numeric bar / line / area / pie from real numericRows
    const labelCol = analysis.columns.find((c: any) => c.type === 'categorical')?.name;
    return (analysis.numericRows || []).slice(0, 24).map((r: any, i: number) => ({
      label: labelCol ? String(r[labelCol] || i + 1) : `#${i + 1}`,
      value: Number(r[activeColObj.name] || 0),
    }));
  }, [analysis, activeColObj, chartType, scatterY, numericCols]);

  async function onUpload(file?: File) {
    if (!file) return;
    setUploading(true);
    try {
      const r = await api.uploadFile(file);
      await load();
      setSelectedId(r.file.id);
      setSelectedCol(r.file.analysis?.columns?.[0]?.name || '');
    } finally {
      setUploading(false);
    }
  }

  async function cleanDataset() {
    if (!activeFile) return;
    const r = await api.cleanFile(activeFile.id, { dropDuplicates: true, fillMissing: 'median_or_mode' });
    setCleanedCsv(r.cleanedCsv);
    setCleanedName(r.filename);
    setCleaningMsg(`Cleaned: ${r.stats.originalRows} → ${r.stats.cleanedRows} rows (removed ${r.stats.removedDuplicates} duplicates, filled ${r.stats.filledCells} missing cells).`);
  }

  function downloadCleaned() {
    if (!cleanedCsv) return;
    const blob = new Blob([cleanedCsv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanedName || 'cleaned-dataset.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function askData() {
    if (!question.trim() || !activeFile) return;
    setAsking(true);
    setAiAnswer('');
    await streamChat(
      {
        content: `Analyze this dataset strictly using the real computed statistics below (do NOT invent numbers).\nQuestion: ${question.trim()}`,
        providerId,
        modelName,
        personalityId: 'data_analyst',
        attachmentIds: [activeFile.id],
      },
      {
        onToken: (t) => setAiAnswer((prev) => prev + t),
        onError: (err) => setAiAnswer(`⚠️ ${err}`),
      }
    );
    setAsking(false);
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><BarChart3 className="w-5 h-5 text-cyan-400" /> AI Data Analyst</h2>
          <p className="text-xs text-zinc-400">Real statistical calculations, correlations, dataset cleaning, and 6 interactive SVG charts.</p>
        </div>
        <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-4 py-2.5">
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload CSV / JSON
          <input type="file" accept=".csv,.json" className="hidden" onChange={(e) => onUpload(e.target.files?.[0])} />
        </label>
      </div>

      {files.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 p-10 text-center text-sm text-zinc-500">
          Upload a CSV or JSON array dataset to run automatic profiling, cleaning, and visualizations.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select value={selectedId} onChange={(e) => { setSelectedId(e.target.value); setCleanedCsv(''); setCleaningMsg(''); }} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs">
              {files.map((f) => <option key={f.id} value={f.id}>{f.original_name}</option>)}
            </select>
            {activeFile && (
              <>
                <button onClick={cleanDataset} className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs px-3 py-2 hover:bg-emerald-500/20">
                  Clean Dataset (Dedupe + Fill Missing)
                </button>
                {cleanedCsv && (
                  <button onClick={downloadCleaned} className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 text-zinc-950 font-semibold text-xs px-3 py-2">
                    <Download className="w-3.5 h-3.5" /> Download Cleaned CSV
                  </button>
                )}
                <button onClick={async () => { await api.deleteFile(activeFile.id); setSelectedId(''); load(); }} className="p-2 text-zinc-500 hover:text-red-400" title="Delete dataset">
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
          {cleaningMsg && <div className="text-xs text-emerald-300">{cleaningMsg}</div>}

          {analysis && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: 'Rows', value: analysis.rowCount },
                  { label: 'Columns', value: analysis.columnCount },
                  { label: 'Missing Cells', value: analysis.totalMissing ?? 0 },
                  { label: 'Duplicate Rows', value: analysis.duplicateRows ?? 0 },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5">
                    <div className="text-[11px] text-zinc-400">{k.label}</div>
                    <div className="text-xl font-bold font-mono">{k.value}</div>
                  </div>
                ))}
              </div>

              {/* Charts */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(['bar', 'line', 'area', 'pie', 'scatter', 'histogram'] as ChartType[]).map((t) => (
                    <button
                      key={t}
                      onClick={() => setChartType(t)}
                      className={`px-3 py-1 rounded-lg border capitalize ${chartType === t ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300' : 'border-zinc-700 text-zinc-400'}`}
                    >
                      {t}
                    </button>
                  ))}
                  <select value={activeColObj?.name || ''} onChange={(e) => setSelectedCol(e.target.value)} className="ml-auto rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1">
                    {analysis.columns.map((c: any) => <option key={c.name} value={c.name}>{c.name} ({c.type})</option>)}
                  </select>
                  {chartType === 'scatter' && numericCols.length > 1 && (
                    <select value={scatterY || numericCols[1]?.name} onChange={(e) => setScatterY(e.target.value)} className="rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1">
                      {numericCols.map((c: any) => <option key={c.name} value={c.name}>Y: {c.name}</option>)}
                    </select>
                  )}
                </div>
                <ChartRenderer type={chartType} data={chartData} title={`${chartType.toUpperCase()} — ${activeColObj?.name || ''}`} xLabel={activeColObj?.name} yLabel={scatterY || numericCols[1]?.name} />
              </div>

              {/* Column Statistics Table */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 overflow-x-auto">
                <div className="text-xs font-semibold mb-2">Statistical Profile (Exact Calculations)</div>
                <table className="w-full text-xs">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="text-left p-2">Column</th>
                      <th className="text-left p-2">Type</th>
                      <th className="text-left p-2">Missing</th>
                      <th className="text-left p-2">Min / Max</th>
                      <th className="text-left p-2">Mean / Median / StdDev</th>
                      <th className="text-left p-2">Sum / Q1–Q3</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.columns.map((c: any) => (
                      <tr key={c.name} className="border-b border-zinc-800/40">
                        <td className="p-2 font-medium">{c.name}</td>
                        <td className="p-2 font-mono text-zinc-400">{c.type}</td>
                        <td className="p-2 font-mono">{c.missing}</td>
                        <td className="p-2 font-mono">{c.type === 'numeric' ? `${c.min} / ${c.max}` : `${c.uniqueCount} unique`}</td>
                        <td className="p-2 font-mono">{c.type === 'numeric' ? `${c.mean} / ${c.median ?? '-'} / ${c.stdDev ?? '-'}` : (c.topValues?.[0]?.value || '-')}</td>
                        <td className="p-2 font-mono">{c.type === 'numeric' ? `${c.sum ?? '-'} / ${c.q1 ?? '-'}–${c.q3 ?? '-'}` : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Correlations */}
              {analysis.correlations && analysis.correlations.length > 0 && (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
                  <div className="text-xs font-semibold mb-2">Pearson Correlations</div>
                  <div className="flex flex-wrap gap-2">
                    {analysis.correlations.map((cp: any, i: number) => (
                      <span key={i} className="text-xs font-mono px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800">
                        {cp.colA} ↔ {cp.colB}: <span className={Math.abs(cp.r) > 0.6 ? 'text-cyan-400' : 'text-zinc-300'}>r = {cp.r}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Natural Language Q&A */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
                <div className="text-xs font-semibold flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-cyan-400" /> Ask about this dataset</div>
                <div className="flex gap-2">
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && askData()}
                    placeholder="e.g. What are the top insights, outliers, and business recommendations?"
                    className="flex-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs"
                  />
                  <button onClick={askData} disabled={asking} className="rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-4 py-2">
                    {asking ? 'Analyzing...' : 'Ask AI'}
                  </button>
                </div>
                {aiAnswer && <div className="text-sm pt-2 border-t border-zinc-800"><MarkdownBlock content={aiAnswer} /></div>}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

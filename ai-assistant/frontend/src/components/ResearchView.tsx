import { useState } from 'react';
import { Globe, Search, ExternalLink, Loader2, FileText } from 'lucide-react';
import { api, streamChat } from '../services/api';
import MarkdownBlock from './MarkdownBlock';

export default function ResearchView({ providerId, modelName }: { providerId?: string; modelName?: string }) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Array<{ title: string; url: string; snippet: string; domain?: string }>>([]);
  const [inspectingUrl, setInspectingUrl] = useState<string | null>(null);
  const [pagePreview, setPagePreview] = useState<{ url: string; title: string; text: string; publishedHint: string | null } | null>(null);
  const [report, setReport] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  async function runResearch() {
    if (!query.trim()) return;
    setSearching(true);
    setError('');
    setReport('');
    setResults([]);
    setPagePreview(null);
    setStatus('Searching live web sources...');

    try {
      const r = await api.search(query.trim(), 6);
      setResults(r.citations || []);
      if (!r.citations || r.citations.length === 0) {
        setStatus('');
        setError('No live search results were returned right now (DuckDuckGo may be unreachable or rate-limited). No results were fabricated.');
        setSearching(false);
        return;
      }

      setStatus(`Found ${r.citations.length} real sources. Synthesizing research report...`);
      await streamChat(
        {
          content: `Create a detailed, well-structured research report answering: "${query.trim()}". Compare the sources, highlight what is current vs potentially outdated, and include clickable Markdown citations.`,
          providerId,
          modelName,
          personalityId: 'research',
          webSearch: true,
        },
        {
          onToken: (t) => setReport((p) => p + t),
          onError: (e) => setError(e),
        }
      );
      setStatus('');
    } catch (e: any) {
      setError(e?.message || 'Research failed');
      setStatus('');
    } finally {
      setSearching(false);
    }
  }

  async function inspect(url: string) {
    setInspectingUrl(url);
    setError('');
    try {
      const p = await api.fetchPage(url);
      setPagePreview(p);
    } catch (e: any) {
      setError(`Could not inspect URL: ${e?.message}`);
    } finally {
      setInspectingUrl(null);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-5 md:p-8 space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2"><Globe className="w-5 h-5 text-cyan-400" /> Internet Research Lab</h2>
        <p className="text-xs text-zinc-400">Real DuckDuckGo live search, SSRF-safe webpage reading, source citations, and AI comparison reports. Zero fabricated links.</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && runResearch()}
          placeholder="Research a topic, product, latest news, or technical comparison..."
          className="flex-1 rounded-xl bg-zinc-900 border border-zinc-800 px-4 py-2.5 text-sm outline-none focus:border-cyan-500"
        />
        <button onClick={runResearch} disabled={searching} className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs px-5 py-2.5 disabled:opacity-60">
          {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Research
        </button>
      </div>

      {status && <div className="text-xs font-mono text-cyan-400">{status}</div>}
      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs px-4 py-3">{error}</div>}

      {results.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Live Sources ({results.length})</div>
          <div className="grid md:grid-cols-2 gap-3">
            {results.map((c, i) => (
              <div key={c.url} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-cyan-300 hover:underline flex items-center gap-1">
                    [{i + 1}] {c.title} <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
                <div className="text-[11px] font-mono text-zinc-500 truncate">{c.domain || c.url}</div>
                <p className="text-xs text-zinc-400 line-clamp-2">{c.snippet}</p>
                <button
                  onClick={() => inspect(c.url)}
                  disabled={inspectingUrl === c.url}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 pt-1"
                >
                  {inspectingUrl === c.url ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />} Inspect page text
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {pagePreview && (
        <div className="rounded-2xl border border-indigo-500/30 bg-zinc-900/80 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-xs">{pagePreview.title}</div>
            {pagePreview.publishedHint && <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">Date hint: {pagePreview.publishedHint}</span>}
          </div>
          <p className="text-xs text-zinc-300 max-h-48 overflow-y-auto whitespace-pre-wrap">{pagePreview.text}</p>
        </div>
      )}

      {report && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 text-sm">
          <MarkdownBlock content={report} />
        </div>
      )}
    </div>
  );
}

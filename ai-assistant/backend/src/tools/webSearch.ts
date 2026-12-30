export interface SearchCitation {
  title: string;
  url: string;
  snippet: string;
  domain?: string;
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  publishedHint: string | null;
  status: number;
  error?: string;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim();
  if (h === 'localhost' || h.endsWith('.local') || h === '0.0.0.0' || h === '[::1]') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

/**
 * Live web search via DuckDuckGo HTML results.
 * Never fabricates citations — returns [] honestly if unreachable.
 */
export async function searchWeb(query: string, limit = 6): Promise<SearchCitation[]> {
  const clean = query.trim();
  if (!clean) return [];

  try {
    const resp = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(clean)}`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!resp.ok) return [];
    const html = await resp.text();
    const results: SearchCitation[] = [];

    const linkRe = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snipRe = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippets: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = snipRe.exec(html)) !== null) {
      snippets.push(sm[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    }

    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = linkRe.exec(html)) !== null && results.length < limit) {
      let url = m[1].replace(/&amp;/g, '&');
      const uddg = url.match(/[?&]uddg=([^&]+)/);
      if (uddg) url = decodeURIComponent(uddg[1]);
      const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (url.startsWith('http') && title) {
        let domain = '';
        try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
        results.push({ title, url, snippet: snippets[idx] || '', domain });
      }
      idx++;
    }
    if (results.length > 0) return results;
  } catch { /* fallback below */ }

  // Fallback: Wikipedia Opensearch API (reliable from cloud datacenters when DuckDuckGo HTML rate-limits)
  try {
    const wikiResp = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(clean)}&limit=${limit}&namespace=0&format=json`,
      { headers: { 'User-Agent': 'AURA-AI/1.0' }, signal: AbortSignal.timeout(4500) }
    );
    if (wikiResp.ok) {
      const data = (await wikiResp.json()) as [string, string[], string[], string[]];
      const titles = data?.[1] || [];
      const descs = data?.[2] || [];
      const urls = data?.[3] || [];
      const out: SearchCitation[] = [];
      for (let i = 0; i < titles.length && out.length < limit; i++) {
        if (urls[i] && titles[i]) {
          out.push({ title: titles[i], url: urls[i], snippet: descs[i] || '', domain: 'wikipedia.org' });
        }
      }
      return out;
    }
  } catch { /* ignore */ }
  return [];
}

/**
 * Safely fetches a public web page (SSRF-protected) and extracts readable text.
 */
export async function fetchWebPage(rawUrl: string, maxChars = 6000): Promise<FetchedPage> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { url: rawUrl, title: '', text: '', publishedHint: null, status: 400, error: 'Invalid URL' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { url: rawUrl, title: '', text: '', publishedHint: null, status: 400, error: 'Only http/https URLs are allowed' };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { url: rawUrl, title: '', text: '', publishedHint: null, status: 403, error: 'Private or local addresses are blocked for security' };
  }

  try {
    const resp = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AURA-AI/1.0)', Accept: 'text/html,text/plain' },
      signal: AbortSignal.timeout(10000),
      redirect: 'follow',
    });
    if (!resp.ok) {
      return { url: parsed.toString(), title: '', text: '', publishedHint: null, status: resp.status, error: `HTTP ${resp.status}` };
    }
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('text') && !ct.includes('json') && !ct.includes('xml')) {
      return { url: parsed.toString(), title: '', text: '', publishedHint: null, status: resp.status, error: `Unsupported content type: ${ct}` };
    }
    const html = await resp.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : parsed.hostname;
    const dateMatch = html.match(/(20\d{2}-\d{2}-\d{2})|((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+20\d{2})/i);
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
      .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxChars);

    return {
      url: parsed.toString(),
      title,
      text,
      publishedHint: dateMatch ? dateMatch[0] : null,
      status: resp.status,
    };
  } catch (err: any) {
    return { url: parsed.toString(), title: '', text: '', publishedHint: null, status: 502, error: err?.message || 'Failed to fetch URL' };
  }
}

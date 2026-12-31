export interface YouTubeVideoResult {
  videoId: string;
  title: string;
  channel: string;
  url: string;
  embedUrl: string;
}

async function isEmbeddable(videoId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { signal: AbortSignal.timeout(2500) }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function searchYouTubePlaylist(query: string, limit = 10): Promise<YouTubeVideoResult[]> {
  const clean = query.trim();
  if (!clean) return [];

  try {
    const resp = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      }
    );
    if (!resp.ok) return [];
    const html = await resp.text();

    const candidates: YouTubeVideoResult[] = [];
    const seenIds = new Set<string>();
    const dataMatch = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (dataMatch) {
      try {
        const json = JSON.parse(dataMatch[1]);
        const sections = json?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        for (const sec of sections) {
          const items = sec?.itemSectionRenderer?.contents || [];
          for (const it of items) {
            const vr = it?.videoRenderer;
            if (vr?.videoId && /^[a-zA-Z0-9_-]{11}$/.test(vr.videoId) && !seenIds.has(vr.videoId)) {
              seenIds.add(vr.videoId);
              const title = (vr?.title?.runs || []).map((r: any) => r.text).join('') || clean;
              const channel = (vr?.ownerText?.runs || []).map((r: any) => r.text).join('') || 'YouTube';
              candidates.push({
                videoId: vr.videoId,
                title,
                channel,
                url: `https://www.youtube.com/watch?v=${vr.videoId}&autoplay=1`,
                embedUrl: `https://www.youtube.com/embed/${vr.videoId}?autoplay=1&rel=0&enablejsapi=1`,
              });
              if (candidates.length >= limit + 4) break;
            }
          }
          if (candidates.length >= limit + 4) break;
        }
      } catch {
        // fall through to regex fallback
      }
    }

    if (candidates.length > 0) {
      const checks = await Promise.all(candidates.map((c) => isEmbeddable(c.videoId)));
      const embeddable = candidates.filter((_, idx) => checks[idx]).slice(0, limit);
      return embeddable.length > 0 ? embeddable : candidates.slice(0, limit);
    }

    const vidMatch = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
    if (vidMatch) {
      const videoId = vidMatch[1];
      return [{
        videoId,
        title: clean,
        channel: 'YouTube',
        url: `https://www.youtube.com/watch?v=${videoId}&autoplay=1`,
        embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&enablejsapi=1`,
      }];
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Finds the real top embeddable YouTube video matching a song/show/topic query (no API key needed).
 * Checks top candidates in parallel so the mini player won't hit "embedding disabled" errors.
 */
export async function searchTopYouTubeVideo(query: string): Promise<YouTubeVideoResult | null> {
  const list = await searchYouTubePlaylist(query, 6);
  return list[0] || null;
}

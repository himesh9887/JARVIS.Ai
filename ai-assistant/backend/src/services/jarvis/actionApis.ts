import { env } from '../../config/env.js';

export async function listGitHubRepos(tokenOverride?: string): Promise<Array<{ fullName: string; url: string; private: boolean; updatedAt: string }>> {
  const token = (tokenOverride || env.githubToken || '').trim();
  if (!token) throw new Error('GITHUB_TOKEN is not configured in backend/.env.');
  const resp = await fetch('https://api.github.com/user/repos?sort=updated&per_page=10', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AURA-JARVIS',
    },
    signal: AbortSignal.timeout(8000),
  });
  const data = (await resp.json()) as any;
  if (!resp.ok) throw new Error(data?.message || `GitHub HTTP ${resp.status}`);
  return (Array.isArray(data) ? data : []).map((r: any) => ({
    fullName: String(r.full_name || ''),
    url: String(r.html_url || ''),
    private: Boolean(r.private),
    updatedAt: String(r.updated_at || ''),
  }));
}

export async function pushFileToGitHub(opts: {
  owner: string;
  repo: string;
  filePath: string;
  content: string;
  message: string;
  branch?: string;
  tokenOverride?: string;
}): Promise<{ ok: boolean; commitUrl: string }> {
  const token = (opts.tokenOverride || env.githubToken || '').trim();
  if (!token) throw new Error('GITHUB_TOKEN is not configured in backend/.env.');
  const branch = opts.branch || 'main';
  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(opts.owner)}/${encodeURIComponent(opts.repo)}/contents/${opts.filePath.replace(/^\/+/, '')}`;

  let sha: string | undefined;
  try {
    const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'AURA-JARVIS' },
      signal: AbortSignal.timeout(6000),
    });
    if (getRes.ok) {
      const existing = (await getRes.json()) as any;
      if (existing?.sha) sha = String(existing.sha);
    }
  } catch { /* new file */ }

  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'AURA-JARVIS',
    },
    body: JSON.stringify({
      message: opts.message || 'Update via JARVIS AI',
      content: Buffer.from(opts.content, 'utf8').toString('base64'),
      branch,
      ...(sha ? { sha } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await putRes.json()) as any;
  if (!putRes.ok) throw new Error(data?.message || `GitHub push failed (${putRes.status})`);
  return { ok: true, commitUrl: String(data?.commit?.html_url || '') };
}

export async function sendSlackWebhook(text: string, webhookOverride?: string): Promise<{ ok: boolean }> {
  const url = (webhookOverride || env.slackWebhookUrl || '').trim();
  if (!url) throw new Error('SLACK_WEBHOOK_URL is not configured in backend/.env.');
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) throw new Error(`Slack webhook returned HTTP ${resp.status}`);
  return { ok: true };
}

export async function sendWhatsAppWebhook(payload: Record<string, unknown>, webhookOverride?: string): Promise<{ ok: boolean }> {
  const url = (webhookOverride || env.whatsappWebhookUrl || '').trim();
  if (!url) throw new Error('WHATSAPP_WEBHOOK_URL is not configured in backend/.env.');
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) throw new Error(`WhatsApp webhook returned HTTP ${resp.status}`);
  return { ok: true };
}

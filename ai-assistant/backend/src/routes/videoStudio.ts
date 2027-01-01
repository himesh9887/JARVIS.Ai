import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';

const VIDEO_ENGINE_URL = process.env.VIDEO_ENGINE_URL || 'http://127.0.0.1:4720';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024 },
});

export const videoStudioRouter = Router();
videoStudioRouter.use(requireAuth);

async function proxyJson(path: string, init?: RequestInit) {
  let resp: Response;
  try {
    resp = await fetch(`${VIDEO_ENGINE_URL}${path}`, init);
  } catch (err: any) {
    const e: any = new Error(
      `Local Video Engine (${VIDEO_ENGINE_URL}) is offline. Start it via ai-assistant/video-engine/start-video-engine.ps1. (${err?.message || 'connection failed'})`
    );
    e.status = 503;
    throw e;
  }
  const text = await resp.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  if (!resp.ok) {
    const e: any = new Error(data?.detail || data?.error || `Video engine error (${resp.status})`);
    e.status = resp.status;
    throw e;
  }
  return data;
}

videoStudioRouter.get('/health', async (_req, res) => {
  try {
    const data = await proxyJson('/health');
    res.json(data);
  } catch (err: any) {
    res.status(err?.status || 503).json({ status: 'offline', error: err?.message });
  }
});

videoStudioRouter.get('/hardware', async (_req, res, next) => {
  try {
    res.json(await proxyJson('/hardware'));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.get('/preferences', async (_req, res, next) => {
  try {
    res.json(await proxyJson('/preferences'));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/preferences', async (req, res, next) => {
  try {
    res.json(
      await proxyJson('/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.get('/projects', async (_req, res, next) => {
  try {
    res.json(await proxyJson('/projects'));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/import', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No media file uploaded' });
      return;
    }
    const form = new FormData();
    form.append('name', String(req.body?.name || ''));
    const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype || 'application/octet-stream' });
    form.append('file', blob, req.file.originalname || 'upload.mp4');
    res.json(await proxyJson('/projects/import', { method: 'POST', body: form }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.get('/projects/:id', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/projects/${encodeURIComponent(req.params.id)}`));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.delete('/projects/:id', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/projects/${encodeURIComponent(req.params.id)}`, { method: 'DELETE' }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/reference', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No reference reel uploaded' });
      return;
    }
    const form = new FormData();
    const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype || 'application/octet-stream' });
    form.append('file', blob, req.file.originalname || 'reference.mp4');
    res.json(await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/reference`, { method: 'POST', body: form }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/audio', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No audio file uploaded' });
      return;
    }
    const form = new FormData();
    const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype || 'application/octet-stream' });
    form.append('file', blob, req.file.originalname || 'song.mp3');
    res.json(await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/audio`, { method: 'POST', body: form }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/director', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/director`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/broll', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No B-Roll or overlay file uploaded' });
      return;
    }
    const form = new FormData();
    const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype || 'application/octet-stream' });
    form.append('file', blob, req.file.originalname || 'broll.mp4');
    res.json(await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/broll`, { method: 'POST', body: form }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/suggest-demos', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/suggest-demos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/apply-concept', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(String(req.params.id))}/apply-concept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/edit', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/feedback', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/undo', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/undo`, { method: 'POST' }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/redo', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/redo`, { method: 'POST' }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/subtitles', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/projects/:id/export', async (req, res, next) => {
  try {
    res.json(
      await proxyJson(`/projects/${encodeURIComponent(req.params.id)}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      })
    );
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.get('/jobs/:jobId', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/jobs/${encodeURIComponent(req.params.jobId)}`));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.post('/jobs/:jobId/cancel', async (req, res, next) => {
  try {
    res.json(await proxyJson(`/jobs/${encodeURIComponent(req.params.jobId)}/cancel`, { method: 'POST' }));
  } catch (err) {
    next(err);
  }
});

videoStudioRouter.get('/jobs/:jobId/events', async (req, res) => {
  try {
    const upstream = await fetch(`${VIDEO_ENGINE_URL}/jobs/${encodeURIComponent(req.params.jobId)}/events`);
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status || 502).json({ error: 'Could not subscribe to job events' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    const reader = upstream.body.getReader();
    req.on('close', () => {
      void reader.cancel().catch(() => {});
    });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err: any) {
    res.status(503).json({ error: err?.message || 'Video engine SSE error' });
  }
});

videoStudioRouter.get('/projects/:id/media/:folder/:filename', async (req, res) => {
  try {
    const url = `${VIDEO_ENGINE_URL}/projects/${encodeURIComponent(req.params.id)}/media/${encodeURIComponent(req.params.folder)}/${encodeURIComponent(req.params.filename)}`;
    const headers: Record<string, string> = {};
    if (req.headers.range) headers.Range = String(req.headers.range);
    const upstream = await fetch(url, { headers });
    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.body) {
      res.end();
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (err: any) {
    res.status(503).json({ error: err?.message || 'Media stream unavailable' });
  }
});

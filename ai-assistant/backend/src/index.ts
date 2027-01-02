import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { getDb } from './database/db.js';
import { attachSession } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { chatRouter, sharedRouter } from './routes/chat.js';
import { workspaceRouter } from './routes/workspace.js';
import { personalRouter } from './routes/personal.js';
import { adminRouter } from './routes/admin.js';
import { voiceRouter } from './routes/voice.js';
import { jarvisRouter } from './routes/jarvis.js';
import { personalWhatsAppRouter } from './routes/personalWhatsApp.js';
import { companionRouter } from './routes/companion.js';
import { videoStudioRouter } from './routes/videoStudio.js';
import { initSavedWhatsAppSessions } from './services/jarvis/whatsappBridge.js';
import { startWhatsAppScheduler } from './services/jarvis/whatsappScheduler.js';

export function createApp() {
  getDb(); // Initialize schema + seeds on boot

  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  const configuredOrigins = env.corsOrigin.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const clean = origin.replace(/\/+$/, '');
      if (configuredOrigins.includes(clean) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(clean) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) {
        return cb(null, true);
      }
      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(attachSession);

  // Rate limiting
  app.use('/api/auth', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please wait a minute and try again.' },
    skip: (req) => req.path === '/me' || env.nodeEnv !== 'production',
  }));
  app.use('/api/', rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.originalUrl.startsWith('/api/video-studio'),
  }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'aura-ai-backend', env: env.nodeEnv, build: 'wa-persistent-v2' });
  });

  app.use('/api/shared', sharedRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api', workspaceRouter);
  app.use('/api', personalRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/voice', voiceRouter);
  app.use('/api/jarvis', jarvisRouter);
  app.use('/api/jarvis/personal-whatsapp', personalWhatsAppRouter);
  app.use('/api/jarvis/companion', companionRouter);
  app.use('/api/video-studio', videoStudioRouter);

  // Serve built frontend in production (single-server cloud/Google deploy ready)
  const __dir = path.dirname(fileURLToPath(import.meta.url));
  const distDir = path.resolve(__dir, '../../frontend/dist');
  if (env.nodeEnv === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Global error handler (never leaks stack traces in prod)
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err?.status || (err?.message?.includes('not supported') ? 400 : 500);
    res.status(status).json({ error: err?.message || 'Internal server error' });
  });

  return app;
}

if (process.argv[1] && process.argv[1].endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  process.on('unhandledRejection', (reason) => {
    console.error('[AURA AI Backend] Unhandled Rejection (kept alive):', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[AURA AI Backend] Uncaught Exception (kept alive):', err);
  });
  const app = createApp();
  app.listen(env.port, () => {
    console.log(`[AURA AI Backend] Listening on http://127.0.0.1:${env.port}`);
    initSavedWhatsAppSessions();
    startWhatsAppScheduler();
  });
}

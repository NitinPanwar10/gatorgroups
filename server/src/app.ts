import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { config } from './config.js';
import type { Cache } from './lib/cache.js';
import { createMailer, type Mailer } from './lib/mailer.js';
import type { AppServer } from './socket.js';
import { authRouter } from './routes/auth.js';
import { coursesRouter } from './routes/courses.js';
import { courseGroupsRouter, groupsRouter } from './routes/groups.js';
import { courseReviewsRouter, reviewsRouter } from './routes/reviews.js';
import { courseTextbooksRouter, textbooksRouter } from './routes/textbooks.js';
import { meRouter } from './routes/me.js';
import { dmsRouter } from './routes/dms.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { logger } from './lib/logger.js';
import { httpMetrics, metricsHandler } from './lib/metrics.js';

export interface AppDeps {
  cache: Cache;
  /** Filled in after the HTTP server exists; routes read it at request time. */
  realtime?: { io?: AppServer };
  /** Defaults to Brevo (BREVO_API_KEY) or the server log. Tests pass a recorder. */
  mailer?: Mailer;
  requireEmailVerification?: boolean;
}

export function createApp({
  cache,
  realtime = {},
  mailer = createMailer(),
  requireEmailVerification = config.requireEmailVerification,
}: AppDeps) {
  const app = express();

  app.set('trust proxy', 1); // behind Render/Railway's load balancer
  app.use(helmet({ contentSecurityPolicy: config.clientDistDir ? undefined : false }));
  app.use(cors({ origin: config.clientOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));

  // Which instance answered: handy when two servers sit behind nginx.
  app.use((_req, res, next) => {
    res.setHeader('X-Served-By', config.instanceId);
    next();
  });

  // One structured log line per request, with a request id that is also sent
  // back as X-Request-Id, so a user's bug report can be matched to the log line.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = (req.headers['x-request-id'] as string | undefined) ?? randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      autoLogging: { ignore: (req) => req.url === '/api/health' || req.url === '/metrics' },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(httpMetrics);
  app.get('/metrics', metricsHandler);

  const limiter = (limit: number, windowMs: number) =>
    rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, skip: () => config.isTest });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, instance: config.instanceId, db: mongoose.connection.readyState === 1 ? 'up' : 'down' });
  });

  app.use('/api', limiter(300, 60_000)); // 300 requests/min per IP overall
  app.use('/api/auth', limiter(30, 15 * 60_000), authRouter({ mailer, requireEmailVerification })); // slows down password and code guessing
  app.use('/api/me', meRouter());
  app.use('/api/courses/:code/groups', courseGroupsRouter());
  app.use('/api/courses/:code/reviews', courseReviewsRouter(cache));
  app.use('/api/courses/:code/textbooks', courseTextbooksRouter());
  app.use('/api/courses', coursesRouter(cache));
  app.use('/api/groups', groupsRouter(realtime));
  app.use('/api/reviews', reviewsRouter(cache));
  app.use('/api/textbooks', textbooksRouter());
  app.use('/api/dms', dmsRouter(realtime));
  app.use('/api', notFoundHandler);

  // Single-container deploy: serve the built React app and let React Router handle URLs.
  if (config.clientDistDir) {
    const dist = path.resolve(config.clientDistDir);
    app.use(express.static(dist, { maxAge: '1h', index: false }));
    app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}

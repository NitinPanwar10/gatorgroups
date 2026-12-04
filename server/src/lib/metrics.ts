import type { NextFunction, Request, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { config } from '../config.js';

/**
 * Prometheus metrics, served at GET /metrics.
 *
 * Every metric carries an `instance` label, so a dashboard can show each server
 * separately or add them up. Node's own metrics (event-loop lag, heap, GC) come
 * from collectDefaultMetrics.
 */
export const registry = new Registry();
registry.setDefaultLabels({ instance: config.instanceId });
collectDefaultMetrics({ register: registry, prefix: 'gg_' });

export const httpDuration = new Histogram({
  name: 'gg_http_request_duration_seconds',
  help: 'HTTP request duration, by route template',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

export const socketsConnected = new Gauge({
  name: 'gg_sockets_connected',
  help: 'Open Socket.io connections on this instance',
  registers: [registry],
});

export const chatMessages = new Counter({
  name: 'gg_chat_messages_total',
  help: 'Chat messages handled, by result',
  labelNames: ['result'] as const, // ok | rate_limited | rejected
  registers: [registry],
});

export const chatHandleDuration = new Histogram({
  name: 'gg_chat_message_handle_seconds',
  help: 'Server time from receiving a chat message to broadcasting it (includes the DB write)',
  buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [registry],
});

export const cacheLookups = new Counter({
  name: 'gg_cache_lookups_total',
  help: 'Cache lookups, by key family and hit/miss',
  labelNames: ['family', 'result'] as const,
  registers: [registry],
});

/**
 * Times every request. The label is the route *template* ("/api/groups/:id"),
 * never the real URL: one label per group id would create millions of time
 * series and take Prometheus down.
 */
export function httpMetrics(req: Request, res: Response, next: NextFunction) {
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    end({ method: req.method, route: routeLabel(req), status: String(res.statusCode) });
  });
  next();
}

/**
 * "/api/courses/COP5536/groups" -> "/api/courses/:code/groups". The mount path
 * (req.baseUrl) holds real values, so course codes and ids are replaced too.
 */
export function routeLabel(req: Request): string {
  if (!req.route?.path) return req.originalUrl.startsWith('/api') ? 'unmatched' : 'static';
  return `${req.baseUrl}${req.route.path === '/' ? '' : req.route.path}`
    .replace(/\/courses\/(?!:)[^/]+/, '/courses/:code')
    .replace(/\/[0-9a-f]{24}(?=\/|$)/g, '/:id');
}

/** GET /metrics. Open in development; needs METRICS_TOKEN in production. */
export async function metricsHandler(req: Request, res: Response) {
  if (config.metricsToken) {
    if (req.headers.authorization !== `Bearer ${config.metricsToken}`) return res.status(401).end();
  } else if (config.isProd) {
    return res.status(404).end();
  }
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
}

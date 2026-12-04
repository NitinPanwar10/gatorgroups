import 'dotenv/config';
import os from 'node:os';

function list(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const config = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port: Number(process.env.PORT ?? 4000),
  mongoUrl: process.env.MONGO_URL ?? 'mongodb://localhost:27017/gatorgroups',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  jwtExpiresIn: '7d',
  redisUrl: process.env.REDIS_URL || undefined,
  clientOrigins: list(process.env.CLIENT_ORIGIN, ['http://localhost:5173']),
  allowedEmailDomains: list(process.env.ALLOWED_EMAIL_DOMAINS, ['ufl.edu']).map((d) => d.toLowerCase()),
  reviewReportThreshold: Number(process.env.REVIEW_REPORT_THRESHOLD ?? 3),
  // When set, Express also serves the built React app (single-container deploys).
  clientDistDir: process.env.CLIENT_DIST_DIR || undefined,
  /** Names this server process in logs, metrics and the X-Served-By header. */
  instanceId: process.env.INSTANCE_ID || `${os.hostname()}-${process.pid}`,
  logLevel: process.env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),
  /** If set, GET /metrics needs "Authorization: Bearer <token>". Required in production. */
  metricsToken: process.env.METRICS_TOKEN || undefined,
};

if (config.isProd && config.jwtSecret === 'dev-only-secret-change-me') {
  throw new Error('JWT_SECRET must be set in production');
}

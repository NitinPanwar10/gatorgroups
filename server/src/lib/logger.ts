import { pino } from 'pino';
import { config } from '../config.js';

/**
 * Structured JSON logs. Every line carries the instance id, so when several
 * servers write to one log store you can tell which one handled what.
 * In development the output is pretty-printed instead of raw JSON.
 */
export const logger = pino({
  level: config.logLevel,
  base: { instance: config.instanceId },
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  ...(config.isProd || config.isTest
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, singleLine: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }),
});

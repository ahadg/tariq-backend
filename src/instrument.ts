// Starts Sentry before anything else loads, so it can see every error and
// every request. Imported first in main.ts. Does nothing without SENTRY_DSN.
import 'dotenv/config';
import * as Sentry from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

const prod = process.env.NODE_ENV === 'production';
const rate = (name: string, dev: number, production: number) => {
  const v = process.env[name];
  return v !== undefined && v !== '' ? Number(v) : prod ? production : dev;
};

// Requests not worth tracing: health checks, live counts (polled by every
// phone) and presence heartbeats. They'd use up the free plan's span quota.
const NOISY = [/\/health/, /\/v1\/live/];

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV ?? 'development',
    release: process.env.SENTRY_RELEASE,

    integrations: [
      // Database queries show up inside each request's trace.
      Sentry.prismaIntegration(),
      // CPU profiles for traced requests: which functions were slow.
      nodeProfilingIntegration(),
    ],

    // Performance: share of requests traced. 10% in production, all in development.
    tracesSampler: ({ name, attributes, normalizedRequest, inheritOrSampleWith }) => {
      const url = [name, normalizedRequest?.url, attributes?.['http.target'], attributes?.['url.path']].filter(Boolean).join(' ');
      if (NOISY.some((r) => r.test(url))) return 0;
      // Background noise from startup and the Redis client.
      if (/^(redis-connect|Create Nest App)$/.test(name)) return 0;
      return inheritOrSampleWith(rate('SENTRY_TRACES_SAMPLE_RATE', 1, 0.1));
    },
    // Profiling: profile the traced requests on this share of servers.
    profileSessionSampleRate: rate('SENTRY_PROFILE_SAMPLE_RATE', 1, 1),
    profileLifecycle: 'trace',

    // Never send users' IPs, headers, cookies or request bodies (tokens, chat messages, posts).
    beforeSend: scrub,
    beforeSendTransaction: scrub,
  });
}

function scrub<T extends { user?: { ip_address?: string | null }; request?: { headers?: unknown; cookies?: unknown; data?: unknown } }>(event: T): T {
  if (event.user) delete event.user.ip_address;
  if (event.request) {
    delete event.request.headers;
    delete event.request.cookies;
    delete event.request.data;
  }
  return event;
}

import * as Sentry from '@sentry/nestjs';

/** Counters shown under Sentry > Metrics. Counts only: never user ids or content. */
export const metric = (name: string, attributes?: Record<string, string>) => {
  try {
    Sentry.metrics.count(name, 1, attributes ? { attributes } : undefined);
  } catch {
    // metrics must never break a request
  }
};

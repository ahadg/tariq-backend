import { ConsoleLogger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

/** Nest's normal console logger, that also sends log lines to Sentry Logs
 *  (searchable next to errors and traces). Debug/verbose stay local. */
export class SentryLogger extends ConsoleLogger {
  log(message: unknown, ...rest: unknown[]) {
    super.log(message, ...(rest as []));
    Sentry.logger.info(text(message), ctx(rest));
  }
  warn(message: unknown, ...rest: unknown[]) {
    super.warn(message, ...(rest as []));
    Sentry.logger.warn(text(message), ctx(rest));
  }
  error(message: unknown, ...rest: unknown[]) {
    super.error(message, ...(rest as []));
    Sentry.logger.error(text(message), ctx(rest));
  }
}

const text = (m: unknown) => (typeof m === 'string' ? m : m instanceof Error ? m.message : JSON.stringify(m));
const ctx = (rest: unknown[]) => {
  const context = rest.filter((r) => typeof r === 'string').pop();
  return context ? { context } : undefined;
};

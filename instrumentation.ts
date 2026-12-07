import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
}

// Reports errors from nested React Server Components and route handlers.
export const onRequestError = Sentry.captureRequestError;

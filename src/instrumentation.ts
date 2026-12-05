import * as Sentry from "@sentry/nextjs";

// Server-side error reporting only, when a DSN and an environment name are set (ADR 0005, 0007).
// Only the server compose sets SENTRY_ENVIRONMENT, so a DSN in .env.local never reports from a laptop.
export function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.SENTRY_DSN &&
    process.env.SENTRY_ENVIRONMENT
  )
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT,
      tracesSampleRate: 0,
    });
}

export const onRequestError = Sentry.captureRequestError;

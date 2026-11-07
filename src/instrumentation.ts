import * as Sentry from "@sentry/nextjs";

// Server-side error reporting only, when a DSN is set and only on Vercel (ADR 0005).
// VERCEL is unset on local dev/build, so a DSN in .env.local never reports from a laptop.
export function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.SENTRY_DSN &&
    process.env.VERCEL
  )
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.VERCEL_ENV, // production | preview
      tracesSampleRate: 0,
    });
}

export const onRequestError = Sentry.captureRequestError;

import * as Sentry from "@sentry/nextjs";
import type { Instrumentation } from "next";

// Server-side error reporting only, when a DSN and an environment name are set (ADR 0005, 0007).
// Only the server compose sets SENTRY_ENVIRONMENT, so a DSN in .env.local never reports from a laptop.
// tracking-log (self-hosted collector) is a no-op unless TRACKING_LOG_* are set; only the server .env has them.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.SENTRY_DSN && process.env.SENTRY_ENVIRONMENT)
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT,
      tracesSampleRate: 0,
    });
  const { init } = await import("@tracking-log/sdk-js/nextjs");
  init({
    endpoint: process.env.TRACKING_LOG_ENDPOINT,
    projectId: process.env.TRACKING_LOG_PROJECT_ID,
    key: process.env.TRACKING_LOG_KEY,
    release: process.env.TRACKING_LOG_RELEASE,
  });
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  Sentry.captureRequestError(err, request, context);
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { onRequestError } = await import("@tracking-log/sdk-js/nextjs");
    await onRequestError(err, request, context);
  }
};

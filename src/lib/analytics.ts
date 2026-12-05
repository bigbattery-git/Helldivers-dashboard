"use client";
import posthog from "posthog-js";

// instrumentation-client.ts calls init only in production builds, so track() acts only when
// posthog is __loaded. Locally and in dev mode it does nothing.

/**
 * Feature usage event. Name it `<target>_<past-tense verb>` in snake_case (e.g. quest_completed).
 * Never put personal data (names, emails, amounts, free text) in properties.
 * List new events in docs/analytics-events.md.
 */
export function track(
  event: string,
  properties?: Record<string, string | number | boolean>,
) {
  if (posthog.__loaded) posthog.capture(event, properties);
}

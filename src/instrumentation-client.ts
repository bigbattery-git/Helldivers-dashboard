import { init as initTrackingLog } from "@tracking-log/sdk-js/browser";
import posthog from "posthog-js";

// Error reporting to the self-hosted tracking-log. A no-op without the key, which only the
// production image build bakes in (Docker build-arg), so local dev never reports.
initTrackingLog({
  endpoint: process.env.NEXT_PUBLIC_TRACKING_LOG_ENDPOINT,
  projectId: process.env.NEXT_PUBLIC_TRACKING_LOG_PROJECT_ID,
  key: process.env.NEXT_PUBLIC_TRACKING_LOG_KEY,
  release: process.env.NEXT_PUBLIC_TRACKING_LOG_RELEASE,
});

// app_id is the GitHub repo name. Every app shares one PostHog project and is split by this value.
const APP_ID = "Helldivers-dashboard";
// Owner-only screen path whose events are never sent. null: this app has no admin screen.
const PRIVATE_PATH = null as RegExp | null;

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const host = window.location.hostname;
const isLocal =
  host === "localhost" ||
  host === "127.0.0.1" ||
  host === "[::1]" ||
  host.endsWith(".localhost") ||
  host.endsWith(".local") ||
  /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host);

// Dev mode, local and private-network visits are not collected (keeps them out of DAU).
if (key && process.env.NODE_ENV === "production" && !isLocal) {
  posthog.init(key, {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    person_profiles: "identified_only",
    // The goal is DAU/MAU and feature usage; never record sessions, whatever the project setting.
    disable_session_recording: true,
    // before_send instead of register(): even if reset() clears super properties or a shared
    // *.wonsang.dev cookie mixes in another app's values, every event carries this app's app_id.
    before_send: (event) => {
      if (!event) return null;
      // Drop owner-screen events (including the first pageview sent before any opt-out runs).
      if (PRIVATE_PATH?.test(String(event.properties.$pathname ?? "")))
        return null;
      event.properties.app_id = APP_ID;
      return event;
    },
  });
}

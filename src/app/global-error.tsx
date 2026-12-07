"use client";

import { captureRenderError } from "@tracking-log/sdk-js/browser";
import { useEffect } from "react";
import "./globals.css";

// Render errors caught here may not reach the window `error` event, so report them directly.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureRenderError(error);
  }, [error]);

  return (
    <html lang="ko">
      <body className="min-h-full flex flex-col items-center justify-center gap-4 p-8">
        <p>화면을 불러오지 못했습니다.</p>
        <button
          type="button"
          className="text-accent underline"
          onClick={() => reset()}
        >
          다시 시도
        </button>
      </body>
    </html>
  );
}

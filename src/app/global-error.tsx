"use client";

import "./globals.css";
import { Panel } from "@/components/ui/panel";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-bg font-sans text-base text-text antialiased">
        <div className="mx-auto flex min-h-dvh max-w-xl items-center px-4 py-12">
          <Panel
            title="Critical Error"
            state="error"
            className="w-full"
            error={{
              message: error.message || "A critical error occurred.",
              onRetry: reset,
            }}
          />
        </div>
      </body>
    </html>
  );
}

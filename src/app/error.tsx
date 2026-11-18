"use client";

import { Panel } from "@/components/ui/panel";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl items-center px-4 py-12">
      <Panel
        title="Application Error"
        state="error"
        className="w-full"
        error={{
          message: error.message || "An unexpected error occurred.",
          onRetry: reset,
        }}
      />
    </div>
  );
}

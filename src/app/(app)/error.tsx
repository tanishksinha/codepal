"use client";

import { Panel } from "@/components/ui/panel";

export default function AppSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl py-6">
      <Panel
        title="Could not load this view"
        state="error"
        error={{
          message: error.message || "Something went wrong while rendering this page.",
          onRetry: reset,
        }}
      />
    </div>
  );
}

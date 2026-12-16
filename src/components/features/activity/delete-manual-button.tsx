"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { deleteManualActivity } from "@/app/actions/activity";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

export function DeleteManualButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const { pushToast } = useToast();
  const [busy, setBusy] = React.useState(false);

  async function handleDelete() {
    if (busy) return;
    setBusy(true);
    const res = await deleteManualActivity({ id });
    setBusy(false);
    if (!res.ok) {
      pushToast({ title: "Could not remove entry", description: res.error, variant: "danger" });
      return;
    }
    pushToast({ title: "Manual entry removed" });
    router.refresh();
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={busy}
      aria-label={`Remove ${label}`}
      data-testid={`delete-manual-${id}`}
      onClick={() => {
        void handleDelete();
      }}
    >
      <Trash2 aria-hidden="true" className="size-3.5 text-danger" />
      <span className="sr-only">Remove</span>
    </Button>
  );
}

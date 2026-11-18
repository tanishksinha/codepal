import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl items-center px-4 py-12">
      <Panel
        title="404 — Route Not Found"
        state="empty"
        className="w-full"
        empty={{
          message: "No route matches this path.",
          action: (
            <Button asChild variant="secondary" size="sm">
              <Link href="/">Return home</Link>
            </Button>
          ),
        }}
      />
    </main>
  );
}

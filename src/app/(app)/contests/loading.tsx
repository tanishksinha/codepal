import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export default function ContestsLoading() {
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_var(--right-rail)]">
      <Panel
        title="Upcoming Codeforces contests"
        state="loading"
        skeleton={
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        }
      />
      <Panel title="Personal calendar feed" state="loading" />
    </div>
  );
}

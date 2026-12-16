import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export default function ActivityLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading activity">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border bg-surface p-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>

      <Panel title="Builder heatmap" state="loading" />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Day detail" state="loading" />
        <Panel title="Streak protections" state="loading" />
      </div>
    </div>
  );
}

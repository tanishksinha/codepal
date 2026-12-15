import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="grid max-w-4xl gap-4">
      <Panel title="Notifications" state="loading">
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </Panel>
      <Panel title="Calendar feed" state="loading">
        <Skeleton className="h-9 w-full" />
      </Panel>
    </div>
  );
}

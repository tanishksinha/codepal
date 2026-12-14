import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export default function UpsolveLoading() {
  return (
    <Panel
      title="Upsolve queue"
      state="loading"
      skeleton={
        <div className="space-y-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      }
    />
  );
}

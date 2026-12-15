import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export default function TodayLoading() {
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_var(--right-rail)]">
      <div className="space-y-4">
        <Panel
          title="Next action"
          state="loading"
          skeleton={<Skeleton className="h-24 w-full" />}
        />
        <Panel
          title="Daily Trio"
          state="loading"
          skeleton={
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          }
        />
        <Panel
          title="Upsolve queue"
          state="loading"
          skeleton={
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          }
        />
      </div>
      <Panel
        title="Up next"
        state="loading"
        skeleton={
          <div className="space-y-2.5">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        }
      />
    </div>
  );
}

import { Skeleton } from "@/components/ui/skeleton";

export default function HackathonsLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading hackathons">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-10 w-64" />
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-28" />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((col) => (
          <div
            key={col}
            className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-3"
          >
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

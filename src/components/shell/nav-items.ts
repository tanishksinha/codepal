import { Activity, CalendarClock, Flame, ListTodo, Trophy, type LucideIcon } from "lucide-react";

export interface NavItem {
  href: "/today" | "/contests" | "/upsolve" | "/hackathons" | "/activity";
  label: string;
  icon: LucideIcon;
}

export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  { href: "/today", label: "Today", icon: Flame },
  { href: "/contests", label: "Contests", icon: CalendarClock },
  { href: "/upsolve", label: "Upsolve", icon: ListTodo },
  { href: "/hackathons", label: "Hackathons", icon: Trophy },
  { href: "/activity", label: "Activity", icon: Activity },
] as const;

export const PAGE_TITLES: Record<string, string> = {
  "/today": "Today",
  "/contests": "Contests",
  "/upsolve": "Upsolve",
  "/hackathons": "Hackathons",
  "/activity": "Activity",
  "/settings": "Settings",
  "/onboarding": "Onboarding",
};

export function resolvePageTitle(pathname: string): string {
  for (const [prefix, title] of Object.entries(PAGE_TITLES)) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return title;
    }
  }
  return "Today";
}

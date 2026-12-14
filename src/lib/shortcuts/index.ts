export type AppRoute =
  "/today" | "/contests" | "/upsolve" | "/hackathons" | "/activity" | "/settings";

export const CHORD_WINDOW_MS = 1000;

export const CHORD_ROUTES: Record<string, AppRoute> = {
  t: "/today",
  c: "/contests",
  u: "/upsolve",
  h: "/hackathons",
  a: "/activity",
  s: "/settings",
};

export interface ChordState {
  prefix: "g" | null;
  startedAtMs: number;
}

export const INITIAL_CHORD_STATE: ChordState = {
  prefix: null,
  startedAtMs: 0,
};

export interface ChordTransition {
  state: ChordState;
  route: AppRoute | null;
}

export function advanceChordState(
  current: ChordState,
  rawKey: string,
  nowMs: number,
): ChordTransition {
  const key = rawKey.toLowerCase();

  if (current.prefix === "g") {
    if (nowMs - current.startedAtMs <= CHORD_WINDOW_MS) {
      const target = CHORD_ROUTES[key] ?? null;
      if (target) {
        return { state: INITIAL_CHORD_STATE, route: target };
      }
    }
    if (key === "g") {
      return { state: { prefix: "g", startedAtMs: nowMs }, route: null };
    }
    return { state: INITIAL_CHORD_STATE, route: null };
  }

  if (key === "g") {
    return { state: { prefix: "g", startedAtMs: nowMs }, route: null };
  }

  return { state: INITIAL_CHORD_STATE, route: null };
}

export interface EditableLikeElement {
  tagName?: string;
  isContentEditable?: boolean;
  role?: string | null;
  getAttribute?: (name: string) => string | null;
}

export function isEditableTarget(target: EditableLikeElement | EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as EditableLikeElement;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  const role =
    el.role ?? (typeof el.getAttribute === "function" ? el.getAttribute("role") : null) ?? "";
  if (role === "textbox" || role === "combobox" || role === "searchbox") {
    return true;
  }
  return false;
}

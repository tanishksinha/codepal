import { describe, expect, it } from "vitest";
import {
  advanceChordState,
  CHORD_ROUTES,
  INITIAL_CHORD_STATE,
  isEditableTarget,
} from "@/lib/shortcuts";

describe("src/lib/shortcuts chord state machine", () => {
  it("resolves g + t/c/u/h/a/s within the 1000 ms chord window", () => {
    for (const [key, expectedRoute] of Object.entries(CHORD_ROUTES)) {
      const armed = advanceChordState(INITIAL_CHORD_STATE, "g", 1000);
      expect(armed.route).toBeNull();
      expect(armed.state.prefix).toBe("g");

      const resolved = advanceChordState(armed.state, key, 1500);
      expect(resolved.route).toBe(expectedRoute);
      expect(resolved.state).toEqual(INITIAL_CHORD_STATE);
    }
  });

  it("cancels the chord if more than 1000 ms elapses", () => {
    const armed = advanceChordState(INITIAL_CHORD_STATE, "g", 1000);
    const expired = advanceChordState(armed.state, "c", 2001);
    expect(expired.route).toBeNull();
    expect(expired.state).toEqual(INITIAL_CHORD_STATE);
  });

  it("cancels the chord on an unrecognized follow-up key", () => {
    const armed = advanceChordState(INITIAL_CHORD_STATE, "g", 1000);
    const cancelled = advanceChordState(armed.state, "x", 1200);
    expect(cancelled.route).toBeNull();
    expect(cancelled.state).toEqual(INITIAL_CHORD_STATE);
  });
});

describe("src/lib/shortcuts editable field guard", () => {
  it("returns true for input, textarea, select, contentEditable, and textbox role", () => {
    expect(isEditableTarget({ tagName: "INPUT", isContentEditable: false })).toBe(true);
    expect(isEditableTarget({ tagName: "TEXTAREA", isContentEditable: false })).toBe(true);
    expect(isEditableTarget({ tagName: "SELECT", isContentEditable: false })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(
      isEditableTarget({
        tagName: "DIV",
        isContentEditable: false,
        role: "textbox",
      }),
    ).toBe(true);
  });

  it("returns false for non-editable elements and null", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget({ tagName: "BODY", isContentEditable: false })).toBe(false);
    expect(isEditableTarget({ tagName: "BUTTON", isContentEditable: false })).toBe(false);
    expect(isEditableTarget({ tagName: "A", isContentEditable: false })).toBe(false);
  });
});

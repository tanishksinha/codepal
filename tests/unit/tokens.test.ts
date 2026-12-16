import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

function relativeLuminance(hex: string): number {
  const normalized = hex.replace("#", "");
  const r = Number.parseInt(normalized.slice(0, 2), 16) / 255;
  const g = Number.parseInt(normalized.slice(2, 4), 16) / 255;
  const b = Number.parseInt(normalized.slice(4, 6), 16) / 255;

  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const brightest = Math.max(lumA, lumB);
  const darkest = Math.min(lumA, lumB);
  return (brightest + 0.05) / (darkest + 0.05);
}

function listSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe("design tokens and color discipline", () => {
  it("defines all section 9 tokens and meets WCAG AA 4.5:1 text contrast on all surfaces", () => {
    const tokensCss = fs.readFileSync(path.join(ROOT, "src/styles/tokens.css"), "utf8");

    const requiredVars = [
      "--bg",
      "--surface",
      "--surface-2",
      "--border",
      "--border-strong",
      "--text",
      "--text-muted",
      "--text-faint",
      "--accent",
      "--accent-2",
      "--success",
      "--warning",
      "--danger",
      "--info",
      "--orange",
      "--heat-0",
      "--heat-1",
      "--heat-2",
      "--heat-3",
      "--heat-4",
      "--source-cf",
      "--source-gh",
      "--source-manual",
      "--rank-newbie",
      "--rank-pupil",
      "--rank-specialist",
      "--rank-expert",
      "--rank-candidate-master",
      "--rank-master",
      "--rank-grandmaster",
    ];

    for (const token of requiredVars) {
      expect(tokensCss).toContain(`${token}:`);
    }

    const extractHex = (name: string): string => {
      const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(tokensCss);
      if (!match?.[1]) {
        throw new Error(`Missing hex value for ${name}`);
      }
      return match[1];
    };

    const bg = extractHex("--bg");
    const surface = extractHex("--surface");
    const surface2 = extractHex("--surface-2");
    const text = extractHex("--text");
    const textMuted = extractHex("--text-muted");

    for (const bgHex of [bg, surface, surface2]) {
      expect(contrastRatio(text, bgHex)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textMuted, bgHex)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("forbids hard-coded color literals in src/components and src/app", () => {
    const files = [
      ...listSourceFiles(path.join(ROOT, "src/components")),
      ...listSourceFiles(path.join(ROOT, "src/app")),
    ];

    const forbiddenColorPattern = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(|\boklch\s*\(/;
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      if (forbiddenColorPattern.test(content)) {
        violations.push(path.relative(ROOT, file));
      }
    }

    expect(violations).toEqual([]);
  });
});

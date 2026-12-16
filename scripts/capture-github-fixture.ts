/**
 * One-time fixture capture script for GitHub GraphQL contributionCalendar (SPEC §5).
 * Reads GITHUB_TOKEN from .env.local (never logged or written to fixtures) and saves
 * a real API response to tests/fixtures/github/contribution-calendar.json.
 *
 * Usage: pnpm tsx scripts/capture-github-fixture.ts [username]
 */
import fs from "node:fs";
import path from "node:path";

function loadEnvLocalToken(): string {
  if (process.env.GITHUB_TOKEN?.trim()) {
    return process.env.GITHUB_TOKEN.trim();
  }
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    throw new Error("Missing .env.local and GITHUB_TOKEN env var.");
  }
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*GITHUB_TOKEN\s*=\s*(.+?)\s*$/.exec(line);
    if (match?.[1]) {
      return match[1].replace(/^["']|["']$/g, "").trim();
    }
  }
  throw new Error("GITHUB_TOKEN is not set in .env.local.");
}

const QUERY = `
query ContributionCalendar($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    login
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        totalContributions
        weeks {
          firstDay
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
    }
  }
}
`;

async function main(): Promise<void> {
  const token = loadEnvLocalToken();
  const login = process.argv[2]?.trim() || "octocat";
  const to = new Date();
  const from = new Date(to.getTime() - 365 * 86_400_000);

  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "Cockpit/1.0 (+https://cockpit.local)",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        login,
        from: from.toISOString(),
        to: to.toISOString(),
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL returned HTTP ${String(res.status)}`);
  }

  const json = (await res.json()) as unknown;
  const outDir = path.join(process.cwd(), "tests", "fixtures", "github");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "contribution-calendar.json");
  fs.writeFileSync(outPath, `${JSON.stringify(json, null, 2)}\n`, "utf8");
  process.stdout.write(`Saved GitHub fixture for ${login} to ${outPath}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

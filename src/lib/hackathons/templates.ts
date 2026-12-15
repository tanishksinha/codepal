export interface ParsedGitHubTemplate {
  owner: string;
  repo: string;
  canonicalUrl: string;
}

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * Validates and normalizes a GitHub template repository URL (SPEC section 8.4).
 * Accepts ONLY `https://github.com/<owner>/<repo>` (optional trailing slash).
 * Rejects other hosts, http://, extra paths, query params, hashes, or invalid segments.
 */
export function parseGitHubTemplateUrl(rawUrl: string): ParsedGitHubTemplate | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "https:") return null;
  if (url.hostname.toLowerCase() !== "github.com") return null;
  if (url.port || url.username || url.password || url.search || url.hash) return null;

  const cleanPath = url.pathname.replace(/\/+$/, "");
  const segments = cleanPath.split("/").filter(Boolean);
  if (segments.length !== 2) return null;

  const owner = segments[0];
  const repo = segments[1];
  if (!owner || !repo) return null;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;
  if (!GITHUB_SEGMENT_RE.test(owner) || !GITHUB_SEGMENT_RE.test(repo)) return null;

  return {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function buildGitHubGenerateUrl(owner: string, repo: string): string {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/generate`;
}

/**
 * Produces a shell-safe repository slug for `gh repo create`.
 */
export function sanitizeRepoSlug(rawName: string): string {
  const slug = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "hackathon-project";
}

/**
 * Builds the SPEC section 8.4 GitHub CLI template clone command:
 * `gh repo create <name> --template <owner>/<repo> --private --clone`
 */
export function buildGhTemplateCommand(projectName: string, owner: string, repo: string): string {
  const slug = sanitizeRepoSlug(projectName);
  return `gh repo create ${slug} --template ${owner}/${repo} --private --clone`;
}

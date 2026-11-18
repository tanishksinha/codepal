export function sanitizeNextPath(rawNext: string | null | undefined, fallback = "/today"): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.includes("\\")) return fallback;
  return trimmed;
}

export function isSameOriginRequest(request: Request, configuredSiteUrl: string): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return false;

  try {
    const requestOrigin = new URL(request.url).origin;
    const siteOrigin = new URL(configuredSiteUrl).origin;
    return originHeader === requestOrigin || originHeader === siteOrigin;
  } catch {
    return false;
  }
}

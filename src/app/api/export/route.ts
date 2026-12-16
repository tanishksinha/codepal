import { type NextRequest, NextResponse } from "next/server";
import { buildExportFilename } from "@/lib/account/export-schema";
import { buildUserDataExport } from "@/lib/db/export";
import { checkTightRateLimit } from "@/lib/net/ratelimit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const EXPORT_IP_LIMIT = 10;
const EXPORT_USER_LIMIT = 5;
const EXPORT_WINDOW_SECONDS = 60;

function getClientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
}

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const ipLimit = await checkTightRateLimit(
    `export:ip:${ip}`,
    EXPORT_IP_LIMIT,
    EXPORT_WINDOW_SECONDS,
  );
  if (!ipLimit.allowed) {
    return NextResponse.json({ error: "Too many export requests" }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userLimit = await checkTightRateLimit(
    `export:user:${user.id}`,
    EXPORT_USER_LIMIT,
    EXPORT_WINDOW_SECONDS,
  );
  if (!userLimit.allowed) {
    return NextResponse.json({ error: "Too many export requests" }, { status: 429 });
  }

  const now = new Date();
  const payload = await buildUserDataExport(supabase, { id: user.id, email: user.email }, now);
  const filename = buildExportFilename(now);

  return new NextResponse(`${JSON.stringify(payload, null, 2)}\n`, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

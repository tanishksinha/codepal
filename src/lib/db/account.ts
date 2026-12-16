import "server-only";
import { getRedis } from "@/lib/net/redis";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Removes all per-user database data (via auth.users ON DELETE CASCADE across all 18 user tables)
 * and best-effort purges per-user ephemeral keys from Redis.
 */
export async function deleteUserAccount(userId: string): Promise<void> {
  const admin = createSupabaseAdminClient();
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    throw new Error(`Failed to delete account: ${error.message}`);
  }

  try {
    const redis = getRedis();
    await redis.del(`sync:cooldown:${userId}`, `ratelimit:notify-test:${userId}`);
  } catch {
    // Non-fatal: Redis keys expire automatically.
  }
}

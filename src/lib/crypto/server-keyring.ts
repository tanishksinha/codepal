import "server-only";
import { getServerEnv } from "@/env/server";
import { createKeyring, SecretBoxError, type SecretBoxKeyring } from "./secretbox";

let cachedKeyring: SecretBoxKeyring | null = null;

export function hasNotificationsKeyring(): boolean {
  const { NOTIFICATIONS_ENCRYPTION_KEY } = getServerEnv();
  if (!NOTIFICATIONS_ENCRYPTION_KEY) return false;
  try {
    createKeyring(NOTIFICATIONS_ENCRYPTION_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getNotificationsKeyring(): SecretBoxKeyring {
  if (!cachedKeyring) {
    const { NOTIFICATIONS_ENCRYPTION_KEY, NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS } = getServerEnv();
    if (!NOTIFICATIONS_ENCRYPTION_KEY) {
      throw new SecretBoxError("NOTIFICATIONS_ENCRYPTION_KEY is not configured");
    }
    cachedKeyring = createKeyring(
      NOTIFICATIONS_ENCRYPTION_KEY,
      NOTIFICATIONS_ENCRYPTION_KEY_PREVIOUS,
    );
  }
  return cachedKeyring;
}

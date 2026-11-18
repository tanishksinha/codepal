import "server-only";
import { parseServerEnv, type ServerEnv } from "./schema";

export { parseServerEnv, type ServerEnv };

let cachedServerEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (!cachedServerEnv) {
    cachedServerEnv = parseServerEnv(process.env);
  }
  return cachedServerEnv;
}

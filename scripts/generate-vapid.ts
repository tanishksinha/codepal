import { generateVAPIDKeys } from "web-push";

const keys = generateVAPIDKeys();
process.stdout.write(
  [
    "# Copy these into .env.local (never commit private keys):",
    `NEXT_PUBLIC_VAPID_PUBLIC_KEY=${keys.publicKey}`,
    `VAPID_PRIVATE_KEY=${keys.privateKey}`,
    "VAPID_SUBJECT=mailto:you@example.com",
    "",
  ].join("\n"),
);

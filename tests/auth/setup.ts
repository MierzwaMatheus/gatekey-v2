import { convexTest } from "convex-test";
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import {
  registerEmail,
  registerResendStub,
  sentEmails,
  type SentEmail,
} from "@convex-dev/auth/components/email/test";
import { registerPassword } from "@convex-dev/auth/components/password/test";
import { registerPasskey } from "@convex-dev/auth/components/passkey/test";
import { registerGoogleOauth } from "@convex-dev/auth/components/google/test";
import schema from "../../convex/schema";

const appModules = import.meta.glob("../../convex/**/*.ts");

export { sentEmails, sessionIdentity, type SentEmail };

export function createAuthTest() {
  process.env.CONVEX_CLOUD_URL ??= "https://test.convex.cloud";
  const t = convexTest(schema, appModules);
  registerCore(t);
  registerPassword(t);
  registerEmail(t);
  registerPasskey(t);
  registerGoogleOauth(t);
  registerResendStub(t);
  return {
    root: t,
    client: t.withRequestMetadata({ ip: "203.0.113.7" }),
  };
}

export function extractEmailCode(email: SentEmail): string {
  const body = email.text ?? email.html ?? "";
  const match = /[?&]code=([A-Za-z0-9_-]+)/.exec(body);
  if (match === null || match[1] === undefined) {
    throw new Error(`Could not extract ?code= from email body: ${body}`);
  }
  return match[1];
}

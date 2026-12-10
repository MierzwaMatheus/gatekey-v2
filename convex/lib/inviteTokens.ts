// Token do link de convite: 256 bits aleatórios em base64url, gerado só em action
// (aleatoriedade real). O banco guarda o SHA-256; o token em claro vai só no e-mail.
import { generateClientSecret, hashClientSecret } from "./clientSecret";

export function generateInviteToken(): string {
  return generateClientSecret();
}

export async function hashInviteToken(token: string): Promise<string> {
  return await hashClientSecret(token);
}

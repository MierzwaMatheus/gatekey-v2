import { grantPermissions, type PermissionsLike } from "./grantInput";

/** Público de uma notificação (#22, #23). Sempre dentro de um client: só quem tem grant nele. */
export type NotificationAudience =
  | { kind: "all" }
  | { kind: "users"; userIds: string[] }
  | { kind: "grants"; profiles: string[]; permissions?: string[]; scopes?: string[] };

/**
 * A notificação é para este usuário? `grants` são os grants dele NO CLIENT da notificação.
 * Ponto único da regra: a leitura (T15) usa esta mesma função.
 */
export function userMatchesAudience(
  audience: NotificationAudience,
  userId: string,
  grants: ({ profile: string } & PermissionsLike)[],
): boolean {
  if (grants.length === 0) return false;
  switch (audience.kind) {
    case "all":
      return true;
    case "users":
      return audience.userIds.includes(userId);
    case "grants": {
      const targetPermissions = audience.permissions ?? audience.scopes ?? [];
      return grants.some(
        (g) =>
          audience.profiles.includes(g.profile) ||
          grantPermissions(g).some((p) => targetPermissions.includes(p)),
      );
    }
  }
}

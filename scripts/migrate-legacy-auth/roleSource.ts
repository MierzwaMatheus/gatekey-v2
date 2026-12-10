// Papel por usuário vindo de uma tabela do app antigo (ex.: `userRoles` do Rubrica):
// cada linha `{userId, role, suspendedAt?}` vira o perfil no GateKey e a suspensão no app.
export type LegacyAccess = { profile: string; suspended: boolean };

export function accessFromRoles(rows: Record<string, unknown>[]): Map<string, LegacyAccess> {
  const access = new Map<string, LegacyAccess>();
  for (const row of rows) {
    if (typeof row.userId !== "string" || typeof row.role !== "string") continue;
    access.set(row.userId, { profile: row.role, suspended: row.suspendedAt !== undefined });
  }
  return access;
}

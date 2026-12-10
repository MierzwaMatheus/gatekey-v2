// Preferências do usuário (#22), portadas do `packages/user-prefs`: usuário do GateKey no lugar do
// Keycloak e `userPrefsMode` do client decidindo onde ler e gravar. Helpers de banco usados pela
// tela /conta (global), pelas funções do SDK (por client) e pela emissão do token (nome e foto).
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { fail } from "./lib/errors";
import {
  effectivePrefs,
  normalizeAccentColor,
  normalizeDisplayName,
  prefsTargetFor,
  type Theme,
  type UserPrefsMode,
} from "./lib/userPrefsRules";

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

export type PrefsPatch = {
  /** `null` limpa. */
  name?: string | null;
  theme?: Theme | null;
  accentColor?: string | null;
};

export type EffectivePrefs = {
  mode: UserPrefsMode;
  name?: string;
  photoUrl: string | null;
  theme?: Theme;
  accentColor?: string;
};

type Ctx = Pick<QueryCtx, "db" | "storage">;

async function prefsRow(ctx: Ctx, userId: Id<"users">, clientId: Id<"clients"> | undefined) {
  return await ctx.db
    .query("userPrefs")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .unique();
}

/** Onde gravar: linha global (`clientId` ausente) ou a do client `own`. `off` recusa. */
function targetClientId(client: Doc<"clients"> | null): Id<"clients"> | undefined {
  if (client === null) return undefined;
  return prefsTargetFor(client.userPrefsMode) === "client" ? client._id : undefined;
}

async function upsertRow(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientId: Id<"clients"> | undefined,
  patch: Partial<Doc<"userPrefs">>,
) {
  const row = await prefsRow(ctx, userId, clientId);
  const updatedAt = Date.now();
  if (row) {
    await ctx.db.patch("userPrefs", row._id, { ...patch, updatedAt });
  } else {
    await ctx.db.insert("userPrefs", { userId, clientId, ...patch, updatedAt });
  }
}

/**
 * Preferências que valem para o usuário. `client = null` é a central (/conta): só o global.
 * Num client, segue o `userPrefsMode` (ver `effectivePrefs`).
 */
export async function getEffectivePrefs(
  ctx: Ctx,
  userId: Id<"users">,
  client: Doc<"clients"> | null,
): Promise<EffectivePrefs> {
  const mode: UserPrefsMode = client?.userPrefsMode ?? "shared";
  const global = await prefsRow(ctx, userId, undefined);
  const own = client && mode === "own" ? await prefsRow(ctx, userId, client._id) : null;
  const eff = effectivePrefs(mode, global, own);
  const photoUrl = eff.photoStorageId ? await ctx.storage.getUrl(eff.photoStorageId) : null;
  const out: EffectivePrefs = { mode, photoUrl };
  if (eff.name !== undefined) out.name = eff.name;
  if (eff.theme !== undefined) out.theme = eff.theme;
  if (eff.accentColor !== undefined) out.accentColor = eff.accentColor;
  return out;
}

export async function updatePrefs(
  ctx: MutationCtx,
  userId: Id<"users">,
  client: Doc<"clients"> | null,
  patch: PrefsPatch,
): Promise<void> {
  const clientId = targetClientId(client);
  const fields: Partial<Doc<"userPrefs">> = {};
  if (patch.name !== undefined) {
    fields.name = patch.name === null ? undefined : normalizeDisplayName(patch.name);
  }
  if (patch.theme !== undefined) fields.theme = patch.theme ?? undefined;
  if (patch.accentColor !== undefined) {
    fields.accentColor =
      patch.accentColor === null ? undefined : normalizeAccentColor(patch.accentColor);
  }
  await upsertRow(ctx, userId, clientId, fields);
}

async function assertCanUseStorageId(
  ctx: MutationCtx,
  userId: Id<"users">,
  storageId: Id<"_storage">,
): Promise<void> {
  const owner = await ctx.db
    .query("storageOwners")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
  if (owner && owner.userId !== userId) {
    fail("FORBIDDEN", "Arquivo não pertence ao usuário.");
  }

  const prefsUsingFile = await ctx.db
    .query("userPrefs")
    .withIndex("by_photoStorageId", (q) => q.eq("photoStorageId", storageId))
    .collect();
  if (prefsUsingFile.some((p) => p.userId !== userId)) {
    fail("FORBIDDEN", "Arquivo não pertence ao usuário.");
  }

  const announcements = await ctx.db.query("announcements").collect();
  if (announcements.some((a) => a.imageStorageIds.includes(storageId))) {
    fail("FORBIDDEN", "Arquivo não pertence ao usuário.");
  }
}

async function deleteOwnedStorage(
  ctx: MutationCtx,
  userId: Id<"users">,
  storageId: Id<"_storage">,
): Promise<void> {
  const owner = await ctx.db
    .query("storageOwners")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
  if (owner && owner.userId !== userId) {
    return;
  }
  const otherRefs = await ctx.db
    .query("userPrefs")
    .withIndex("by_photoStorageId", (q) => q.eq("photoStorageId", storageId))
    .collect();
  if (otherRefs.some((p) => p.userId !== userId)) {
    return;
  }
  if (owner) {
    await ctx.db.delete("storageOwners", owner._id);
  }
  await ctx.storage.delete(storageId);
}

/**
 * Troca a foto (arquivo já enviado ao storage pelo upload URL). Só imagem até 2 MB. A foto anterior da mesma linha sai do storage. Devolve a URL nova.
 */
export async function setPhoto(
  ctx: MutationCtx,
  userId: Id<"users">,
  client: Doc<"clients"> | null,
  storageId: Id<"_storage">,
): Promise<string | null> {
  const clientId = targetClientId(client);
  await assertCanUseStorageId(ctx, userId, storageId);
  const meta = await ctx.db.system.get("_storage", storageId);
  if (!meta) fail("NOT_FOUND", "Arquivo não encontrado.");
  // Erro desfaz a transação inteira: o arquivo recusado fica órfão no storage (sem dono).
  if (!meta.contentType?.startsWith("image/")) {
    fail("INVALID_PHOTO", "A foto tem de ser uma imagem.");
  }
  if (meta.size > MAX_PHOTO_BYTES) {
    fail("INVALID_PHOTO", "A foto tem de ter até 2 MB.");
  }

  const existingOwner = await ctx.db
    .query("storageOwners")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
  if (!existingOwner) {
    await ctx.db.insert("storageOwners", {
      storageId,
      userId,
      createdAt: Date.now(),
    });
  }

  const row = await prefsRow(ctx, userId, clientId);
  if (row?.photoStorageId && row.photoStorageId !== storageId) {
    await deleteOwnedStorage(ctx, userId, row.photoStorageId);
  }
  await upsertRow(ctx, userId, clientId, { photoStorageId: storageId });
  return await ctx.storage.getUrl(storageId);
}

export async function removePhoto(
  ctx: MutationCtx,
  userId: Id<"users">,
  client: Doc<"clients"> | null,
): Promise<void> {
  const clientId = targetClientId(client);
  const row = await prefsRow(ctx, userId, clientId);
  if (!row?.photoStorageId) return;
  await deleteOwnedStorage(ctx, userId, row.photoStorageId);
  await ctx.db.patch("userPrefs", row._id, { photoStorageId: undefined, updatedAt: Date.now() });
}

/** Nome e foto do usuário neste client, para `profile.name`/`profile.picture` do token. */
export async function identityForClient(
  ctx: Ctx,
  userId: Id<"users">,
  clientDocId: Id<"clients">,
): Promise<{ name?: string; picture?: string }> {
  const client = await ctx.db.get("clients", clientDocId);
  const prefs = await getEffectivePrefs(ctx, userId, client);
  const out: { name?: string; picture?: string } = {};
  if (prefs.name) out.name = prefs.name;
  if (prefs.photoUrl) out.picture = prefs.photoUrl;
  return out;
}

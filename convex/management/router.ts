import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { ManagementScope } from "../lib/managementScopes";
import { authenticate, type ManagementAuth } from "./auth";
import { apiError, apiJson, errorResponse } from "./response";

type Json = Record<string, unknown>;
type Ctx = { ctx: ActionCtx; auth: ManagementAuth; request: Request; url: URL; params: string[] };
type Route = {
  method: string;
  pattern: RegExp;
  scope: ManagementScope;
  handle: (c: Ctx) => Promise<Response>;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// ---------- validação de entrada ----------

function bad(message: string): never {
  throw new ConvexError({ code: "INVALID_REQUEST", message });
}

async function readBody(request: Request): Promise<Json> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    bad("O corpo tem de ser JSON válido.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    bad("O corpo tem de ser um objeto JSON.");
  }
  return parsed as Json;
}

/** Corpo opcional: vazio vale `{}`; se veio, tem de ser um objeto JSON. */
async function readOptionalBody(request: Request): Promise<Json> {
  const text = await request.clone().text();
  return text.trim() === "" ? {} : await readBody(request);
}

function str(body: Json, key: string, required: true): string;
function str(body: Json, key: string, required?: false): string | undefined;
function str(body: Json, key: string, required = false): string | undefined {
  const value = body[key];
  if (value === undefined) {
    if (required) bad(`O campo "${key}" é obrigatório.`);
    return undefined;
  }
  if (typeof value !== "string") bad(`O campo "${key}" tem de ser texto.`);
  return value;
}

/** Texto, ou `null` para limpar. */
function nullableStr(body: Json, key: string): string | null | undefined {
  return body[key] === null ? null : str(body, key);
}

function strList(body: Json, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((x) => typeof x !== "string")) {
    bad(`O campo "${key}" tem de ser uma lista de textos.`);
  }
  return value as string[];
}

function dimensions(body: Json): { dimension: string; entityId: Id<"entities"> }[] | undefined {
  const value = body.dimensions;
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) bad('O campo "dimensions" tem de ser uma lista.');
  return value.map((d) => {
    if (
      typeof d !== "object" ||
      d === null ||
      typeof (d as Json).dimension !== "string" ||
      typeof (d as Json).entityId !== "string"
    ) {
      bad('Cada item de "dimensions" precisa de "dimension" e "entityId".');
    }
    return {
      dimension: (d as Json).dimension as string,
      entityId: (d as Json).entityId as Id<"entities">,
    };
  });
}

type GrantBody = {
  profile: string;
  scopes?: string[];
  modifiers?: string[];
  dimensions?: { dimension: string; entityId: Id<"entities"> }[];
};

/** Um grant do corpo: `{profile, scopes?, modifiers?, dimensions?}`. */
function grantItem(raw: unknown, where: string): GrantBody {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    bad(`Cada item de "${where}" tem de ser um objeto.`);
  }
  const item = raw as Json;
  return {
    profile: str(item, "profile", true),
    scopes: strList(item, "scopes"),
    modifiers: strList(item, "modifiers"),
    dimensions: dimensions(item),
  };
}

function grantList(body: Json): GrantBody[] {
  if (!Array.isArray(body.grants)) bad('O campo "grants" tem de ser uma lista.');
  return body.grants.map((g) => grantItem(g, "grants"));
}

function page(url: URL): { numItems: number; cursor: string | null } {
  const raw = url.searchParams.get("limit");
  let numItems = DEFAULT_LIMIT;
  if (raw !== null) {
    numItems = Number(raw);
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > MAX_LIMIT) {
      bad(`"limit" tem de ser um inteiro de 1 a ${MAX_LIMIT}.`);
    }
  }
  return { numItems, cursor: url.searchParams.get("cursor") || null };
}

/** Roda a consulta paginada; erro que não é de domínio, com cursor informado, é cursor inválido. */
async function paged<T>(url: URL, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ConvexError) && url.searchParams.get("cursor")) bad("Cursor inválido.");
    throw err;
  }
}

function list<T>(data: T[], result: { isDone: boolean; continueCursor: string }): Response {
  return apiJson({ data, nextCursor: result.isDone ? null : result.continueCursor });
}

const notFound = (what: string) => apiError(404, "not_found", `${what} não existe.`);

// ---------- serialização (nunca expõe hash de token nem ids internos de outro escopo) ----------

const entityOut = (e: Doc<"entities">) => ({
  id: e._id,
  type: e.type,
  name: e.name,
  parentId: e.parentId ?? null,
  externalId: e.externalId ?? null,
});

const inviteOut = (i: Omit<Doc<"invites">, "tokenHash">) => ({
  id: i._id,
  email: i.email,
  profile: i.profile,
  scopes: i.scopes,
  modifiers: i.modifiers,
  dimensions: i.dimensions,
  status: i.status,
  expiresAt: i.expiresAt,
});

const grantOut = (g: Doc<"grants">) => ({
  id: g._id,
  profile: g.profile,
  scopes: g.scopes,
  modifiers: g.modifiers,
  dimensions: g.dimensions,
});

/** Origem gravada no audit log das mudanças que vêm por esta API. */
const ORIGIN = "management_api";

const actorOf = (auth: ManagementAuth) => ({ type: "client" as const, clientId: auth.client._id });

// ---------- rotas ----------

const ID = "([^/]+)";

const routes: Route[] = [
  // Entidades (do tenant)
  {
    method: "GET",
    pattern: /^entity-types$/,
    scope: "entities:read",
    handle: async ({ ctx, auth }) => {
      const types = await ctx.runQuery(internal.entities.listTypes, { tenantId: auth.tenant._id });
      return apiJson({ data: types.map((t) => ({ key: t.key, name: t.name })), nextCursor: null });
    },
  },
  {
    method: "GET",
    pattern: /^entities$/,
    scope: "entities:read",
    handle: async ({ ctx, auth, url }) => {
      const paginationOpts = page(url);
      const result = await paged(url, () =>
        ctx.runQuery(internal.entities.listPage, {
          tenantId: auth.tenant._id,
          type: url.searchParams.get("type") ?? undefined,
          paginationOpts,
        }),
      );
      return list(result.page.map(entityOut), result);
    },
  },
  {
    method: "POST",
    pattern: /^entities$/,
    scope: "entities:write",
    handle: async ({ ctx, auth, request }) => {
      const body = await readBody(request);
      const id = await ctx.runMutation(internal.entities.create, {
        actor: actorOf(auth),
        tenantId: auth.tenant._id,
        type: str(body, "type", true),
        name: str(body, "name", true),
        parentId: str(body, "parentId") as Id<"entities"> | undefined,
        externalId: str(body, "externalId"),
      });
      const entity = await ctx.runQuery(internal.management.store.getEntity, {
        tenantId: auth.tenant._id,
        id,
      });
      return apiJson({ data: entityOut(entity!) }, 201);
    },
  },
  {
    method: "GET",
    pattern: new RegExp(`^entities/${ID}$`),
    scope: "entities:read",
    handle: async ({ ctx, auth, params }) => {
      const entity = await ctx.runQuery(internal.management.store.getEntity, {
        tenantId: auth.tenant._id,
        id: params[0]!,
      });
      return entity ? apiJson({ data: entityOut(entity) }) : notFound("Entidade");
    },
  },
  {
    method: "PATCH",
    pattern: new RegExp(`^entities/${ID}$`),
    scope: "entities:write",
    handle: async ({ ctx, auth, request, params }) => {
      const found = await ctx.runQuery(internal.management.store.getEntity, {
        tenantId: auth.tenant._id,
        id: params[0]!,
      });
      if (!found) return notFound("Entidade");
      const body = await readBody(request);
      await ctx.runMutation(internal.entities.update, {
        actor: actorOf(auth),
        tenantId: auth.tenant._id,
        entityId: found._id,
        name: str(body, "name"),
        parentId: nullableStr(body, "parentId") as Id<"entities"> | null | undefined,
        externalId: nullableStr(body, "externalId"),
      });
      const entity = await ctx.runQuery(internal.management.store.getEntity, {
        tenantId: auth.tenant._id,
        id: found._id,
      });
      return apiJson({ data: entityOut(entity!) });
    },
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^entities/${ID}$`),
    scope: "entities:write",
    handle: async ({ ctx, auth, params }) => {
      const found = await ctx.runQuery(internal.management.store.getEntity, {
        tenantId: auth.tenant._id,
        id: params[0]!,
      });
      if (!found) return notFound("Entidade");
      await ctx.runMutation(internal.entities.remove, {
        actor: actorOf(auth),
        tenantId: auth.tenant._id,
        entityId: found._id,
      });
      return apiJson({ data: { id: found._id, deleted: true } });
    },
  },

  // Convites (só do próprio client)
  {
    method: "GET",
    pattern: /^invites$/,
    scope: "invites:read",
    handle: async ({ ctx, auth, url }) => {
      const paginationOpts = page(url);
      const result = await paged(url, () =>
        ctx.runQuery(internal.invites.listPendingByClient, {
          clientId: auth.client._id,
          paginationOpts,
        }),
      );
      return list(result.page.map(inviteOut), result);
    },
  },
  {
    method: "POST",
    pattern: /^invites$/,
    scope: "invites:write",
    handle: async ({ ctx, auth, request }) => {
      const body = await readBody(request);
      const expiresInSec = body.expiresInSec;
      if (expiresInSec !== undefined && typeof expiresInSec !== "number") {
        bad('O campo "expiresInSec" tem de ser número.');
      }
      const email = str(body, "email", true);
      // O token em claro não sai pela API: o link vai por e-mail para a pessoa convidada.
      const sent = await ctx.runAction(internal.invites.send, {
        actor: actorOf(auth),
        clientId: auth.client._id,
        email,
        profile: str(body, "profile", true),
        scopes: strList(body, "scopes"),
        modifiers: strList(body, "modifiers"),
        dimensions: dimensions(body),
        expiresInSec,
      });
      const invite = await ctx.runQuery(internal.management.store.getInvite, {
        clientId: auth.client._id,
        id: sent.inviteId,
      });
      return apiJson({ data: { ...inviteOut(invite!), emailSent: sent.emailSent } }, 201);
    },
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^invites/${ID}$`),
    scope: "invites:write",
    handle: async ({ ctx, auth, params }) => {
      const invite = await ctx.runQuery(internal.management.store.getInvite, {
        clientId: auth.client._id,
        id: params[0]!,
      });
      if (!invite) return notFound("Convite");
      await ctx.runMutation(internal.invites.revoke, {
        actor: actorOf(auth),
        inviteId: invite._id,
      });
      return apiJson({ data: { id: invite._id, status: "revoked" } });
    },
  },

  // Grants (só do próprio client)
  {
    method: "GET",
    pattern: /^grants$/,
    scope: "grants:read",
    handle: async ({ ctx, auth, url }) => {
      const userParam = url.searchParams.get("userId");
      if (userParam !== null) {
        const userId = await ctx.runQuery(internal.management.store.resolveUser, { id: userParam });
        const rows = userId
          ? [
              await ctx.runQuery(internal.management.store.grantsOfUser, {
                clientId: auth.client._id,
                userId,
              }),
            ].filter((r) => r.grants.length > 0)
          : [];
        return list(
          rows.map((r) => ({
            userId: r.userId,
            email: r.email,
            suspended: r.suspended,
            grants: r.grants.map(grantOut),
          })),
          { isDone: true, continueCursor: "" },
        );
      }
      const paginationOpts = page(url);
      const result = await paged(url, () =>
        ctx.runQuery(internal.grants.listUsersByClient, {
          clientId: auth.client._id,
          paginationOpts,
        }),
      );
      const suspended = new Set<string>(
        await ctx.runQuery(internal.management.store.suspendedAmong, {
          clientId: auth.client._id,
          userIds: result.page.map((r) => r.userId),
        }),
      );
      return list(
        result.page.map((r) => ({
          userId: r.userId,
          email: r.email,
          suspended: suspended.has(r.userId),
          grants: r.grants.map(grantOut),
        })),
        result,
      );
    },
  },
  {
    method: "PUT",
    pattern: new RegExp(`^grants/users/${ID}$`),
    scope: "grants:write",
    handle: async ({ ctx, auth, request, params }) => {
      const userId = await ctx.runQuery(internal.management.store.getTenantUser, {
        tenantId: auth.tenant._id,
        id: params[0]!,
      });
      if (!userId) return notFound("Usuário");
      const grants = grantList(await readBody(request));
      await ctx.runMutation(internal.grants.setForUserClient, {
        actor: actorOf(auth),
        auditOrigin: ORIGIN,
        clientId: auth.client._id,
        userId,
        grants,
      });
      const row = await ctx.runQuery(internal.management.store.grantsOfUser, {
        clientId: auth.client._id,
        userId,
      });
      return apiJson({
        data: {
          userId,
          email: row.email,
          suspended: row.suspended,
          grants: row.grants.map(grantOut),
        },
      });
    },
  },
  {
    method: "POST",
    pattern: /^grants$/,
    scope: "grants:write",
    handle: async ({ ctx, auth, request }) => {
      const body = await readBody(request);
      const userId = await ctx.runQuery(internal.management.store.resolveUser, {
        id: str(body, "userId", true),
      });
      if (!userId) return notFound("Usuário");
      const grantId = await ctx.runMutation(internal.grants.grant, {
        actor: actorOf(auth),
        clientId: auth.client._id,
        userId,
        profile: str(body, "profile", true),
        scopes: strList(body, "scopes"),
        modifiers: strList(body, "modifiers"),
        dimensions: dimensions(body),
      });
      const grant = await ctx.runQuery(internal.management.store.getGrant, {
        clientId: auth.client._id,
        id: grantId,
      });
      return apiJson({ data: { ...grantOut(grant!), userId } }, 201);
    },
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^grants/${ID}$`),
    scope: "grants:write",
    handle: async ({ ctx, auth, params }) => {
      const grant = await ctx.runQuery(internal.management.store.getGrant, {
        clientId: auth.client._id,
        id: params[0]!,
      });
      if (!grant) return notFound("Grant");
      await ctx.runMutation(internal.grants.revoke, {
        actor: actorOf(auth),
        grantId: grant._id,
      });
      return apiJson({ data: { id: grant._id, deleted: true } });
    },
  },

  // Suspensão por client (só de quem tem ou teve acesso neste client)
  {
    method: "POST",
    pattern: new RegExp(`^users/${ID}/suspend$`),
    scope: "grants:write",
    handle: async ({ ctx, auth, request, params }) => {
      const userId = await ctx.runQuery(internal.management.store.getClientUser, {
        clientId: auth.client._id,
        id: params[0]!,
      });
      if (!userId) return notFound("Usuário");
      const body = await readOptionalBody(request);
      await ctx.runMutation(internal.suspension.suspend, {
        actor: actorOf(auth),
        auditOrigin: ORIGIN,
        clientId: auth.client._id,
        userId,
        reason: str(body, "reason"),
      });
      return apiJson({ data: { userId, suspended: true } });
    },
  },
  {
    method: "POST",
    pattern: new RegExp(`^users/${ID}/reactivate$`),
    scope: "grants:write",
    handle: async ({ ctx, auth, params }) => {
      const userId = await ctx.runQuery(internal.management.store.getClientUser, {
        clientId: auth.client._id,
        id: params[0]!,
      });
      if (!userId) return notFound("Usuário");
      await ctx.runMutation(internal.suspension.reactivate, {
        actor: actorOf(auth),
        auditOrigin: ORIGIN,
        clientId: auth.client._id,
        userId,
      });
      return apiJson({ data: { userId, suspended: false } });
    },
  },

  // Notificações (só para quem tem grant no próprio client)
  {
    method: "POST",
    pattern: /^notifications$/,
    scope: "notifications:write",
    handle: async ({ ctx, auth, request }) => {
      const body = await readBody(request);
      const raw = body.audience;
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        bad('O campo "audience" é obrigatório: {"kind":"all"|"users"|"grants", ...}.');
      }
      const a = raw as Json;
      let audience:
        | { kind: "all" }
        | { kind: "users"; userIds: Id<"users">[] }
        | { kind: "grants"; profiles: string[]; scopes: string[] };
      if (a.kind === "all") audience = { kind: "all" };
      else if (a.kind === "users") {
        const ids = strList(a, "userIds");
        if (!ids) bad('"audience.userIds" é obrigatório para kind "users".');
        const resolved: Id<"users">[] = [];
        for (const id of ids) {
          const userId = await ctx.runQuery(internal.management.store.resolveUser, { id });
          if (!userId) return notFound(`Usuário ${id}`);
          resolved.push(userId);
        }
        audience = { kind: "users", userIds: resolved };
      } else if (a.kind === "grants") {
        audience = {
          kind: "grants",
          profiles: strList(a, "profiles") ?? [],
          scopes: strList(a, "scopes") ?? [],
        };
      } else {
        bad('"audience.kind" tem de ser "all", "users" ou "grants".');
      }
      const created = await ctx.runMutation(internal.notifications.create, {
        actor: actorOf(auth),
        clientId: auth.client._id,
        title: str(body, "title", true),
        body: str(body, "body", true),
        link: str(body, "link"),
        audience,
      });
      return apiJson(
        { data: { id: created.notificationId, recipientCount: created.recipientCount } },
        201,
      );
    },
  },
];

/** Rotas que o app NUNCA acessa (#9): criar client e mexer em accessSchema. */
const FORBIDDEN_AREAS = /^(clients|access-schema|access-schemas)(\/|$)/;

/**
 * `/t/<slug>/api/v1/<path>`: autentica, confere o escopo da rota e despacha.
 * Qualquer exceção vira `{ error, message }`.
 */
export async function handleManagementRequest(
  ctx: ActionCtx,
  slug: string,
  request: Request,
  path: string,
): Promise<Response> {
  try {
    const auth = await authenticate(ctx, slug, request);
    if (auth instanceof Response) return auth;

    if (FORBIDDEN_AREAS.test(path)) {
      return apiError(
        403,
        "forbidden",
        "O app não cria clients nem altera o accessSchema pela Management API.",
      );
    }

    const method = request.method.toUpperCase();
    const url = new URL(request.url);
    const matching = routes.filter((r) => r.pattern.test(path));
    if (matching.length === 0) return apiError(404, "not_found", `Rota inexistente: /${path}`);
    const route = matching.find((r) => r.method === method);
    if (!route) {
      return apiError(405, "method_not_allowed", `Método ${method} não permitido aqui.`, {
        Allow: [...new Set(matching.map((r) => r.method))].join(", "),
      });
    }
    if (!auth.scopes.has(route.scope)) {
      return apiError(403, "insufficient_scope", `Falta o escopo ${route.scope}.`, {
        "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${route.scope}"`,
      });
    }
    const params = (route.pattern.exec(path) ?? []).slice(1).map(decodeURIComponent);
    return await route.handle({ ctx, auth, request, url, params });
  } catch (err) {
    return errorResponse(err);
  }
}

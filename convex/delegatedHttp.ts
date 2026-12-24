import { ConvexError } from "convex/values";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { MAX_PAGE, byEmail, runInviteOrGrantScoped } from "./delegatedUsers";
import type { GrantInput } from "./grants";
import { verifyJwt } from "./keyring/actions";
import { tenantIssuer } from "./oidc/config";
import { buildStrictCorsHeaders } from "./oidc/cors";

function json(body: unknown, status = 200, cors: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

function errJson(code: string, message: string, status: number, cors: Record<string, string>) {
  return json({ error: code, message }, status, cors);
}

function statusForConvexError(code: string | undefined): number {
  if (code === "FORBIDDEN") return 403;
  if (code === "NOT_FOUND") return 404;
  return 400;
}

function parseGrants(raw: unknown): GrantInput[] | null {
  if (!Array.isArray(raw)) return null;
  const out: GrantInput[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const obj = item as Record<string, unknown>;
    if (typeof obj.profile !== "string") return null;
    out.push({
      profile: obj.profile,
      permissions: Array.isArray(obj.permissions) ? (obj.permissions as string[]) : undefined,
      dimensions: Array.isArray(obj.dimensions)
        ? (obj.dimensions as { dimension: string; entityId: Id<"entities"> }[])
        : undefined,
    });
  }
  return out;
}

type Paging = { cursor?: string; limit?: number };

function parsePaging(params: URLSearchParams): Paging | null {
  const cursor = params.get("cursor") || undefined;
  const raw = params.get("limit");
  if (raw === null) return { cursor };
  const limit = Number(raw);
  return Number.isInteger(limit) && limit > 0 ? { cursor, limit } : null;
}

/**
 * Com `limit` ou `cursor`, uma página. Sem nenhum dos dois, a lista inteira, como sempre foi: junta
 * as páginas aqui para nenhuma consulta passar dos limites do Convex.
 */
async function readPages<R extends { email: string | null }>(
  paging: Paging,
  read: (page: Paging) => Promise<{ rows: R[]; nextCursor: string | null }>,
): Promise<{ rows: R[]; nextCursor: string | null }> {
  if (paging.cursor !== undefined || paging.limit !== undefined) return await read(paging);
  const rows: R[] = [];
  let cursor: string | null = null;
  do {
    const page = await read({ cursor: cursor ?? undefined, limit: MAX_PAGE });
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { rows: rows.sort(byEmail), nextCursor: null };
}

/**
 * Endpoints HTTP autenticados pelo access token OIDC do usuário (`/t/<slug>/api/user-management/...`),
 * permitindo que o app embarque gestão de usuários respeitando `managesUsers` e as dimensões do gestor.
 */
export async function handleDelegatedUserRequest(
  ctx: ActionCtx,
  slug: string,
  request: Request,
  subpath: string,
): Promise<Response> {
  const origin = request.headers.get("origin");
  const allowed = origin
    ? await ctx.runQuery(internal.oidc.store.isTenantOriginAllowed, { slug, origin })
    : false;
  const cors = buildStrictCorsHeaders(origin, allowed, "GET, POST, PUT, OPTIONS");

  if (request.method.toUpperCase() === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  const header = request.headers.get("authorization");
  if (!header || !/^bearer\s+\S+/i.test(header)) {
    return errJson(
      "unauthorized",
      "Envie o access token no cabeçalho Authorization: Bearer.",
      401,
      cors,
    );
  }
  const token = header.replace(/^bearer\s+/i, "").trim();

  let aud: string | undefined;
  let typ: unknown;
  try {
    const decoded = decodeJwt(token);
    aud = typeof decoded.aud === "string" ? decoded.aud : decoded.aud?.[0];
    typ = decodeProtectedHeader(token).typ;
  } catch {
    return errJson("unauthorized", "Token malformado.", 401, cors);
  }
  if (typ !== "at+jwt") {
    return errJson("unauthorized", "Este endpoint exige um access token (at+jwt).", 401, cors);
  }
  if (!aud) return errJson("unauthorized", "Token sem audience.", 401, cors);

  const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
    slug,
    clientId: aud,
  });
  if (!resolved) return errJson("not_found", `Tenant "${slug}" não encontrado.`, 404, cors);
  const { tenant, client } = resolved;
  if (!client || client.disabled) {
    return errJson("unauthorized", "Token inválido para este tenant.", 401, cors);
  }

  const verified = await verifyJwt(ctx, token, {
    issuer: tenantIssuer(tenant.slug),
    audience: client.clientId,
  });
  if (!verified.valid) return errJson("unauthorized", "Token inválido ou expirado.", 401, cors);

  const payload = verified.payload;
  if (payload.client_credentials === true || typeof payload.sub !== "string") {
    return errJson("forbidden", "Este endpoint exige um access token de usuário.", 403, cors);
  }

  const actorUserId = payload.sub as Id<"users">;
  const method = request.method.toUpperCase();
  const clean = subpath.replace(/^\/+/, "").replace(/\/+$/, "");

  try {
    if (method === "GET" && (clean === "users" || clean === "invites")) {
      const paging = parsePaging(new URL(request.url).searchParams);
      if (!paging) {
        return errJson("invalid_request", '"limit" tem de ser um inteiro maior que 0.', 400, cors);
      }
      const who = { actorUserId, clientId: client._id };
      if (clean === "users") {
        const { rows, nextCursor } = await readPages(paging, async (page) => {
          const r = await ctx.runQuery(internal.delegatedUsers.scopedUsersPageInternal, {
            ...who,
            ...page,
          });
          return { rows: r.users, nextCursor: r.nextCursor };
        });
        return json({ users: rows, nextCursor }, 200, cors);
      }
      const { rows, nextCursor } = await readPages(paging, async (page) => {
        const r = await ctx.runQuery(internal.delegatedUsers.scopedInvitesPageInternal, {
          ...who,
          ...page,
        });
        return { rows: r.invites, nextCursor: r.nextCursor };
      });
      return json({ invites: rows, nextCursor }, 200, cors);
    }

    if (method === "GET" && clean === "entities") {
      const entities = await ctx.runQuery(internal.delegatedUsers.listScopedEntitiesInternal, {
        actorUserId,
        clientId: client._id,
      });
      return json({ entities }, 200, cors);
    }

    if (method === "POST" && clean === "users/invite") {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const grants = body ? parseGrants(body.grants) : null;
      if (!body || typeof body.email !== "string" || !grants) {
        return errJson("invalid_request", 'Informe "email" e "grants".', 400, cors);
      }
      const res = await runInviteOrGrantScoped(ctx, {
        actorUserId,
        clientId: client._id,
        email: body.email,
        name: typeof body.name === "string" ? body.name : undefined,
        grants,
        auditOrigin: "delegated_api",
      });
      return json(res, 201, cors);
    }

    const userGrantsMatch = /^users\/([^/]+)\/grants$/.exec(clean);
    if (method === "PUT" && userGrantsMatch) {
      const userId = userGrantsMatch[1] as Id<"users">;
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const grants = body ? parseGrants(body.grants) : null;
      if (!grants) return errJson("invalid_request", 'O campo "grants" é obrigatório.', 400, cors);
      const gv = await ctx.runMutation(internal.delegatedUsers.setScopedUserAccessInternal, {
        actorUserId,
        clientId: client._id,
        userId,
        grants,
        auditOrigin: "delegated_api",
      });
      return json({ gv }, 200, cors);
    }

    const inviteGrantsMatch = /^invites\/([^/]+)\/grants$/.exec(clean);
    if (method === "PUT" && inviteGrantsMatch) {
      const inviteId = inviteGrantsMatch[1] as Id<"tenantInvites">;
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const grants = body ? parseGrants(body.grants) : null;
      if (!grants) return errJson("invalid_request", 'O campo "grants" é obrigatório.', 400, cors);
      await ctx.runMutation(internal.delegatedUsers.setScopedInviteAccessInternal, {
        actorUserId,
        inviteId,
        clientId: client._id,
        grants,
        auditOrigin: "delegated_api",
      });
      return json({ ok: true }, 200, cors);
    }

    return errJson("not_found", `Rota não encontrada: /${clean}`, 404, cors);
  } catch (err) {
    if (err instanceof ConvexError) {
      const data = err.data as { code?: string; message?: string };
      return errJson(
        (data.code ?? "bad_request").toLowerCase(),
        data.message ?? "Requisição inválida.",
        statusForConvexError(data.code),
        cors,
      );
    }
    if (err instanceof Error && /Validator error|ArgumentValidationError/i.test(err.message)) {
      return errJson("invalid_request", "Parâmetro ou ID inválido.", 400, cors);
    }
    throw err;
  }
}

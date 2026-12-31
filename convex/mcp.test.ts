import mcpTest from "@convex-dev/mcp/test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest } from "../tests/auth/setup";
import { registerUser, signIn, SYSTEM } from "../tests/mfa/setup";

type RpcResponse = {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: {
    tools?: Array<{ name: string; description: string }>;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

function setupMcpTest() {
  process.env.CONVEX_SITE_URL = "https://test.convex.site";
  process.env.GATEKEY_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const authTest = createAuthTest();
  mcpTest.register(authTest.root);
  return authTest;
}

async function rpc(
  root: ReturnType<typeof createAuthTest>["root"],
  method: string,
  params: Record<string, unknown>,
  token?: string,
): Promise<{ status: number; body: RpcResponse }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await root.fetch("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: res.status, body: (await res.json()) as RpcResponse };
}

function parseToolJson(res: { status: number; body: RpcResponse }): unknown {
  expect(res.status).toBe(200);
  expect(res.body.error).toBeUndefined();
  expect(res.body.result?.isError).not.toBe(true);
  const text = res.body.result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text);
}

function parseToolError(res: { status: number; body: RpcResponse }): string {
  expect(res.status).toBe(200);
  expect(res.body.result?.isError).toBe(true);
  return res.body.result?.content?.[0]?.text ?? "";
}

describe("Servidor MCP do root", () => {
  test("exige sessão verificada (sem MFA pendente) no getUserId e token Bearer no /mcp", async () => {
    const authTest = setupMcpTest();
    const { root, client } = authTest;

    // Anônimo não cria API key
    await expect(client.action(api.mcp.createApiKey, { name: "anon" })).rejects.toThrow(
      /Not signed in/,
    );

    // Usuário com MFA pendente não cria API key
    const userId = await registerUser(authTest, "mfa-mcp@mmlo.app");
    const strictTenant = await root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "strict-key",
      name: "Strict Key",
      mfaPolicy: "required",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: strictTenant,
      userId,
      role: "admin",
    });
    const { as: pendingAs } = await signIn(client, "mfa-mcp@mmlo.app");
    await expect(pendingAs.action(api.mcp.createApiKey, { name: "pending" })).rejects.toThrow(
      /Not signed in/,
    );

    // Usuário verificado cria API key
    const verifiedUserId = await registerUser(authTest, "verified-mcp@mmlo.app");
    const { as: verifiedAs } = await signIn(client, "verified-mcp@mmlo.app");
    const { apiKey } = await verifiedAs.action(api.mcp.createApiKey, { name: "cli" });
    expect(apiKey).toBeTruthy();

    // Sem token -> 401; token inválido -> 401
    const unauth = await rpc(root, "tools/list", {});
    expect(unauth.status).toBe(401);
    const bad = await rpc(root, "tools/list", {}, "invalid-token");
    expect(bad.status).toBe(401);

    // Token válido -> lista todas as tools com descrições em pt-BR
    const listed = await rpc(root, "tools/list", {}, apiKey);
    expect(listed.status).toBe(200);
    const names = (listed.body.result?.tools ?? []).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "super_admins_list",
        "super_admins_add",
        "super_admins_remove",
        "me_list_apps",
        "me_get_profile",
        "me_update_profile",
        "me_list_sessions",
        "me_revoke_session",
        "tenants_me",
        "tenants_list",
        "tenants_create",
        "tenants_update",
        "clients_list",
        "clients_create",
        "clients_update",
        "clients_rotate_server_secret",
        "clients_remove_server_secret",
        "clients_rotate_secret",
        "access_schema_get",
        "access_schema_set",
        "entities_list_types",
        "entities_create_type",
        "entities_list_by_type",
        "entities_list_all",
        "entities_create",
        "entities_update",
        "entities_remove",
        "grants_list_users",
        "grants_grant",
        "grants_revoke",
        "users_list",
        "users_get_access",
        "users_set_app_access",
        "access_bulk_list",
        "access_bulk_preview_add",
        "access_bulk_add",
        "access_bulk_preview_revoke",
        "access_bulk_revoke",
        "users_suspend",
        "users_reactivate",
        "users_invite",
        "users_list_invites",
        "users_get_invite_access",
        "users_set_invite_access",
        "users_revoke_invite",
        "users_send_password_reset",
        "users_unlock_mfa",
        "users_set_tenant_role",
        "invites_list_pending",
        "invites_send",
        "invites_revoke",
        "access_list_pending",
        "access_approve",
        "access_reject",
        "audit_search",
        "audit_get_retention_days",
        "audit_set_retention_days",
        "keys_list",
      ]),
    );
    expect(verifiedUserId).toBeTruthy();

    // A pessoa vê e encerra as próprias sessões (#31); encerrar pede confirm: true.
    const other = await signIn(client, "verified-mcp@mmlo.app");
    const call = (name: string, args: Record<string, unknown>) =>
      rpc(root, "tools/call", { name, arguments: args }, apiKey);
    const before = parseToolJson(await call("me_list_sessions", {})) as { sessionId: string }[];
    expect(before.map((s) => s.sessionId)).toContain(other.sessionId);
    expect(
      parseToolError(
        await call("me_revoke_session", { sessionId: other.sessionId, confirm: false }),
      ),
    ).toBeTruthy();
    await call("me_revoke_session", { sessionId: other.sessionId, confirm: true });
    const after = parseToolJson(await call("me_list_sessions", {})) as { sessionId: string }[];
    expect(after.map((s) => s.sessionId)).not.toContain(other.sessionId);
  });

  test("aplica autorização (usuário comum, admin de outro tenant, super admin) e executa tools de todos os grupos com audit log", async () => {
    const authTest = setupMcpTest();
    const { root, client } = authTest;

    const superId = await registerUser(authTest, "super@mmlo.app");
    const adminAId = await registerUser(authTest, "admin-a@mmlo.app");
    const adminBId = await registerUser(authTest, "admin-b@mmlo.app");
    const memberId = await registerUser(authTest, "member@mmlo.app");
    const pendingUserId = await registerUser(authTest, "pending@mmlo.app");

    await root.mutation(internal.tenants.addSuperAdmin, { actor: SYSTEM, userId: superId });
    const tenantB = await root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "tenant-b",
      name: "Tenant B",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: tenantB,
      userId: adminBId,
      role: "admin",
    });

    const { as: asSuper } = await signIn(client, "super@mmlo.app");
    const { as: asAdminA } = await signIn(client, "admin-a@mmlo.app");
    const { as: asAdminB } = await signIn(client, "admin-b@mmlo.app");
    const { as: asMember } = await signIn(client, "member@mmlo.app");

    // Super admin exige MFA: simula verificação MFA concluída na sessão
    const superSession = await asSuper.query(api.auth.getCurrentSession, {});
    if (superSession?.sessionId) {
      await root.mutation(internal.authSession.markSessionMfaVerified, {
        sessionId: superSession.sessionId,
      });
    }

    const superKey = (await asSuper.action(api.mcp.createApiKey, { name: "super" })).apiKey;
    const adminAKey = (await asAdminA.action(api.mcp.createApiKey, { name: "admin-a" })).apiKey;
    const adminBKey = (await asAdminB.action(api.mcp.createApiKey, { name: "admin-b" })).apiKey;
    const memberKey = (await asMember.action(api.mcp.createApiKey, { name: "member" })).apiKey;

    // 1. Tenants: usuário comum bloqueado em tenants_create; super admin cria tenant A
    const forbiddenCreate = parseToolError(
      await rpc(
        root,
        "tools/call",
        { name: "tenants_create", arguments: { slug: "nope", name: "Nope" } },
        memberKey,
      ),
    );
    expect(forbiddenCreate).toContain("FORBIDDEN");

    const createdTenant = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "tenants_create", arguments: { slug: "tenant-a", name: "Tenant A" } },
        superKey,
      ),
    ) as { tenantId: Id<"tenants"> };
    const tenantA = createdTenant.tenantId;

    await root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: tenantA,
      userId: adminAId,
      role: "admin",
    });

    // Admin de outro tenant (B) não acessa tenant A
    const crossTenantErr = parseToolError(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        adminBKey,
      ),
    );
    expect(crossTenantErr).toContain("FORBIDDEN");

    // Usuário comum não acessa tenant A
    const memberErr = parseToolError(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        memberKey,
      ),
    );
    expect(memberErr).toContain("FORBIDDEN");

    // Admin A atualiza tenant A e lista seus tenants
    await rpc(
      root,
      "tools/call",
      { name: "tenants_update", arguments: { tenantId: tenantA, name: "Tenant A Editado" } },
      adminAKey,
    );
    const adminATenants = parseToolJson(
      await rpc(root, "tools/call", { name: "tenants_list", arguments: {} }, adminAKey),
    ) as Array<{ _id: string; name: string }>;
    expect(adminATenants.map((t) => t.name)).toEqual(["Tenant A Editado"]);

    // 2. Clients: criação confidencial retorna secret uma vez; listagem omite secretHash; rotação exige confirm: true
    const createdClient = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "clients_create",
          arguments: {
            tenantId: tenantA,
            name: "App Confidencial",
            publicId: "app-confidencial",
            type: "confidential",
            redirectUris: ["https://app.mmlo.app/cb"],
            signupMode: "open",
            backchannelLogoutUri: "https://app.mmlo.app/gatekey/logout",
            managementScopes: ["grants:read", "invites:write"],
          },
        },
        adminAKey,
      ),
    ) as { id: Id<"clients">; clientId: string; secret: string | null };
    expect(createdClient.secret).toBeTruthy();

    const clientsList = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<Record<string, unknown>>;
    expect(clientsList).toHaveLength(1);
    expect(clientsList[0]?.hasSecret).toBe(true);
    expect(clientsList[0]?.secretHash).toBeUndefined();
    expect(clientsList[0]?.backchannelLogoutUri).toBe("https://app.mmlo.app/gatekey/logout");
    expect(clientsList[0]?.managementScopes).toEqual(["grants:read", "invites:write"]);

    const badScope = await rpc(
      root,
      "tools/call",
      {
        name: "clients_update",
        arguments: { clientId: createdClient.id, managementScopes: ["clients:write"] },
      },
      adminAKey,
    );
    expect(parseToolError(badScope)).toMatch(/INVALID_MANAGEMENT_SCOPE|desconhecido/);
    await rpc(
      root,
      "tools/call",
      {
        name: "clients_update",
        arguments: {
          clientId: createdClient.id,
          backchannelLogoutUri: null,
          managementScopes: ["grants:write"],
        },
      },
      adminAKey,
    );
    const afterScopes = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<Record<string, unknown>>;
    expect(afterScopes[0]?.managementScopes).toEqual(["grants:write"]);
    const afterClear = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<Record<string, unknown>>;
    expect(afterClear[0]?.backchannelLogoutUri).toBeUndefined();

    // Cores dos botões do login: salva mesmo ruim de ler, mas avisa.
    const setColors = async (buttonFg: string) =>
      parseToolJson(
        await rpc(
          root,
          "tools/call",
          {
            name: "clients_update",
            arguments: {
              clientId: createdClient.id,
              loginPage: { accentColor: "#550910", buttonFg },
            },
          },
          adminAKey,
        ),
      ) as { loginPageWarnings?: string[] };
    expect((await setColors("#111111")).loginPageWarnings).toEqual([
      expect.stringContaining("texto do botão principal"),
    ]);
    expect((await setColors("#f9f1dd")).loginPageWarnings).toBeUndefined();

    const rotateNoConfirm = parseToolError(
      await rpc(
        root,
        "tools/call",
        {
          name: "clients_rotate_secret",
          arguments: { clientId: createdClient.id, confirm: false },
        },
        adminAKey,
      ),
    );
    expect(rotateNoConfirm).toContain("confirm");

    const rotated = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "clients_rotate_secret", arguments: { clientId: createdClient.id, confirm: true } },
        adminAKey,
      ),
    ) as { secret: string };
    expect(rotated.secret).toBeTruthy();
    expect(rotated.secret).not.toBe(createdClient.secret);

    // 3. Entidades
    await rpc(
      root,
      "tools/call",
      { name: "entities_create_type", arguments: { tenantId: tenantA, key: "loja", name: "Loja" } },
      adminAKey,
    );
    const loja = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "entities_create", arguments: { tenantId: tenantA, type: "loja", name: "Centro" } },
        adminAKey,
      ),
    ) as { entityId: Id<"entities"> };
    const lojas = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "entities_list_by_type", arguments: { tenantId: tenantA, type: "loja" } },
        adminAKey,
      ),
    ) as Array<{ name: string }>;
    expect(lojas.map((l) => l.name)).toEqual(["Centro"]);

    const todas = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "entities_list_all", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<{ _id: Id<"entities"> }>;
    expect(todas.map((e) => e._id)).toEqual([loja.entityId]);

    const lojaTemp = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "entities_create",
          arguments: {
            tenantId: tenantA,
            type: "loja",
            name: "Temporária",
            parentId: loja.entityId,
          },
        },
        adminAKey,
      ),
    ) as { entityId: Id<"entities"> };
    await rpc(
      root,
      "tools/call",
      {
        name: "entities_update",
        arguments: {
          tenantId: tenantA,
          entityId: lojaTemp.entityId,
          name: "Temp Editada",
          parentId: null,
        },
      },
      adminAKey,
    );
    const aposUpdate = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "entities_list_all", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<{ _id: Id<"entities">; name: string; parentId?: string }>;
    expect(aposUpdate.find((e) => e._id === lojaTemp.entityId)).toMatchObject({
      name: "Temp Editada",
    });
    expect(aposUpdate.find((e) => e._id === lojaTemp.entityId)?.parentId).toBeUndefined();

    const removeSemConfirm = await rpc(
      root,
      "tools/call",
      { name: "entities_remove", arguments: { tenantId: tenantA, entityId: lojaTemp.entityId } },
      adminAKey,
    );
    expect(
      removeSemConfirm.body.error ||
        (removeSemConfirm.body.result as { isError?: boolean })?.isError,
    ).toBeTruthy();

    await rpc(
      root,
      "tools/call",
      {
        name: "entities_remove",
        arguments: { tenantId: tenantA, entityId: lojaTemp.entityId, confirm: true },
      },
      adminAKey,
    );
    const aposRemove = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "entities_list_all", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<{ _id: Id<"entities"> }>;
    expect(aposRemove.map((e) => e._id)).toEqual([loja.entityId]);

    // 4. AccessSchema
    const schemaVersion = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "access_schema_set",
          arguments: {
            clientId: createdClient.id,
            profiles: [
              {
                key: "operador",
                name: "Operador",
                dimensions: ["loja"],
                permissions: ["read", "write"],
                defaultPermissions: ["read"],
              },
            ],
            permissions: [
              { key: "read", description: "Leitura" },
              { key: "write", description: "Escrita", requires: "read" },
            ],
            dimensions: [{ key: "loja", name: "Loja", entityType: "loja" }],
          },
        },
        adminAKey,
      ),
    ) as { version: number };
    expect(schemaVersion.version).toBe(1);

    const schemaRead = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "access_schema_get", arguments: { clientId: createdClient.id } },
        adminAKey,
      ),
    ) as {
      permissions: Array<{ key: string; requires?: string }>;
      profiles: Array<{ key: string; permissions?: string[]; defaultPermissions?: string[] }>;
    };
    expect(schemaRead.permissions).toEqual([
      { key: "read", description: "Leitura" },
      { key: "write", description: "Escrita", requires: "read" },
    ]);
    expect(schemaRead.profiles[0]).toMatchObject({
      key: "operador",
      permissions: ["read", "write"],
      defaultPermissions: ["read"],
    });

    // 5. Grants + confirm: true na revogação
    const granted = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "grants_grant",
          arguments: {
            clientId: createdClient.id,
            userId: memberId,
            profile: "operador",
            permissions: ["read"],
            dimensions: [{ dimension: "loja", entityId: loja.entityId }],
          },
        },
        adminAKey,
      ),
    ) as { grantId: Id<"grants"> };

    const usersWithGrants = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "grants_list_users", arguments: { clientId: createdClient.id } },
        adminAKey,
      ),
    ) as { page: Array<{ userId: string; grants: Array<{ permissions?: string[] }> }> };
    expect(usersWithGrants.page.map((u) => u.userId)).toEqual([memberId]);
    expect(usersWithGrants.page[0]?.grants[0]?.permissions).toEqual(["read"]);

    const revokeNoConfirm = parseToolError(
      await rpc(
        root,
        "tools/call",
        { name: "grants_revoke", arguments: { grantId: granted.grantId, confirm: false } },
        adminAKey,
      ),
    );
    expect(revokeNoConfirm).toContain("confirm");

    await rpc(
      root,
      "tools/call",
      { name: "grants_revoke", arguments: { grantId: granted.grantId, confirm: true } },
      adminAKey,
    );

    // 6. Convites + confirm: true na revogação
    const invite = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "invites_send",
          arguments: {
            clientId: createdClient.id,
            email: "convidado@mmlo.app",
            profile: "operador",
            permissions: ["read"],
            dimensions: [{ dimension: "loja", entityId: loja.entityId }],
          },
        },
        adminAKey,
      ),
    ) as { inviteId: Id<"invites">; token: string };
    expect(invite.token).toBeTruthy();

    await rpc(
      root,
      "tools/call",
      { name: "invites_revoke", arguments: { inviteId: invite.inviteId, confirm: true } },
      adminAKey,
    );

    // 7. Acessos pendentes + confirm: true na recusa
    await root.mutation(internal.access.resolveAccess, {
      userId: pendingUserId,
      clientId: createdClient.id,
    });
    const pendingList = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "access_list_pending", arguments: { clientId: createdClient.id } },
        adminAKey,
      ),
    ) as { page: Array<{ _id: Id<"clientAccess"> }> };
    expect(pendingList.page).toHaveLength(1);
    const accessId = pendingList.page[0]!._id;

    await rpc(
      root,
      "tools/call",
      { name: "access_reject", arguments: { accessId, reason: "Não autorizado", confirm: true } },
      adminAKey,
    );

    // 8. Audit log com filtros e origem "mcp" + retenção (super admin)
    const auditPage = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "audit_search", arguments: { tenantId: tenantA, action: "client.created" } },
        adminAKey,
      ),
    ) as {
      page: Array<{ actor: { type: string; userId?: string }; details?: { origin?: string } }>;
    };
    expect(auditPage.page).toHaveLength(1);
    expect(auditPage.page[0]?.actor).toEqual({ type: "user", userId: adminAId });
    expect(auditPage.page[0]?.details?.origin).toBe("mcp");

    await rpc(
      root,
      "tools/call",
      { name: "audit_set_retention_days", arguments: { days: 180 } },
      superKey,
    );
    const retention = parseToolJson(
      await rpc(root, "tools/call", { name: "audit_get_retention_days", arguments: {} }, superKey),
    ) as { days: number };
    expect(retention.days).toBe(180);

    // 9. Chaves de assinatura (super admin; só metadados)
    const keysForbidden = parseToolError(
      await rpc(root, "tools/call", { name: "keys_list", arguments: {} }, adminAKey),
    );
    expect(keysForbidden).toContain("FORBIDDEN");

    await root.action(internal.keyring.actions.rotate, {});
    const keys = parseToolJson(
      await rpc(root, "tools/call", { name: "keys_list", arguments: {} }, superKey),
    ) as Array<Record<string, unknown>>;
    expect(keys.length).toBeGreaterThanOrEqual(1);
    expect(keys[0]?.kid).toBeTruthy();
    expect(keys[0]?.privateKey).toBeUndefined();
    expect(keys[0]?.encryptedPrivateKey).toBeUndefined();

    // 10. Papel no tenant (Admin do tenant via MCP)
    const setRoleRes = parseToolJson(
      await rpc(
        root,
        "tools/call",
        {
          name: "users_set_tenant_role",
          arguments: { tenantId: tenantA, userId: adminAId, role: "admin" },
        },
        adminAKey,
      ),
    ) as { ok: boolean };
    expect(setRoleRes.ok).toBe(true);

    // 11. Personalização de página de login (loginPage) via MCP
    await rpc(
      root,
      "tools/call",
      {
        name: "clients_update",
        arguments: {
          clientId: createdClient.id,
          loginPage: {
            layout: "split",
            theme: "light",
            panelBg: "#550910",
            showGateKeyBadge: false,
            customCss: "[data-gk-auth='panel'] { padding: 3rem; }",
          },
        },
      },
      adminAKey,
    );
    const updatedClients = parseToolJson(
      await rpc(
        root,
        "tools/call",
        { name: "clients_list", arguments: { tenantId: tenantA } },
        adminAKey,
      ),
    ) as Array<{ _id: Id<"clients">; loginPage?: { layout?: string; panelBg?: string } }>;
    const updated = updatedClients.find((c) => c._id === createdClient.id);
    expect(updated?.loginPage?.layout).toBe("split");
    expect(updated?.loginPage?.panelBg).toBe("#550910");
  });
});

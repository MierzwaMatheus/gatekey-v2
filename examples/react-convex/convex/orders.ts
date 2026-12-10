import { requireAccess, type ConvexAuthCtxLike } from "@gatekey/convex/server";

/**
 * Exemplo de handler Convex protegido com `requireAccess`.
 * No seu app real, envolva esta função em `query(...)` ou `mutation(...)`
 * importado de `./_generated/server`.
 */
export async function listStoreOrdersHandler(
  ctx: ConvexAuthCtxLike,
  args: { storeId: string },
) {
  const { identity, access } = await requireAccess(ctx, {
    profile: "gerente",
    scope: "pedidos:ler",
    dimension: { unidade: args.storeId },
  });

  return {
    requestedBy: identity.subject,
    storeId: args.storeId,
    grantVersion: access.gv,
    orders: [],
  };
}

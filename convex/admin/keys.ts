import { internal } from "../_generated/api";
import { query } from "../_generated/server";
import { requireSuperAdmin } from "./auth";

export type SigningKeyMetadata = {
  kid: string;
  alg: "RS256" | "ES256";
  status: "pending" | "active" | "overlap" | "retired";
  createdAt: number;
  activatesAt: number;
  activatedAt?: number;
  supersededAt?: number;
  retiresAt?: number;
  retiredAt?: number;
};

export const list = query({
  args: {},
  handler: async (ctx): Promise<SigningKeyMetadata[]> => {
    await requireSuperAdmin(ctx);
    return await ctx.runQuery(internal.keyring.store.listKeys, {});
  },
});

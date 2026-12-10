import { fail } from "./errors";
import type { Mapper } from "./validators";

/** Claims que nenhum mapper pode criar, renomear nem sobrescrever (#13). */
export const RESERVED_CLAIMS = new Set(["gv", "iss", "aud", "sub", "exp"]);

function claimsTouched(m: Mapper): string[] {
  switch (m.kind) {
    case "rename":
      return [m.from, m.to];
    case "flattenGrants":
    case "fixedClaim":
    case "userAttribute":
      return [m.claim];
    case "block":
    case "preset":
      return [];
  }
}

export function assertMappers(mappers: Mapper[]) {
  for (const m of mappers) {
    for (const claim of claimsTouched(m)) {
      if (!claim) fail("INVALID_MAPPER", "Claim vazia em mapper.");
      if (RESERVED_CLAIMS.has(claim)) {
        fail("RESERVED_CLAIM", `A claim "${claim}" é intocável.`);
      }
    }
  }
}

import { ConvexError } from "convex/values";

/** Erro de domínio com código estável (o cliente decide pelo `code`). */
export function fail(code: string, message: string): never {
  throw new ConvexError({ code, message });
}

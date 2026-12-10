// Módulos do Convex para o convex-test, num lugar só. Arquivos com mais de um
// ponto no nome (este e os *.test.ts) ficam fora do bundle do Convex.
export const modules = import.meta.glob(["./**/*.{ts,js}", "!./**/*.test.ts", "!./**/*.d.ts"]);

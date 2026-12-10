import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vitest/config";

function convexWasmModulePlugin(): Plugin {
  return {
    name: "convex-wasm-module",
    enforce: "pre",
    load(id) {
      if (!id.endsWith(".wasm")) return null;
      const base64 = readFileSync(id).toString("base64");
      return `
        const bin = atob(${JSON.stringify(base64)});
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        export default new WebAssembly.Module(bytes);
      `;
    },
  };
}

export default defineConfig({
  test: {
    // Limite de CPU: vários agentes rodam testes ao mesmo tempo nesta máquina.
    maxWorkers: 4,
    projects: [
      {
        plugins: [convexWasmModulePlugin()],
        test: {
          name: "convex",
          environment: "edge-runtime",
          include: ["convex/**/*.test.ts"],
          server: {
            deps: {
              inline: ["convex-test", "password-hash-wasm"],
            },
          },
        },
      },
      {
        plugins: [convexWasmModulePlugin()],
        test: {
          name: "scripts",
          environment: "node",
          include: ["scripts/**/*.test.ts"],
          server: { deps: { inline: ["password-hash-wasm"] } },
        },
      },
      {
        test: {
          name: "packages",
          environment: "jsdom",
          include: ["packages/**/*.test.{ts,tsx}", "apps/**/*.test.{ts,tsx}"],
        },
      },
    ],
  },
});

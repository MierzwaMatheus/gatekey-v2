// Traz para o GateKey as contas de um app que usava Convex Auth 0.0.x (login próprio),
// com a mesma senha, e dá acesso ao app.
//
//   node scripts/migrate-legacy-auth/run.ts --source <pasta do app> --client <id Convex do client>
//        [--profile usuario | --roles-table userRoles] [--source-prod] [--target-prod] [--dry-run]
//
// `--roles-table` lê o papel de cada pessoa de uma tabela do app (`{userId, role, suspendedAt?}`,
// como a `userRoles` do Rubrica): o papel vira o perfil e quem estava suspenso fica suspenso no
// app. Quem não tem linha na tabela não é importado.
//
// O que faz, por conta com senha no app antigo:
// 1. cria a conta no GateKey (`migrations:createLegacyUser`); quem já tem conta fica como está;
// 2. grava o e-mail verificado e a senha convertida direto nos componentes de login
//    (`convex import --append`);
// 3. dá o perfil escolhido no client, se a pessoa ainda não tem acesso a ele.
// Os hashes passam só por um arquivo temporário, apagado no fim.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBcrypt, luciaScryptToPHC } from "./legacyPassword.ts";
import { accessFromRoles } from "./roleSource.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const sourceDir = arg("source");
const clientId = arg("client");
const profile = arg("profile") ?? "usuario";
const sourceName = arg("name") ?? "legacy";
const sourceProd = flag("source-prod");
const targetProd = flag("target-prod");
const dryRun = flag("dry-run");
const rolesTable = arg("roles-table");
if (!sourceDir || !clientId) {
  console.error("Uso: --source <pasta do app antigo> --client <id Convex do client no GateKey>");
  process.exit(1);
}
const gatekeyDir = new URL("../..", import.meta.url).pathname;

function convex(cwd: string, prod: boolean, args: string[]): string {
  return execFileSync("npx", ["convex", ...args, ...(prod ? ["--prod"] : [])], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
const jsonLines = (out: string) =>
  out
    .split("\n")
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => JSON.parse(l) as Record<string, unknown>);

// `--accounts-file` lê as contas de um arquivo (mesmo formato do `convex data`), para testes e
// para logins fora do Convex. Cada linha: `{provider: "password", providerAccountId: <e-mail>,
// secret: <hash>, name?, profile?}`. O hash pode ser lucia Scrypt ou bcrypt (Supabase).
const accountsFile = arg("accounts-file");
const accounts = jsonLines(
  accountsFile
    ? readFileSync(accountsFile, "utf8")
    : convex(sourceDir, sourceProd, [
        "data",
        "authAccounts",
        "--format",
        "jsonLines",
        "--limit",
        "10000",
      ]),
).filter((a) => a.provider === "password");
const oldUsers = new Map(
  accountsFile
    ? []
    : jsonLines(
        convex(sourceDir, sourceProd, [
          "data",
          "users",
          "--format",
          "jsonLines",
          "--limit",
          "10000",
        ]),
      ).map((u) => [u._id as string, u]),
);

const roleAccess = rolesTable
  ? accessFromRoles(
      jsonLines(
        convex(sourceDir, sourceProd, [
          "data",
          rolesTable,
          "--format",
          "jsonLines",
          "--limit",
          "10000",
        ]),
      ),
    )
  : null;

const emails: Record<string, unknown>[] = [];
const passwords: Record<string, unknown>[] = [];
const report: string[] = [];

for (const acc of accounts) {
  const email = String(acc.providerAccountId);
  const old = oldUsers.get(String(acc.userId));
  const givenName = old?.name ?? acc.name;
  const name = typeof givenName === "string" ? givenName : undefined;
  const legacy = roleAccess?.get(String(acc.userId));
  if (roleAccess && !legacy) {
    report.push(`${email}: sem papel no app, não importado`);
    continue;
  }
  const userProfile = legacy?.profile ?? (typeof acc.profile === "string" ? acc.profile : profile);
  const secret = String(acc.secret);
  const bcrypt = isBcrypt(secret);
  const phc = bcrypt ? null : await luciaScryptToPHC(secret);
  if (dryRun) {
    report.push(
      `${email}: seria importado como ${userProfile}${legacy?.suspended ? " (suspenso)" : ""}`,
    );
    continue;
  }
  const res = JSON.parse(
    convex(gatekeyDir, targetProd, [
      "run",
      "migrations:createLegacyUser",
      JSON.stringify({ email, name, source: sourceName }),
    ]),
  ) as { userId: string; created: boolean };

  if (res.created) {
    emails.push({
      email,
      normalizedEmail: email.toLowerCase().normalize("NFC"),
      userId: res.userId,
      isPrimary: true,
    });
    if (phc !== null) {
      passwords.push({ userId: res.userId, passwordHashPHC: phc });
    } else {
      convex(gatekeyDir, targetProd, [
        "run",
        "legacyPasswords:importBcrypt",
        JSON.stringify({ userId: res.userId, hash: secret }),
      ]);
    }
  }

  const grants = JSON.parse(
    convex(gatekeyDir, targetProd, [
      "run",
      "grants:listForUserClient",
      JSON.stringify({ userId: res.userId, clientId }),
    ]),
  ) as unknown[];
  if (grants.length === 0) {
    convex(gatekeyDir, targetProd, [
      "run",
      "grants:setForUserClient",
      JSON.stringify({
        actor: { type: "system" },
        auditOrigin: `migration:${sourceName}`,
        clientId,
        userId: res.userId,
        grants: [{ profile: userProfile }],
      }),
    ]);
    if (legacy?.suspended) {
      convex(gatekeyDir, targetProd, [
        "run",
        "suspension:suspend",
        JSON.stringify({
          actor: { type: "system" },
          auditOrigin: `migration:${sourceName}`,
          clientId,
          userId: res.userId,
          reason: "suspenso no app antigo",
        }),
      ]);
    }
  }
  report.push(
    `${email}: ${res.created ? "conta criada com a senha antiga" : "já tinha conta (senha mantida)"}` +
      `${grants.length === 0 ? `, acesso ${userProfile}${legacy?.suspended ? " (suspenso)" : ""}` : ", acesso já existia"}`,
  );
}

if (!dryRun && emails.length > 0) {
  const dir = mkdtempSync(join(tmpdir(), "gk-migracao-"));
  try {
    const write = (file: string, rows: Record<string, unknown>[]) => {
      const path = join(dir, file);
      writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
      return path;
    };
    const imp = (component: string, table: string, path: string) =>
      convex(gatekeyDir, targetProd, [
        "import",
        "--component",
        component,
        "--table",
        table,
        "--append",
        "--format",
        "jsonLines",
        "-y",
        path,
      ]);
    imp("authEmail", "verifiedEmails", write("emails.jsonl", emails));
    if (passwords.length > 0) {
      imp("authPassword", "passwords", write("passwords.jsonl", passwords));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(report.join("\n"));

import { ConvexError } from "convex/values";
import { fail } from "./errors";
import type { Mapper, MapperTarget } from "./validators";

/**
 * Claims que nenhum mapper pode criar, renomear nem sobrescrever (#13): as do protocolo
 * (`iss`, `aud`, `sub`, `exp`, `iat`, `jti`, `nbf`, `nonce`, `auth_time`, `scope`, `azp`),
 * a versão dos grants (`gv`) e o aviso de token reduzido (`gk_truncated`).
 */
export const RESERVED_CLAIMS = new Set([
  "gv",
  "iss",
  "aud",
  "sub",
  "exp",
  "iat",
  "jti",
  "nbf",
  "nonce",
  "auth_time",
  "scope",
  "azp",
  "client_credentials",
  "gk_truncated",
]);

export const MAX_MAPPERS = 50;
export const MAX_FIXED_VALUE_BYTES = 2048;
const MAX_CLAIM_LENGTH = 64;
const MAX_TEMPLATE_LENGTH = 200;
const SEGMENT = /^[A-Za-z0-9_:\-/$]+$/;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
export const DIMENSION_FIELDS = ["id", "externalId", "name", "type"] as const;
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Divide um caminho "a.b.c" em segmentos, ou `null` se algum for inválido. */
export function splitPath(path: string): string[] | null {
  if (!path || path.length > MAX_CLAIM_LENGTH) return null;
  const parts = path.split(".");
  for (const p of parts) {
    if (!SEGMENT.test(p) || FORBIDDEN_SEGMENTS.has(p)) return null;
  }
  return parts;
}

export function mapperTargets(m: Mapper): MapperTarget[] {
  return m.targets ?? ["access_token"];
}

/** Partes do molde: texto fixo ou marcador (`profile` / `dimension.<key>[.<campo>]`). */
export type TemplatePart =
  | { text: string }
  | { profile: true }
  | { dimension: string; field: (typeof DIMENSION_FIELDS)[number] | "value" };

/** Lê o molde do flattenGrants; devolve a mensagem de erro em vez de lançar. */
export function parseTemplate(template: string): TemplatePart[] | string {
  if (!template || template.length > MAX_TEMPLATE_LENGTH) {
    return `molde vazio ou com mais de ${MAX_TEMPLATE_LENGTH} caracteres.`;
  }
  const outside = template.replace(PLACEHOLDER, "");
  if (outside.includes("{") || outside.includes("}")) {
    return `molde "${template}" tem chave sem fechar.`;
  }
  const parts: TemplatePart[] = [];
  let last = 0;
  let placeholders = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (match.index > last) parts.push({ text: template.slice(last, match.index) });
    last = match.index + match[0].length;
    placeholders++;
    const inner = match[1] ?? "";
    if (inner === "profile") {
      parts.push({ profile: true });
      continue;
    }
    const seg = inner.split(".");
    const [head, key, field] = seg;
    const fieldOk =
      field === undefined || (DIMENSION_FIELDS as readonly string[]).includes(field);
    if (head !== "dimension" || !key || !SEGMENT.test(key) || seg.length > 3 || !fieldOk) {
      return (
        `molde "${template}": marcador {${inner}} desconhecido. Use {profile}, ` +
        `{dimension.<chave>} ou {dimension.<chave>.<${DIMENSION_FIELDS.join("|")}>}.`
      );
    }
    parts.push({
      dimension: key,
      field: (field as (typeof DIMENSION_FIELDS)[number] | undefined) ?? "value",
    });
  }
  if (last < template.length) parts.push({ text: template.slice(last) });
  if (placeholders === 0) {
    return `molde "${template}" sem marcador: use {profile} ou {dimension.<chave>}.`;
  }
  return parts;
}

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

function jsonSize(value: unknown): number | null {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? null : new TextEncoder().encode(json).length;
  } catch {
    return null;
  }
}

function assertMapper(m: Mapper, label: string) {
  const bad = (msg: string): never => fail("INVALID_MAPPER", `${label}: ${msg}`);

  if (m.targets !== undefined) {
    if (m.targets.length === 0) bad("targets não pode ser vazio (omita para só o access token).");
    if (new Set(m.targets).size !== m.targets.length) bad("targets repetido.");
  }

  for (const claim of claimsTouched(m)) {
    const root = claim.split(".")[0] ?? "";
    if (RESERVED_CLAIMS.has(root)) {
      fail("RESERVED_CLAIM", `${label}: a claim "${root}" é intocável.`);
    }
    if (!splitPath(claim)) {
      bad(
        `nome de claim inválido "${claim}" (até ${MAX_CLAIM_LENGTH} caracteres, ` +
          `letras, números, _ - : / $, níveis separados por ponto).`,
      );
    }
  }

  switch (m.kind) {
    case "rename":
      if (m.from === m.to) bad(`origem e destino iguais ("${m.from}").`);
      return;
    case "flattenGrants": {
      const parsed = parseTemplate(m.template);
      if (typeof parsed === "string") bad(parsed);
      return;
    }
    case "fixedClaim": {
      const size = jsonSize(m.value);
      if (size === null || m.value === undefined) bad("valor da claim fixa vazio ou não é JSON.");
      else if (size > MAX_FIXED_VALUE_BYTES) {
        bad(`valor da claim fixa com ${size} bytes (máximo ${MAX_FIXED_VALUE_BYTES}).`);
      }
      return;
    }
    case "userAttribute": {
      const [head, ...rest] = m.path.split(".");
      if (head !== "metadata" || rest.length === 0 || !splitPath(rest.join("."))) {
        bad(`caminho "${m.path}" inválido: use "metadata.<campo>" (ex.: metadata.departamento).`);
      }
      return;
    }
    case "block":
    case "preset":
      return;
  }
}

/** Valida a config de mappers ao criar/editar o client. Lança na primeira falha. */
export function assertMappers(mappers: Mapper[]) {
  if (mappers.length > MAX_MAPPERS) {
    fail("INVALID_MAPPER", `No máximo ${MAX_MAPPERS} mappers por client (${mappers.length}).`);
  }
  mappers.forEach((m, i) => assertMapper(m, `Mapper ${i + 1} (${m.kind})`));
}

/** Mesma regra da validação, sem lançar: na emissão, mapper recusado é ignorado. */
export function isMapperAllowed(m: Mapper): boolean {
  try {
    assertMapper(m, m.kind);
    return true;
  } catch (err) {
    if (err instanceof ConvexError) return false;
    throw err;
  }
}

import type { FunctionReturnType } from "convex/server";
import type { api, Doc, Id } from "../../lib/convexApi";

export type ClientSummary = FunctionReturnType<typeof api.admin.clients.listByTenant>[number];

export type DimensionDraft = {
  key: string;
  name: string;
  entityType: string;
  /** Outros tipos aceitos além do principal (ex.: área ou departamento). */
  extraTypes?: string[];
  dependsOn: string;
  /** Trava: ids das entidades dentro das quais a escolha tem de estar. */
  within?: string[];
};

/** Tipos que a dimensão aceita. */
export function dimensionTypeKeys(d: {
  entityType: string;
  entityTypes?: string[];
  extraTypes?: string[];
}): string[] {
  if (d.entityTypes && d.entityTypes.length > 0) return d.entityTypes;
  return [d.entityType, ...(d.extraTypes ?? []).filter((t) => t !== d.entityType)];
}

/**
 * Entidades que cabem na dimensão: de um tipo aceito e, havendo trava, dentro de uma
 * das entidades travadas (em qualquer profundidade).
 */
export function dimensionCandidates<E extends { _id: string; type: string; parentId?: string }>(
  def: { entityType: string; entityTypes?: string[]; extraTypes?: string[]; within?: string[] },
  entities: readonly E[],
): E[] {
  const types = new Set(dimensionTypeKeys(def));
  const byId = new Map(entities.map((e) => [e._id, e]));
  const roots = def.within && def.within.length > 0 ? new Set(def.within) : null;
  const inside = (e: E) => {
    let cur: E | undefined = e;
    for (let depth = 0; cur && depth < 32; depth++) {
      if (roots!.has(cur._id)) return true;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return false;
  };
  return entities.filter((e) => types.has(e.type) && (!roots || inside(e)));
}

export type ProfileDraft = {
  key: string;
  name: string;
  description: string;
  dimensions: string[];
  multiple: string[];
  /** `undefined` = aceita todos os modificadores do app. Array = apenas os listados. */
  modifiers?: string[];
  exclusive?: boolean;
  atLeastOne?: boolean;
  managesUsers?: boolean;
  defaultScopes: string[];
};

export type ScopeDraft = {
  key: string;
  description: string;
};

export type ModifierDraft = {
  key: string;
  description: string;
  requires: string;
};

export type SchemaDraft = {
  dimensions: DimensionDraft[];
  profiles: ProfileDraft[];
  scopes: ScopeDraft[];
  modifiers: ModifierDraft[];
};

export type SchemaValidationResult = {
  valid: boolean;
  globalErrors: string[];
  dimensions: Record<number, string[]>;
  profiles: Record<number, string[]>;
  scopes: Record<number, string[]>;
  modifiers: Record<number, string[]>;
};

const KEY_REGEX = /^[a-z][a-z0-9_:.-]{0,63}$/;

/** Gera uma chave válida a partir de um nome legível (ex.: "Gerente Regional" -> "gerente_regional"). */
export function slugifyKey(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "";
  const normalized = trimmed
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_:.-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!normalized) return "";
  const withPrefix = /^[a-z]/.test(normalized) ? normalized : `item_${normalized}`;
  return withPrefix.slice(0, 64);
}

export const EMPTY_SCHEMA_DRAFT: SchemaDraft = {
  dimensions: [],
  profiles: [],
  scopes: [],
  modifiers: [],
};

export const GUIDE_EXAMPLE_SCHEMA: SchemaDraft = {
  dimensions: [
    { key: "regional", name: "Regional", entityType: "regional", dependsOn: "" },
    { key: "loja", name: "Loja", entityType: "loja", dependsOn: "regional" },
  ],
  profiles: [
    {
      key: "gerente",
      name: "Gerente",
      description: "Gerencia uma regional e uma ou mais lojas dela",
      dimensions: ["regional", "loja"],
      multiple: ["loja"],
      exclusive: false,
      defaultScopes: ["read"],
    },
    {
      key: "admin",
      name: "Administrador geral",
      description: "Acesso completo ao app e gestão de usuários",
      dimensions: [],
      multiple: [],
      exclusive: true,
      atLeastOne: true,
      managesUsers: true,
      defaultScopes: ["read", "write"],
    },
  ],
  scopes: [
    { key: "read", description: "Visualizar dados" },
    { key: "write", description: "Criar e editar registros" },
  ],
  modifiers: [
    { key: "export", description: "Exportar relatórios", requires: "" },
    { key: "approve", description: "Aprovar solicitações", requires: "export" },
  ],
};

export type SchemaPresetId = "simple" | "levels" | "matrix";

export type SchemaPreset = {
  id: SchemaPresetId;
  title: string;
  subtitle: string;
  description: string;
  build: (entityTypes: Array<{ key: string; name: string }>) => SchemaDraft;
};

export const SCHEMA_PRESETS: Record<SchemaPresetId, SchemaPreset> = {
  simple: {
    id: "simple",
    title: "Acesso simples",
    subtitle: "Entra ou não entra no app",
    description: "Ideal para apps sem níveis internos: um único perfil libera a entrada.",
    build: () => ({
      dimensions: [],
      profiles: [
        {
          key: "usuario",
          name: "Usuário",
          description: "Acesso padrão ao aplicativo",
          dimensions: [],
          multiple: [],
          exclusive: true,
          defaultScopes: [],
        },
      ],
      scopes: [],
      modifiers: [],
    }),
  },
  levels: {
    id: "levels",
    title: "Níveis de acesso",
    subtitle: "Papéis globais (Admin, Editor, Leitor)",
    description: "Cada pessoa recebe um nível no app inteiro, com permissões e extras.",
    build: () => ({
      dimensions: [],
      profiles: [
        {
          key: "admin",
          name: "Administrador",
          description: "Controle total e gestão de pessoas",
          dimensions: [],
          multiple: [],
          exclusive: true,
          atLeastOne: true,
          managesUsers: true,
          defaultScopes: ["read", "write"],
        },
        {
          key: "editor",
          name: "Editor",
          description: "Pode visualizar e alterar conteúdos",
          dimensions: [],
          multiple: [],
          exclusive: true,
          defaultScopes: ["read", "write"],
        },
        {
          key: "leitor",
          name: "Leitor",
          description: "Apenas visualização",
          dimensions: [],
          multiple: [],
          exclusive: true,
          defaultScopes: ["read"],
        },
      ],
      scopes: [
        { key: "read", description: "Visualizar" },
        { key: "write", description: "Editar" },
      ],
      modifiers: [{ key: "export", description: "Exportar dados", requires: "" }],
    }),
  },
  matrix: {
    id: "matrix",
    title: "Acesso por entidade",
    subtitle: "Perfis ligados a Loja, Unidade, Área...",
    description:
      "A pessoa pode ter um papel em uma unidade específica e outro papel em outra unidade.",
    build: (entityTypes) => {
      const first = entityTypes[0] ?? { key: "unidade", name: "Unidade" };
      return {
        dimensions: [{ key: first.key, name: first.name, entityType: first.key, dependsOn: "" }],
        profiles: [
          {
            key: "gestor",
            name: "Gestor",
            description: `Gerencia uma ou mais entidades de ${first.name}`,
            dimensions: [first.key],
            multiple: [first.key],
            exclusive: false,
            defaultScopes: ["read", "write"],
          },
          {
            key: "admin",
            name: "Administrador geral",
            description: "Acesso global ao app",
            dimensions: [],
            multiple: [],
            exclusive: true,
            managesUsers: true,
            defaultScopes: ["read", "write"],
          },
        ],
        scopes: [
          { key: "read", description: "Visualizar" },
          { key: "write", description: "Editar" },
        ],
        modifiers: [{ key: "export", description: "Exportar relatórios", requires: "" }],
      };
    },
  },
};

function pushErr(bucket: Record<number, string[]>, idx: number, msg: string) {
  bucket[idx] ??= [];
  if (!bucket[idx].includes(msg)) bucket[idx].push(msg);
}

function validateKeyList(items: { key: string }[], what: string, bucket: Record<number, string[]>) {
  const seen = new Map<string, number>();
  items.forEach((item, idx) => {
    const key = item.key.trim();
    if (!key) {
      pushErr(bucket, idx, `${what}: informe uma chave (ex.: admin).`);
      return;
    }
    if (!KEY_REGEX.test(key)) {
      pushErr(
        bucket,
        idx,
        `Chave "${key}" inválida: comece com letra minúscula e use a-z, 0-9, _ : . -`,
      );
    }
    const prev = seen.get(key);
    if (prev !== undefined) {
      pushErr(bucket, idx, `Chave "${key}" repetida em ${what}.`);
      pushErr(bucket, prev, `Chave "${key}" repetida em ${what}.`);
    } else {
      seen.set(key, idx);
    }
  });
}

/** Valida o rascunho em tempo real, apontando erros diretamente no bloco correspondente. */
export function validateSchemaDraft(draft: SchemaDraft): SchemaValidationResult {
  const dimensions: Record<number, string[]> = {};
  const profiles: Record<number, string[]> = {};
  const scopes: Record<number, string[]> = {};
  const modifiers: Record<number, string[]> = {};
  const globalErrors: string[] = [];

  validateKeyList(draft.dimensions, "Dimensão", dimensions);
  validateKeyList(draft.profiles, "Perfil", profiles);
  validateKeyList(draft.scopes, "Escopo", scopes);
  validateKeyList(draft.modifiers, "Modificador", modifiers);

  const dimMap = new Map(draft.dimensions.map((d) => [d.key.trim(), d]));
  draft.dimensions.forEach((d, idx) => {
    if (!d.entityType.trim()) {
      pushErr(dimensions, idx, "Escolha um tipo de entidade.");
    }
    const dep = d.dependsOn.trim();
    if (!dep) return;
    if (dep === d.key.trim()) {
      pushErr(dimensions, idx, "Uma dimensão não pode depender de si mesma.");
      return;
    }
    if (!dimMap.has(dep)) {
      pushErr(dimensions, idx, `Depende de "${dep}", que não existe.`);
      return;
    }
    const visited = new Set<string>([d.key.trim()]);
    let cur: string | undefined = dep;
    while (cur) {
      if (visited.has(cur)) {
        pushErr(dimensions, idx, `Ciclo de dependência envolvendo "${d.key.trim()}".`);
        break;
      }
      visited.add(cur);
      cur = dimMap.get(cur)?.dependsOn.trim() || undefined;
    }
  });

  const modMap = new Map(draft.modifiers.map((m) => [m.key.trim(), m]));
  draft.modifiers.forEach((m, idx) => {
    const req = m.requires.trim();
    if (!req) return;
    if (req === m.key.trim()) {
      pushErr(modifiers, idx, "Não pode exigir a si mesmo.");
      return;
    }
    if (!modMap.has(req)) {
      pushErr(modifiers, idx, `Exige "${req}", que não existe.`);
      return;
    }
    const visited = new Set<string>([m.key.trim()]);
    let cur: string | undefined = req;
    while (cur) {
      if (visited.has(cur)) {
        pushErr(modifiers, idx, `Ciclo de exigência envolvendo "${m.key.trim()}".`);
        break;
      }
      visited.add(cur);
      cur = modMap.get(cur)?.requires.trim() || undefined;
    }
  });

  const scopeKeys = new Set(draft.scopes.map((s) => s.key.trim()).filter(Boolean));
  const modKeys = new Set(draft.modifiers.map((m) => m.key.trim()).filter(Boolean));

  draft.profiles.forEach((p, idx) => {
    const ownDims = new Set(p.dimensions);
    for (const dk of p.dimensions) {
      const def = dimMap.get(dk);
      if (!def) {
        pushErr(profiles, idx, `Usa dimensão "${dk}" que não existe.`);
        continue;
      }
      const dep = def.dependsOn.trim();
      if (dep && !ownDims.has(dep)) {
        pushErr(
          profiles,
          idx,
          `Usa "${dk}", que depende de "${dep}". Adicione "${dep}" a este perfil.`,
        );
      }
    }
    for (const mk of p.multiple) {
      if (!ownDims.has(mk)) {
        pushErr(profiles, idx, `"${mk}" marcada como múltiplas entidades não está no perfil.`);
      }
    }
    for (const modKey of p.modifiers ?? []) {
      if (!modKeys.has(modKey)) {
        pushErr(profiles, idx, `Usa modificador "${modKey}" que não existe.`);
      }
    }
    for (const sk of p.defaultScopes) {
      if (!scopeKeys.has(sk)) {
        pushErr(profiles, idx, `Escopo padrão "${sk}" não existe nos escopos do app.`);
      }
    }
  });

  const hasBucketErrors = (b: Record<number, string[]>) =>
    Object.values(b).some((list) => list.length > 0);
  const valid =
    globalErrors.length === 0 &&
    !hasBucketErrors(dimensions) &&
    !hasBucketErrors(profiles) &&
    !hasBucketErrors(scopes) &&
    !hasBucketErrors(modifiers);

  return { valid, globalErrors, dimensions, profiles, scopes, modifiers };
}

export function fromSchemaDoc(schema: Doc<"accessSchemas"> | null | undefined): SchemaDraft {
  if (!schema) return EMPTY_SCHEMA_DRAFT;
  return {
    dimensions: schema.dimensions.map((d) => ({
      key: d.key,
      name: d.name ?? "",
      entityType: d.entityType,
      extraTypes: (d.entityTypes ?? []).filter((t) => t !== d.entityType),
      dependsOn: d.dependsOn ?? "",
      within: [...(d.within ?? [])],
    })),
    profiles: schema.profiles.map((p) => ({
      key: p.key,
      name: p.name ?? "",
      description: p.description ?? "",
      dimensions: [...p.dimensions],
      multiple: [...(p.multiple ?? [])],
      ...(p.modifiers !== undefined ? { modifiers: [...p.modifiers] } : {}),
      ...(p.exclusive !== undefined ? { exclusive: p.exclusive } : {}),
      ...(p.atLeastOne !== undefined ? { atLeastOne: p.atLeastOne } : {}),
      ...(p.managesUsers !== undefined ? { managesUsers: p.managesUsers } : {}),
      defaultScopes: [...(p.defaultScopes ?? [])],
    })),
    scopes: schema.scopes.map((s) => ({
      key: s.key,
      description: s.description ?? "",
    })),
    modifiers: schema.modifiers.map((m) => ({
      key: m.key,
      description: m.description ?? "",
      requires: m.requires ?? "",
    })),
  };
}

export function toSchemaPayload(draft: SchemaDraft) {
  return {
    profiles: draft.profiles.map((p) => ({
      key: p.key.trim(),
      ...(p.name.trim() ? { name: p.name.trim() } : {}),
      ...(p.description.trim() ? { description: p.description.trim() } : {}),
      dimensions: p.dimensions,
      ...(p.multiple.length > 0 ? { multiple: p.multiple } : {}),
      ...(p.modifiers !== undefined ? { modifiers: p.modifiers } : {}),
      ...(p.exclusive !== undefined ? { exclusive: p.exclusive } : {}),
      ...(p.atLeastOne ? { atLeastOne: true } : {}),
      ...(p.managesUsers ? { managesUsers: true } : {}),
      ...(p.defaultScopes.length > 0 ? { defaultScopes: p.defaultScopes } : {}),
    })),
    scopes: draft.scopes.map((s) => ({
      key: s.key.trim(),
      ...(s.description.trim() ? { description: s.description.trim() } : {}),
    })),
    modifiers: draft.modifiers.map((m) => ({
      key: m.key.trim(),
      ...(m.description.trim() ? { description: m.description.trim() } : {}),
      ...(m.requires.trim() ? { requires: m.requires.trim() } : {}),
    })),
    dimensions: draft.dimensions.map((d) => ({
      key: d.key.trim(),
      ...(d.name.trim() ? { name: d.name.trim() } : {}),
      entityType: d.entityType,
      ...((d.extraTypes ?? []).filter((t) => t !== d.entityType).length > 0
        ? { entityTypes: dimensionTypeKeys(d) }
        : {}),
      ...(d.dependsOn.trim() ? { dependsOn: d.dependsOn.trim() } : {}),
      ...(d.within && d.within.length > 0 ? { within: d.within as Id<"entities">[] } : {}),
    })),
  };
}

export type PreviewEntity = {
  _id: string;
  name: string;
  externalId?: string;
  type: string;
  parentId?: string;
};

export type PreviewGrantInput = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: Array<{ dimension: string; entityId: string }>;
};

type MapperItem = NonNullable<ClientSummary["mappers"]>[number];

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function setPath(root: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let cur = root;
  for (const part of parts.slice(0, -1)) {
    const next = cur[part];
    if (next === undefined) {
      const created: Record<string, unknown> = {};
      cur[part] = created;
      cur = created;
    } else if (isPlainObject(next)) {
      cur = next;
    } else {
      return;
    }
  }
  cur[parts[parts.length - 1]!] = value;
}

function deletePath(root: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  if (parts.length === 0) return undefined;
  let cur: unknown = root;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainObject(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  const last = parts[parts.length - 1]!;
  if (!isPlainObject(cur) || !Object.hasOwn(cur, last)) return undefined;
  const val = cur[last];
  delete cur[last];
  return val;
}

function renderFlattenTemplate(
  template: string,
  profile: string,
  dims: Record<string, { id: string; externalId?: string; name?: string; type?: string }>,
): string | null {
  let missing = false;
  const rendered = template.replace(/\{([^{}]+)\}/g, (_, token: string) => {
    if (token === "profile") return profile;
    const [, dimKey, field] = token.split(".");
    const dim = dimKey ? dims[dimKey] : undefined;
    if (!dim) {
      missing = true;
      return "";
    }
    const val =
      field === "externalId"
        ? dim.externalId
        : field === "name"
          ? dim.name
          : field === "type"
            ? dim.type
            : dim.id;
    if (!val) {
      missing = true;
      return "";
    }
    return val;
  });
  return missing ? null : rendered;
}

/** Gera um preview fiel das claims do Access Token JWT a partir da simulação de concessão. */
export function buildPreviewTokenClaims({
  draft,
  clientId,
  mappers,
  grant,
  entitiesByType,
}: {
  draft: SchemaDraft;
  clientId: string;
  mappers?: MapperItem[];
  grant: PreviewGrantInput;
  entitiesByType: Record<string, PreviewEntity[]>;
}): Record<string, unknown> {
  const profileKey = grant.profile || draft.profiles[0]?.key || "";
  if (!profileKey) {
    return {
      gv: 1,
      access: { profiles: [], scopes: [], modifiers: [] },
      roles: [],
      grants: [],
      profile: { email: "usuario@empresa.com", email_verified: true, name: "Ana Silva" },
    };
  }

  const dimDetails: Record<
    string,
    { id: string; externalId?: string; type?: string; name?: string }
  > = {};
  const publicDims: Record<string, { id: string; type?: string; name?: string }> = {};

  for (const gDim of grant.dimensions) {
    const def = draft.dimensions.find((d) => d.key === gDim.dimension);
    const list = def ? (entitiesByType[def.entityType] ?? []) : [];
    const entity = list.find((e) => e._id === gDim.entityId);
    const id = entity?.externalId ?? entity?._id ?? gDim.entityId;
    dimDetails[gDim.dimension] = {
      id,
      externalId: entity?.externalId,
      type: entity?.type ?? def?.entityType,
      name: entity?.name,
    };
    publicDims[gDim.dimension] = {
      id,
      ...(entity?.type || def?.entityType ? { type: entity?.type ?? def?.entityType } : {}),
      ...(entity?.name ? { name: entity.name } : {}),
    };
  }

  const scopes = [...new Set(grant.scopes)].sort();
  const modifiers = [...new Set(grant.modifiers)].sort();

  const base: Record<string, unknown> = {
    access: {
      profiles: [profileKey],
      scopes,
      modifiers,
    },
    roles: [profileKey],
    grants: [
      {
        profile: profileKey,
        scopes,
        modifiers,
        dimensions: publicDims,
      },
    ],
    profile: {
      email: "usuario@empresa.com",
      email_verified: true,
      name: "Ana Silva",
    },
  };

  for (const m of mappers ?? []) {
    const targets = m.targets ?? ["access_token"];
    if (!targets.includes("access_token")) continue;
    switch (m.kind) {
      case "block":
        if (!m.enabled) delete base[m.block];
        break;
      case "rename": {
        const val = deletePath(base, m.from);
        if (val !== undefined) setPath(base, m.to, val);
        break;
      }
      case "flattenGrants": {
        const rendered = renderFlattenTemplate(m.template, profileKey, dimDetails);
        setPath(base, m.claim, rendered ? [rendered] : []);
        break;
      }
      case "fixedClaim":
        setPath(base, m.claim, m.value);
        break;
      case "preset":
        base.realm_access = { roles: [profileKey] };
        base.resource_access = { [clientId]: { roles: [profileKey] } };
        base.preferred_username = "usuario@empresa.com";
        base.email = "usuario@empresa.com";
        base.email_verified = true;
        break;
      case "userAttribute":
        setPath(base, m.claim, "(valor do metadata do usuário)");
        break;
    }
  }

  return { gv: 1, ...base };
}

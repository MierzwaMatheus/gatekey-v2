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
  /** Ausente ou vazia = aceita todas as permissões do app. Preenchida = apenas as listadas. */
  permissions?: string[];
  /** Permissões que vêm marcadas no grant; subconjunto das aceitas. */
  defaultPermissions: string[];
  exclusive?: boolean;
  atLeastOne?: boolean;
  managesUsers?: boolean;
  /** Texto próprio do convite; os dois campos vazios = texto padrão. */
  invite?: { sender: string; purpose: string };
};

export type PermissionDraft = {
  key: string;
  description: string;
  requires: string;
};

export type SchemaDraft = {
  dimensions: DimensionDraft[];
  profiles: ProfileDraft[];
  permissions: PermissionDraft[];
};

export type SchemaValidationResult = {
  valid: boolean;
  globalErrors: string[];
  dimensions: Record<number, string[]>;
  profiles: Record<number, string[]>;
  permissions: Record<number, string[]>;
};

/** Marca/desmarca respeitando `requires`: marcar puxa a cadeia exigida, desmarcar solta os dependentes. */
export function togglePermission(
  permissions: readonly { key: string; requires?: string }[],
  selected: readonly string[],
  key: string,
): string[] {
  if (selected.includes(key)) {
    const drop = new Set([key]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of permissions) {
        if (p.requires && drop.has(p.requires) && !drop.has(p.key)) {
          drop.add(p.key);
          changed = true;
        }
      }
    }
    return selected.filter((k) => !drop.has(k));
  }
  const next = new Set([...selected, key]);
  let req = permissions.find((p) => p.key === key)?.requires;
  while (req && !next.has(req)) {
    next.add(req);
    req = permissions.find((p) => p.key === req)?.requires;
  }
  const ordered = permissions.map((p) => p.key).filter((k) => next.has(k));
  for (const k of next) {
    if (!ordered.includes(k)) ordered.push(k);
  }
  return ordered;
}

/** O perfil aceita esta permissão? Lista ausente ou vazia = aceita todas. */
export function profileAcceptsPermission(
  profile: { permissions?: readonly string[] } | undefined,
  key: string,
): boolean {
  if (!profile) return false;
  const accepted = profile.permissions ?? [];
  return accepted.length === 0 || accepted.includes(key);
}

/** Permissões de um schema (com fallback para documentos legados ainda não migrados). */
export function schemaPermissions(
  schema:
    | {
        permissions?: readonly { key: string; description?: string; requires?: string }[];
        scopes?: readonly { key: string; description?: string }[];
        modifiers?: readonly { key: string; description?: string; requires?: string }[];
      }
    | null
    | undefined,
): Array<{ key: string; description?: string; requires?: string }> {
  if (!schema) return [];
  if (schema.permissions !== undefined) return [...schema.permissions];
  const map = new Map<string, { key: string; description?: string; requires?: string }>();
  for (const s of schema.scopes ?? []) map.set(s.key, { key: s.key, description: s.description });
  for (const m of schema.modifiers ?? []) {
    const prev = map.get(m.key);
    map.set(m.key, {
      key: m.key,
      description: m.description ?? prev?.description,
      requires: m.requires,
    });
  }
  return [...map.values()];
}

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
  permissions: [],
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
      defaultPermissions: ["read"],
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
      defaultPermissions: ["read", "write"],
    },
  ],
  permissions: [
    { key: "read", description: "Visualizar dados", requires: "" },
    { key: "write", description: "Criar e editar registros", requires: "" },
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
          defaultPermissions: [],
        },
      ],
      permissions: [],
    }),
  },
  levels: {
    id: "levels",
    title: "Níveis de acesso",
    subtitle: "Papéis globais (Admin, Editor, Leitor)",
    description: "Cada pessoa recebe um nível no app inteiro, com permissões configuráveis.",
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
          defaultPermissions: ["read", "write"],
        },
        {
          key: "editor",
          name: "Editor",
          description: "Pode visualizar e alterar conteúdos",
          dimensions: [],
          multiple: [],
          exclusive: true,
          defaultPermissions: ["read", "write"],
        },
        {
          key: "leitor",
          name: "Leitor",
          description: "Apenas visualização",
          dimensions: [],
          multiple: [],
          exclusive: true,
          permissions: ["read"],
          defaultPermissions: ["read"],
        },
      ],
      permissions: [
        { key: "read", description: "Visualizar", requires: "" },
        { key: "write", description: "Editar", requires: "read" },
        { key: "export", description: "Exportar dados", requires: "" },
      ],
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
            defaultPermissions: ["read", "write"],
          },
          {
            key: "admin",
            name: "Administrador geral",
            description: "Acesso global ao app",
            dimensions: [],
            multiple: [],
            exclusive: true,
            managesUsers: true,
            defaultPermissions: ["read", "write"],
          },
        ],
        permissions: [
          { key: "read", description: "Visualizar", requires: "" },
          { key: "write", description: "Editar", requires: "read" },
          { key: "export", description: "Exportar relatórios", requires: "" },
        ],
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
  const permissions: Record<number, string[]> = {};
  const globalErrors: string[] = [];

  validateKeyList(draft.dimensions, "Dimensão", dimensions);
  validateKeyList(draft.profiles, "Perfil", profiles);
  validateKeyList(draft.permissions, "Permissão", permissions);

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

  const permMap = new Map(draft.permissions.map((p) => [p.key.trim(), p]));
  draft.permissions.forEach((p, idx) => {
    const req = p.requires.trim();
    if (!req) return;
    if (req === p.key.trim()) {
      pushErr(permissions, idx, "Não pode exigir a si mesma.");
      return;
    }
    if (!permMap.has(req)) {
      pushErr(permissions, idx, `Exige "${req}", que não existe.`);
      return;
    }
    const visited = new Set<string>([p.key.trim()]);
    let cur: string | undefined = req;
    while (cur) {
      if (visited.has(cur)) {
        pushErr(permissions, idx, `Ciclo de exigência envolvendo "${p.key.trim()}".`);
        break;
      }
      visited.add(cur);
      cur = permMap.get(cur)?.requires.trim() || undefined;
    }
  });

  const permKeys = new Set(draft.permissions.map((p) => p.key.trim()).filter(Boolean));
  const requiresChain = (key: string): string[] => {
    const chain: string[] = [];
    const seen = new Set<string>([key]);
    let next = permMap.get(key)?.requires.trim() || undefined;
    while (next && !seen.has(next)) {
      chain.push(next);
      seen.add(next);
      next = permMap.get(next)?.requires.trim() || undefined;
    }
    return chain;
  };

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
    for (const pk of p.permissions ?? []) {
      if (!permKeys.has(pk)) {
        pushErr(profiles, idx, `Usa permissão "${pk}" que não existe.`);
        continue;
      }
      const missing = requiresChain(pk).find((req) => !profileAcceptsPermission(p, req));
      if (missing) {
        pushErr(
          profiles,
          idx,
          `Aceita "${pk}", que exige "${missing}", mas não aceita "${missing}".`,
        );
      }
    }
    const defaultSet = new Set(p.defaultPermissions);
    for (const dk of p.defaultPermissions) {
      if (!permKeys.has(dk)) {
        pushErr(profiles, idx, `Permissão padrão "${dk}" não existe nas permissões do app.`);
        continue;
      }
      if (!profileAcceptsPermission(p, dk)) {
        pushErr(profiles, idx, `Permissão "${dk}" vem marcada, mas o perfil não a aceita.`);
      }
      const req = permMap.get(dk)?.requires.trim();
      if (req && !defaultSet.has(req)) {
        pushErr(profiles, idx, `"${dk}" vem marcada sem "${req}", que ela exige.`);
      }
    }
  });

  const hasBucketErrors = (b: Record<number, string[]>) =>
    Object.values(b).some((list) => list.length > 0);
  const valid =
    globalErrors.length === 0 &&
    !hasBucketErrors(dimensions) &&
    !hasBucketErrors(profiles) &&
    !hasBucketErrors(permissions);

  return { valid, globalErrors, dimensions, profiles, permissions };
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
    profiles: schema.profiles.map((p) => {
      const accepted = p.permissions ?? p.modifiers;
      return {
        key: p.key,
        name: p.name ?? "",
        description: p.description ?? "",
        dimensions: [...p.dimensions],
        multiple: [...(p.multiple ?? [])],
        ...(accepted && accepted.length > 0 ? { permissions: [...accepted] } : {}),
        ...(p.exclusive !== undefined ? { exclusive: p.exclusive } : {}),
        ...(p.atLeastOne !== undefined ? { atLeastOne: p.atLeastOne } : {}),
        ...(p.managesUsers !== undefined ? { managesUsers: p.managesUsers } : {}),
        ...(p.invite ? { invite: { ...p.invite } } : {}),
        defaultPermissions: [...(p.defaultPermissions ?? p.defaultScopes ?? [])],
      };
    }),
    permissions: schemaPermissions(schema).map((p) => ({
      key: p.key,
      description: p.description ?? "",
      requires: p.requires ?? "",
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
      ...(p.permissions && p.permissions.length > 0 ? { permissions: p.permissions } : {}),
      ...(p.exclusive !== undefined ? { exclusive: p.exclusive } : {}),
      ...(p.atLeastOne ? { atLeastOne: true } : {}),
      ...(p.managesUsers ? { managesUsers: true } : {}),
      ...(p.invite && (p.invite.sender.trim() || p.invite.purpose.trim())
        ? { invite: { sender: p.invite.sender.trim(), purpose: p.invite.purpose.trim() } }
        : {}),
      ...(p.defaultPermissions.length > 0 ? { defaultPermissions: p.defaultPermissions } : {}),
    })),
    permissions: draft.permissions.map((p) => ({
      key: p.key.trim(),
      ...(p.description.trim() ? { description: p.description.trim() } : {}),
      ...(p.requires.trim() ? { requires: p.requires.trim() } : {}),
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
  permissions: string[];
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
      access: { profiles: [], permissions: [] },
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

  const permissions = [...new Set(grant.permissions)].sort();

  const base: Record<string, unknown> = {
    access: {
      profiles: [profileKey],
      permissions,
    },
    roles: [profileKey],
    grants: [
      {
        profile: profileKey,
        permissions,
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

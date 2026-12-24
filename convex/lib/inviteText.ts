// Texto do convite de um perfil (`invite.sender` e `invite.purpose`), que pode citar o nome da
// entidade do acesso convidado: `{dimension.<chave>.name}`, como nos moldes de mapper.

// A chave da dimensão pode ter ponto (`lib/keys.ts`).
const MARKER = /\{dimension\.([^{}]+)\.name\}/g;
/** O nome entra no assunto do e-mail: curto. */
const NAME_MAX = 80;

/** O que há de errado nos marcadores, ou `null`. `dimensions`: as do perfil. */
export function inviteTextProblem(text: string, dimensions: string[]): string | null {
  for (const [marker, key] of text.matchAll(MARKER)) {
    if (!dimensions.includes(key!)) {
      return `o marcador ${marker} cita uma dimensão que o perfil não tem`;
    }
  }
  if (/[{}]/.test(text.replace(MARKER, ""))) {
    return "marcador desconhecido; use {dimension.<chave>.name}, com uma dimensão do perfil";
  }
  return null;
}

/**
 * Nome de entidade é texto de terceiro: vira uma linha só, sem caracteres de controle nem os que
 * invertem o sentido do texto. O HTML é escapado na montagem do e-mail.
 */
export function cleanName(name: string): string {
  const line = name
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\p{Cf}+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...line];
  return chars.length <= NAME_MAX
    ? line
    : `${chars
        .slice(0, NAME_MAX - 1)
        .join("")
        .trimEnd()}…`;
}

/** Texto pronto, ou `null` se falta o nome de alguma entidade citada. Sem marcador, não muda. */
export function expandInviteText(
  text: string,
  names: ReadonlyMap<string, string[]>,
): string | null {
  let missing = false;
  const out = text.replace(MARKER, (_, key: string) => {
    const name = cleanName((names.get(key) ?? []).map(cleanName).filter(Boolean).join(", "));
    if (!name) missing = true;
    return name;
  });
  return missing ? null : out;
}

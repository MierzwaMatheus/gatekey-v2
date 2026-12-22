// "Este computador não é meu" (#31): a escolha feita no login espera a sessão abrir.
// Fica no sessionStorage para sobreviver à ida ao Google.
const KEY = "gk:temporary-login";

export const TEMPORARY_OPTIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 240, label: "4 h" },
  { minutes: 480, label: "8 h" },
] as const;

export const DEFAULT_TEMPORARY_MINUTES = 60;

export type TemporaryChoice = {
  minutes: number;
  /** Sessão que já existia antes do login: o prazo é da próxima, não dela. */
  replaces: string | null;
};

export function saveTemporaryChoice(choice: TemporaryChoice): void {
  sessionStorage.setItem(KEY, JSON.stringify(choice));
}

export function readTemporaryChoice(): TemporaryChoice | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as TemporaryChoice | null;
    return value && typeof value.minutes === "number" ? value : null;
  } catch {
    return null;
  }
}

export function clearTemporaryChoice(): void {
  sessionStorage.removeItem(KEY);
}

/** "às 15:40", ou com o dia quando termina em outra data. */
export function formatUntil(until: number, now = Date.now()): string {
  const date = new Date(until);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date(now).toDateString()) return `às ${time}`;
  const day = date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return `em ${day}, às ${time}`;
}

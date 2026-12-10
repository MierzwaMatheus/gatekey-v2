import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Chaveiro (T2): publica a próxima chave, troca a ativa e aposenta as antigas.
crons.daily("rotate signing keys", { hourUTC: 6 }, internal.keyring.actions.rotate);

// Audit log (T8): apaga o que passou da retenção (padrão 365 dias), em lotes.
crons.daily("purge expired audit log", { hourUTC: 5 }, internal.audit.purgeExpired, {});

// Rate limit (T8): descarta contadores de janelas vencidas.
crons.daily(
  "purge expired rate limits",
  { hourUTC: 5, minuteUTC: 30 },
  internal.rateLimit.purgeExpired,
  {},
);

export default crons;

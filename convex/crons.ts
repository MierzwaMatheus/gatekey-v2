import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Chaveiro (T2): publica a próxima chave, troca a ativa e aposenta as antigas.
crons.daily("rotate signing keys", { hourUTC: 6 }, internal.keyring.actions.rotate);

// Convites (T7): marca como vencidos os pendentes fora do prazo.
crons.hourly("expire overdue invites", { minuteUTC: 15 }, internal.invites.expireOverdue, {});

// Audit log (T8): apaga o que passou da retenção (padrão 365 dias), em lotes.
crons.daily("purge expired audit log", { hourUTC: 5 }, internal.audit.purgeExpired, {});

// Rate limit (T8): descarta contadores de janelas vencidas.
crons.daily(
  "purge expired rate limits",
  { hourUTC: 5, minuteUTC: 30 },
  internal.rateLimit.purgeExpired,
  {},
);

// OIDC (T5): descarta requests, codes e refresh tokens vencidos, em lotes.
crons.daily(
  "purge expired oidc records",
  { hourUTC: 5, minuteUTC: 45 },
  internal.oidc.store.purgeExpired,
  {},
);

// Login pelo celular (#31): apaga pedidos vencidos.
crons.hourly("purge expired phone logins", { minuteUTC: 40 }, internal.phoneLogin.purgeExpired, {});

export default crons;

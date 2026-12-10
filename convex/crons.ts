import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Chaveiro (T2): publica a próxima chave, troca a ativa e aposenta as antigas.
crons.daily("rotate signing keys", { hourUTC: 6 }, internal.keyring.actions.rotate);

// Convites (T7): marca como vencidos os pendentes fora do prazo.
crons.hourly("expire overdue invites", { minuteUTC: 15 }, internal.invites.expireOverdue, {});

export default crons;

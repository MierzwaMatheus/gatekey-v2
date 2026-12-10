import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Chaveiro (T2): publica a próxima chave, troca a ativa e aposenta as antigas.
crons.daily("rotate signing keys", { hourUTC: 6 }, internal.keyring.actions.rotate);

export default crons;

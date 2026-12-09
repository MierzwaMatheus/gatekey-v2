import { defineSchema } from "convex/server";
import { authTables } from "./schema/auth";

export default defineSchema({
  ...authTables,
});

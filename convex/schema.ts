import { defineSchema } from "convex/server";
import { keysTables } from "./schema/keys";

export default defineSchema({
  ...keysTables,
});

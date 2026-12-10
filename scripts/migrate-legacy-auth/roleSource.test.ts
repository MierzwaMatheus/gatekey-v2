import { describe, expect, test } from "vitest";
import { accessFromRoles } from "./roleSource.ts";

describe("accessFromRoles", () => {
  const rows = [
    { userId: "u1", role: "root" },
    { userId: "u2", role: "blog-editor", suspendedAt: 1 },
    { userId: "u3", role: "admin" },
  ];

  test("leva o papel de cada usuário e a suspensão", () => {
    const access = accessFromRoles(rows);
    expect(access.get("u1")).toEqual({ profile: "root", suspended: false });
    expect(access.get("u2")).toEqual({ profile: "blog-editor", suspended: true });
  });

  test("usuário sem papel fica de fora", () => {
    expect(accessFromRoles(rows).get("u9")).toBeUndefined();
  });
});

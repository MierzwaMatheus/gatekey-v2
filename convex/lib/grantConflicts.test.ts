import { describe, expect, test } from "vitest";
import { findGrantConflict } from "./accessSchemaRules";

const profiles = [
  { key: "admin", dimensions: [] },
  { key: "leitor", dimensions: [] },
  { key: "gerente", dimensions: ["regional"] },
];
const gerente = (entityId: string) => ({
  profile: "gerente",
  dimensions: [{ dimension: "regional", entityId }],
});
const admin = { profile: "admin", dimensions: [] };

describe("findGrantConflict", () => {
  test("sem grants, nada conflita", () => {
    expect(findGrantConflict(profiles, admin, [])).toBeNull();
  });

  test("perfis dimensionados convivem entre si", () => {
    expect(findGrantConflict(profiles, gerente("sul"), [gerente("norte")])).toBeNull();
  });

  test("grant repetido (mesmo perfil e mesmas entidades)", () => {
    expect(findGrantConflict(profiles, gerente("sul"), [gerente("sul")])).toBe("DUPLICATE_GRANT");
    expect(findGrantConflict(profiles, admin, [admin])).toBe("DUPLICATE_GRANT");
  });

  test("perfil exclusivo não convive com outro grant, nos dois sentidos", () => {
    expect(findGrantConflict(profiles, admin, [gerente("sul")])).toBe("EXCLUSIVE_CONFLICT");
    expect(findGrantConflict(profiles, gerente("sul"), [admin])).toBe("EXCLUSIVE_CONFLICT");
    expect(findGrantConflict(profiles, admin, [{ profile: "leitor", dimensions: [] }])).toBe(
      "EXCLUSIVE_CONFLICT",
    );
  });

  test("grant existente de perfil que saiu do schema não é tratado como exclusivo", () => {
    expect(
      findGrantConflict(profiles, gerente("sul"), [{ profile: "sumiu", dimensions: [] }]),
    ).toBeNull();
  });
});

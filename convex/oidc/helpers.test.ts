import { afterEach, describe, expect, test } from "vitest";
import { buildAccessClaims } from "./claims";
import { buildDiscoveryDocument, tenantIssuer } from "./config";
import { computeS256Challenge, verifyPkceS256 } from "./pkce";
import { matchRedirectUri } from "./redirect";

describe("OIDC config & discovery", () => {
  const originalBase = process.env.ISSUER_BASE_URL;

  afterEach(() => {
    if (originalBase === undefined) delete process.env.ISSUER_BASE_URL;
    else process.env.ISSUER_BASE_URL = originalBase;
  });

  test("builds tenant issuer from ISSUER_BASE_URL and trims trailing slash", () => {
    delete process.env.ISSUER_BASE_URL;
    expect(tenantIssuer("mmlo")).toBe("https://auth.mmlo.app/t/mmlo");

    process.env.ISSUER_BASE_URL = "https://auth.staging.mmlo.app/";
    expect(tenantIssuer("tucano")).toBe("https://auth.staging.mmlo.app/t/tucano");
  });

  test("builds discovery document with all tenant endpoints under issuer", () => {
    process.env.ISSUER_BASE_URL = "https://auth.mmlo.app";
    const doc = buildDiscoveryDocument("mmlo");
    expect(doc.issuer).toBe("https://auth.mmlo.app/t/mmlo");
    expect(doc.authorization_endpoint).toBe("https://auth.mmlo.app/t/mmlo/authorize");
    expect(doc.token_endpoint).toBe("https://auth.mmlo.app/t/mmlo/token");
    expect(doc.userinfo_endpoint).toBe("https://auth.mmlo.app/t/mmlo/userinfo");
    expect(doc.jwks_uri).toBe("https://auth.mmlo.app/t/mmlo/jwks");
    expect(doc.end_session_endpoint).toBe("https://auth.mmlo.app/t/mmlo/logout");
    expect(doc.revocation_endpoint).toBe("https://auth.mmlo.app/t/mmlo/revoke");
    expect(doc.code_challenge_methods_supported).toEqual(["S256"]);
    expect(doc.id_token_signing_alg_values_supported).toEqual(["RS256"]);
    expect(doc.grant_types_supported).toEqual([
      "authorization_code",
      "refresh_token",
      "client_credentials",
    ]);
  });
});

describe("OIDC redirect_uri validation (RFC 8252)", () => {
  test("matches exact https redirect_uri and rejects unlisted or fragmented URIs", () => {
    const allowed = ["https://app.mmlo.app/callback", "https://app.mmlo.app/silent"];
    expect(matchRedirectUri("https://app.mmlo.app/callback", allowed)).toBe(true);
    expect(matchRedirectUri("https://app.mmlo.app/other", allowed)).toBe(false);
    expect(matchRedirectUri("https://app.mmlo.app/callback#frag", allowed)).toBe(false);
    expect(matchRedirectUri("https://app.mmlo.app/callback?extra=1", allowed)).toBe(false);
    expect(matchRedirectUri("not-a-url", allowed)).toBe(false);
  });

  test("allows any port on loopback 127.0.0.1 and [::1] when loopback is registered", () => {
    const allowed = ["http://127.0.0.1/cb", "http://[::1]:8080/cli"];
    expect(matchRedirectUri("http://127.0.0.1:49152/cb", allowed)).toBe(true);
    expect(matchRedirectUri("http://127.0.0.1:3000/cb", allowed)).toBe(true);
    expect(matchRedirectUri("http://127.0.0.1:49152/other", allowed)).toBe(false);
    expect(matchRedirectUri("http://[::1]:55555/cli", allowed)).toBe(true);
    expect(matchRedirectUri("http://localhost:49152/cb", allowed)).toBe(false);
  });

  test("rejects loopback when client did not register a loopback redirect_uri", () => {
    const allowed = ["https://app.mmlo.app/callback"];
    expect(matchRedirectUri("http://127.0.0.1:49152/callback", allowed)).toBe(false);
  });

  test("supports Keycloak-style trailing path wildcard and blocks host escape, http, and fragments", () => {
    const allowed = ["https://app.mmlo.app/*", "https://portal.mmlo.app/auth/*"];
    // Trailing wildcard matches paths under same scheme, host, and port
    expect(matchRedirectUri("https://app.mmlo.app/callback", allowed)).toBe(true);
    expect(matchRedirectUri("https://app.mmlo.app/deep/nested/cb?foo=1", allowed)).toBe(true);
    expect(matchRedirectUri("https://portal.mmlo.app/auth/callback", allowed)).toBe(true);
    expect(matchRedirectUri("https://portal.mmlo.app/other", allowed)).toBe(false);
    expect(matchRedirectUri("https://portal.mmlo.app/auth-evil/cb", allowed)).toBe(false);
    // Different host or subdomain escape attempt
    expect(matchRedirectUri("https://other.mmlo.app/callback", allowed)).toBe(false);
    expect(matchRedirectUri("https://app.mmlo.app.evil.com/callback", allowed)).toBe(false);
    // Different port
    expect(matchRedirectUri("https://app.mmlo.app:8443/callback", allowed)).toBe(false);
    // HTTP outside loopback
    expect(matchRedirectUri("http://app.mmlo.app/callback", allowed)).toBe(false);
    // Fragment rejected
    expect(matchRedirectUri("https://app.mmlo.app/callback#token=1", allowed)).toBe(false);
    // Wildcard in host is never honored even if somehow stored
    expect(matchRedirectUri("https://sub.mmlo.app/cb", ["https://*.mmlo.app/cb"])).toBe(false);
  });
});

describe("PKCE S256 (RFC 7636)", () => {
  test("computes and verifies RFC 7636 Appendix B test vector", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    expect(await computeS256Challenge(verifier)).toBe(expectedChallenge);
    expect(await verifyPkceS256(verifier, expectedChallenge)).toBe(true);
    expect(
      await verifyPkceS256(
        "wrong-verifier-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        expectedChallenge,
      ),
    ).toBe(false);
  });

  test("rejects verifiers outside RFC 7636 length/character rules", async () => {
    const short = "too-short";
    const challenge = await computeS256Challenge(short);
    expect(await verifyPkceS256(short, challenge)).toBe(false);
  });
});

describe("buildAccessClaims", () => {
  test("builds base access, roles, grants, gv and profile claims", () => {
    const claims = buildAccessClaims({
      gv: 3,
      email: "alice@mmlo.app",
      profileMetadata: { displayName: "Alice", department: "eng" },
      grants: [
        {
          profile: "manager",
          scopes: ["orders:read", "orders:write"],
          modifiers: ["can_refund"],
          dimensions: [{ dimension: "loja", entityId: "ent_1", externalId: "loja-sp" }],
        },
        {
          profile: "viewer",
          scopes: ["orders:read", "reports:read"],
          modifiers: [],
          dimensions: [{ dimension: "loja", entityId: "ent_2" }],
        },
      ],
    });

    expect(claims.gv).toBe(3);
    expect(claims.roles).toEqual(["manager", "viewer"]);
    expect(claims.access).toEqual({
      profiles: ["manager", "viewer"],
      scopes: ["orders:read", "orders:write", "reports:read"],
      modifiers: ["can_refund"],
    });
    expect(claims.grants).toEqual([
      {
        profile: "manager",
        scopes: ["orders:read", "orders:write"],
        modifiers: ["can_refund"],
        dimensions: { loja: "loja-sp" },
      },
      {
        profile: "viewer",
        scopes: ["orders:read", "reports:read"],
        modifiers: [],
        dimensions: { loja: "ent_2" },
      },
    ]);
    expect(claims.profile).toEqual({
      email: "alice@mmlo.app",
      displayName: "Alice",
      department: "eng",
    });
  });
});

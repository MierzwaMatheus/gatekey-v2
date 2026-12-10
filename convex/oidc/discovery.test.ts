import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { createOidcTest, createTenantAndClient } from "../../tests/oidc/setup";

describe("OIDC discovery and JWKS endpoints", () => {
  test("GET /t/<slug>/.well-known/openid-configuration returns tenant discovery document", async () => {
    const harness = createOidcTest();
    await createTenantAndClient(harness, { slug: "mmlo" });

    const res = await harness.root.fetch("/t/mmlo/.well-known/openid-configuration");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const body = await res.json();
    expect(body.issuer).toBe("https://auth.mmlo.app/t/mmlo");
    expect(body.jwks_uri).toBe("https://auth.mmlo.app/t/mmlo/jwks");
    expect(body.authorization_endpoint).toBe("https://auth.mmlo.app/t/mmlo/authorize");
    expect(body.token_endpoint).toBe("https://auth.mmlo.app/t/mmlo/token");
    expect(body.userinfo_endpoint).toBe("https://auth.mmlo.app/t/mmlo/userinfo");
    expect(body.end_session_endpoint).toBe("https://auth.mmlo.app/t/mmlo/logout");
    expect(body.revocation_endpoint).toBe("https://auth.mmlo.app/t/mmlo/revoke");
    expect(body.backchannel_logout_supported).toBe(true);
    expect(body.backchannel_logout_session_supported).toBe(false);
  });

  test("returns 404 for unknown tenant slug on discovery and jwks", async () => {
    const harness = createOidcTest();

    const disc = await harness.root.fetch("/t/inexistente/.well-known/openid-configuration");
    expect(disc.status).toBe(404);

    const jwks = await harness.root.fetch("/t/inexistente/jwks");
    expect(jwks.status).toBe(404);
  });

  test("GET /t/<slug>/jwks publishes active signing keys from T2 keyring without private parts", async () => {
    const harness = createOidcTest();
    await createTenantAndClient(harness, { slug: "mmlo" });
    await harness.root.action(internal.keyring.actions.rotate, {});

    const res = await harness.root.fetch("/t/mmlo/jwks");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.keys)).toBe(true);
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toMatchObject({
      kty: "RSA",
      alg: "RS256",
      use: "sig",
    });
    expect(body.keys[0].d).toBeUndefined();
    expect(body.keys[0].p).toBeUndefined();
  });
});

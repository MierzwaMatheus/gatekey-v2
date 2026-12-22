<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="packages/ui/brand/svg/gatekey-wordmark-color.svg" />
  <img src="packages/ui/brand/svg/gatekey-wordmark-black.svg" alt="GateKey" width="420" />
</picture>

<br />
<br />

### _One door for all your apps._

Multi-tenant login and access server, built on Convex. Your apps sign people in through GateKey,
get a token that already says **what each person can do**, and stop dealing with passwords,
sign-up, passkeys and permissions.

**English** · [Português](./README.pt-BR.md)

<br />

[![License](https://img.shields.io/badge/license-AGPL--3.0-B670F8?style=flat-square)](./LICENSE)
[![Stack](https://img.shields.io/badge/Convex%20%2B%20React-141414?style=flat-square)](https://convex.dev)
[![Protocol](https://img.shields.io/badge/OIDC%20%2F%20OAuth%202.1-BEF264?style=flat-square&labelColor=141414)](./docs/oidc.md)
[![MCP](https://img.shields.io/badge/MCP-ready-B670F8?style=flat-square)](./docs/mcp.md)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-141414?style=flat-square)](https://www.typescriptlang.org)

<br />

## What is GateKey

Every new app starts with the same chores: login screen, sign-up, forgot password, email
confirmation, who is an admin, who can only read. Each app does it its own way, and people end up
with a different password for each one.

GateKey takes that out of the apps. It is the identity provider (OIDC / OAuth 2.1) and also the
place where you decide **who can access what**: profiles, permissions and even "manager of store X
only". The app gets a signed token with all of it and only has to verify it.

> Running in production at [auth.mmlo.app](https://auth.mmlo.app), with
> [MY·SHORT](https://short.mmlo.app) and [Tucano](https://tucano.mmlo.app) already migrated.

> The UI, the emails and the guides under `docs/` are currently in Portuguese (pt-BR).

<br />

## What you get

|     | Feature                                | What it does                                                                                                  |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 🔐  | **Complete login**                     | Password, passkey, MFA with an authenticator app, email confirmation and password reset by link               |
| 🏢  | **Multi-tenant**                       | Each tenant has its own address (`/t/<slug>`), apps, people and brand. One account can join several tenants   |
| 📱  | **Phone sign-in**                      | Approve a computer login with your fingerprint, for as long as you choose; end any session from the phone     |
| ⏳  | **Temporary sessions**                 | On a borrowed computer, the session ends by itself and can't touch account security                           |
| 🧭  | **SSO across apps**                    | Sign in to one app and the others open without asking for the password again                                  |
| 🎛️  | **Per-app access**                     | Each app declares profiles, permissions, extras and where a profile applies. GateKey rejects what doesn't fit |
| 🗂️  | **Entities**                           | Regions, stores and teams in a tree, so you can say "manager of the Curitiba store"                           |
| ⛔  | **Immediate suspension**               | Suspending someone or removing access kicks them out of the app and of their agent right away                 |
| ✉️  | **Invites and sign-up**                | Open sign-up with a default profile, invite only, or with approval                                            |
| 🙋  | **A panel for everyone**               | Admins manage tenants, apps and people; any user sees their apps and edits their own profile                  |
| 🔔  | **Preferences, notices and changelog** | Name, photo, theme and color apply to every app; notification bell and what's-new carousel in the SDK         |
| 🧩  | **Management API**                     | Each app's server grants access, invites and notifies over HTTP                                               |
| 🤖  | **MCP**                                | Everything the panel does, an agent (Claude, ChatGPT) can do too, authorized by whoever connected it          |
| 🔑  | **Rotating keys**                      | RS256 signing with key rotation and overlap, public JWKS per tenant                                           |
| 📜  | **Audit log**                          | Who did what and through which path (panel, MCP, API), searchable, with configurable retention                |

<br />

## How it works

```mermaid
sequenceDiagram
    participant P as Person
    participant A as Your app (React + Convex)
    participant G as GateKey
    P->>A: Sign in
    A->>G: /t/mmlo/authorize (PKCE)
    G->>P: Password, passkey or MFA (or SSO, if already signed in)
    G->>A: code
    A->>G: /t/mmlo/token
    G-->>A: access token with profiles and permissions
    A->>A: Convex verifies the signature against the tenant's JWKS
    A->>P: Opens the app with what they are allowed to do
```

The app keeps its **own Convex** for its data. GateKey only says who the person is and what they
can do: the app's Convex validates the token directly against the tenant's JWKS, with no extra
call per request.

<br />

## Signing in with your phone

On a computer that isn't yours, you don't have to type your password. Open `/celular` on your phone
(it can be installed as an app) and use your fingerprint:

1. The phone shows an 8-digit code, valid for 1 minute and only once.
2. On the computer, choose "Entrar com o celular" (sign in with phone) and type the code.
3. The phone shows which device is asking. You pick for how long, and approve or refuse.

A **temporary session** lasts 15 min, 1 h, 4 h or 8 h and ends by itself, together with the apps it
opened. It can also be chosen on the login screen ("Este computador não é meu", this computer isn't
mine). While it lasts, it can't change the account's security, promote admins, create or rotate app
secrets, or connect new agents. From the phone you can give it more time or end any session.

On Android, `/celular` registers a passkey bound to the device, so Chrome opens the fingerprint
reader instead of the password manager. Details and known limits:
[phone login](./docs/entregas/login-celular.md) (in Portuguese).

<br />

## Integrating an app

```tsx
// src/main.tsx
<GateKeyProvider
  issuer="https://auth.mmlo.app/t/mmlo"
  clientId="meuapp"
  redirectUri={`${window.location.origin}/callback`}
  scopes={["openid", "profile", "email", "offline_access"]}
>
  <ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>
    <App />
  </ConvexProviderWithAuth>
</GateKeyProvider>
```

```ts
// convex/orders.ts
export const list = query({
  args: { store: v.string() },
  handler: async (ctx, { store }) => {
    await requireAccess(ctx, { profile: "manager", scope: "orders:read", dimension: { store } });
    // ...
  },
});
```

Guides (in Portuguese):

- [Integration guide](./docs/sdk.md): from registering the app to the login screen, permissions and user menu.
- [Migrating an existing app](./docs/migracao.md): steps, publishing order and pitfalls.
- [Token](./docs/token.md), [OIDC](./docs/oidc.md), [Management API](./docs/management-api.md) and [MCP](./docs/mcp.md).

<br />

## Layout

```
convex/            backend: OIDC, access, panel, management API, MCP, emails, keys
apps/web/          web app: login, consent, My account, /celular (phone) and the /admin panel
packages/sdk-react/    @gatekey/react: login, session, hooks, UserMenu, bell, what's new
packages/sdk-convex/   @gatekey/convex: auth.config, requireAccess, Convex bridge
packages/ui/       components and brand
examples/          sample app (React + Convex)
scripts/           password migration from older apps
docs/              guides and decisions
```

<br />

## Running locally

You need Node 22+, pnpm and a [Convex](https://convex.dev) account.

```bash
pnpm install
npx convex dev          # creates/uses the development deployment
pnpm dev:web            # web app at http://localhost:5173
```

Convex variables used in production: `SITE_URL`, `ISSUER_BASE_URL`, `RP_ID` (passkeys),
the keyring encryption keys and the [Resend](https://resend.com) ones for email.

```bash
pnpm test        # Vitest + convex-test
pnpm typecheck
pnpm lint
```

The project is built with TDD: a failing test before the code, one commit per step.

<br />

## License

- **Server, web app and panel**: [GNU AGPL-3.0](./LICENSE). You can use, study, change and
  redistribute it. If you offer a modified version as a network service, you must make the source of
  that version available to its users.
- **SDKs** (`@gatekey/react` and `@gatekey/convex`): MIT. Your app can use GateKey without changing
  its own license.

<br />

<div align="center">
<sub>Made by <a href="https://mmlo.app">mmlo.</a></sub>
</div>

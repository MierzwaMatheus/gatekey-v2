# Login com Google (#28)

## Feito

- Método `google` do Convex Auth (componente `authGoogle`, callback em `<CONVEX_SITE_URL>/oauth/google/callback`).
  `startSignInWithGoogle` / `completeSignInWithGoogle` em `convex/auth.ts`.
- Vínculo: e-mail verificado pelo Google entra na conta existente de mesmo e-mail; e-mail não
  verificado é recusado (`GOOGLE_EMAIL_NOT_VERIFIED`). Tabela `googleIdentities` guarda sub e e-mail;
  `lib/userEmails.ts` lê `authEmail` + Google (busca por e-mail, e-mail principal, passkey por e-mail).
- MFA: sessão `google` nasce `not_required` (como passkey).
- Chave `allowGoogleLogin` por client (desligada por padrão) no painel, no `clients_update` do MCP e
  na criação. Tenant com MFA obrigatório recusa ligar (`GOOGLE_BLOCKED_BY_TENANT_MFA`) e, se passar a
  exigir depois, a chave deixa de valer (`isGoogleAllowed`).
- Authorize: sessão do Google em app sem a chave pede novo login (`requiresReauth`), a conclusão é
  recusada (`GOOGLE_LOGIN_NOT_ALLOWED`) e o SSO por cookie não reaproveita a sessão.
- Painel: funções de admin (super admin, admin de tenant, client admin, gestor delegado) exigem
  senha ou passkey (`STRONG_LOGIN_REQUIRED`). `admin.tenants.me` devolve `strongLoginRequired` e o
  painel mostra o aviso com "Cadastrar passkey" / "Sair e entrar". Meus apps e Minha conta seguem
  abertos para a sessão do Google.
- Minha conta: seção Google (conectado como, Conectar, Desconectar). Desconectar só com outro jeito
  de entrar (`LAST_LOGIN_METHOD`) e bloqueia o religamento automático pelo e-mail até a pessoa clicar
  em Conectar (`GOOGLE_LINK_BLOCKED`). Sessões mostram "Google".
- Login: botão "Entrar com Google" só no login de app que aceita; aviso quando a sessão do Google é
  recusada pelo app.

## Fora

- Definir senha para conta criada só pelo Google: o `authEmail` só registra e-mail por desafio com
  código. Conta só-Google sobe para o painel por passkey.
- Cadastro por e-mail e senha com o mesmo e-mail de uma conta só-Google cria outra conta (o
  componente de senha não enxerga o e-mail do Google).
- Refresh token de app que desligou o Google depois: segue valendo até vencer (o refresh revalida
  acesso, não o método).
- Filtro por domínio (`hd`).
- Teste ponta a ponta no navegador: depende da credencial OAuth do Google.

## Dúvidas

- O deploy (dev e produção) exige `AUTH_GOOGLE_CLIENT_ID` e `AUTH_GOOGLE_CLIENT_SECRET` definidos
  antes: o componente declara as duas como obrigatórias.

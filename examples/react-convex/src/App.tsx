import {
  NotificationBell,
  RequireAccess,
  useAccess,
  useGateKey,
  UserMenu,
  WhatsNew,
} from "@gatekey/react";

export function App() {
  const { status, user, login, logout } = useGateKey();
  const { roles, can } = useAccess();

  if (status === "loading") {
    return <p>Carregando sessão...</p>;
  }

  if (status === "unauthenticated") {
    return (
      <main>
        <h1>Exemplo GateKey + Convex</h1>
        <button type="button" onClick={() => void login()}>
          Entrar com GateKey
        </button>
      </main>
    );
  }

  return (
    <main>
      <header>
        <h1>Olá, {user?.name ?? user?.email ?? user?.sub}</h1>
        <p>Perfis: {roles.join(", ") || "nenhum"}</p>
        <button type="button" onClick={() => void logout()}>
          Sair
        </button>
        <NotificationBell />
        <UserMenu />
      </header>
      <WhatsNew />

      <RequireAccess
        profile="gerente"
        scope="pedidos:escrever"
        dimension={{ unidade: "loja-sp" }}
        fallback={<p>Sem permissão de escrita na Loja SP.</p>}
      >
        <section>
          <h2>Painel da Loja SP</h2>
          <p>
            Pode estornar:{" "}
            {can("gerente", { modifier: "pode_estornar", dimension: { unidade: "loja-sp" } })
              ? "sim"
              : "não"}
          </p>
        </section>
      </RequireAccess>
    </main>
  );
}

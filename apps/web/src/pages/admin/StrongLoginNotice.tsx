import { Button } from "@gatekey/ui";
import { ShieldAlert } from "lucide-react";

/**
 * Quem tem papel de admin mas entrou pelo Google (#28): o painel não administra com essa
 * sessão. Mostra o caminho: passkey na conta, ou sair e entrar com senha/passkey.
 */
export function StrongLoginNotice({
  onOpenAccount,
  onSignOut,
}: {
  onOpenAccount: () => void;
  onSignOut: () => void;
}) {
  return (
    <div
      role="status"
      className="mb-6 grid gap-3 rounded-md border border-gk-cyan/40 bg-gk-cyan/10 px-4 py-3 text-sm text-gk-fg"
    >
      <p className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-gk-cyan" />
        <span>
          Você entrou com o Google. Para administrar, o painel exige senha ou passkey. Sem nenhuma
          das duas, cadastre uma passkey em Minha conta.
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onOpenAccount}>
          Cadastrar passkey
        </Button>
        <Button size="sm" variant="outline" onClick={onSignOut}>
          Sair e entrar com senha ou passkey
        </Button>
      </div>
    </div>
  );
}

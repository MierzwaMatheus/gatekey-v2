import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { ShieldPlus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { formatError } from "./adminUtils";

/** Super admins do GateKey: quem administra todos os tenants. Só super admin vê esta tela. */
export function SuperAdminsSection() {
  const { notify } = useAdminContext();
  const me = useQuery(api.admin.tenants.me, {});
  const isSuper = me?.isSuperAdmin === true;
  const admins = useQuery(api.admin.superAdmins.list, isSuper ? {} : "skip");
  const add = useMutation(api.admin.superAdmins.add);
  const remove = useMutation(api.admin.superAdmins.remove);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Id<"users"> | null>(null);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await add({ email });
      notify("Super admin adicionado", email.trim());
      setEmail("");
    } catch (e) {
      setError(formatError(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(userId: Id<"users">, label: string) {
    setConfirming(null);
    try {
      await remove({ userId });
      notify("Super admin removido", label);
    } catch (e) {
      notify("Não foi possível remover", formatError(e));
    }
  }

  // Só super admin fica aqui; quem abrir o endereço direto volta para o painel.
  if (me !== undefined && !isSuper) return <Navigate to="/admin" replace />;

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <SectionTitle>Super admins</SectionTitle>
        <p className="text-sm text-gk-muted">
          Quem administra o GateKey inteiro: todos os tenants, clients e chaves.
        </p>
      </div>

      <HudPanel className="p-4">
        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid gap-1.5">
            <Label htmlFor="super-admin-email">E-mail de quem vai virar super admin</Label>
            <Input
              id="super-admin-email"
              type="email"
              required
              placeholder="pessoa@mmlo.app"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </div>
          <Button type="submit" disabled={busy}>
            <ShieldPlus className="mr-1.5 h-4 w-4" /> Adicionar
          </Button>
        </form>
        <p className="mt-2 text-xs text-gk-muted">A pessoa precisa já ter conta no GateKey.</p>
        {error ? (
          <p role="alert" className="mt-2 text-xs text-red-300">
            {error}
          </p>
        ) : null}
      </HudPanel>

      {admins === undefined ? (
        <p className="text-sm text-gk-muted">Carregando...</p>
      ) : (
        <ul className="grid gap-2">
          {admins.map((a) => {
            const label = a.name ?? a.email ?? a.userId;
            return (
              <li key={a.userId}>
                <HudPanel className="flex items-center justify-between gap-3 p-3">
                  <div className="grid min-w-0">
                    <span className="truncate text-sm font-medium text-gk-fg-strong">
                      {label} {a.isYou ? <span className="text-gk-muted">(você)</span> : null}
                    </span>
                    <span className="truncate font-mono text-[11px] text-gk-muted">{a.email}</span>
                  </div>
                  {confirming === a.userId ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gk-muted">Tirar o papel?</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRemove(a.userId, label)}
                      >
                        Remover
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirming(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remover ${label}`}
                      disabled={admins.length < 2}
                      title={
                        admins.length < 2
                          ? "O GateKey precisa de pelo menos um super admin"
                          : undefined
                      }
                      onClick={() => setConfirming(a.userId)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </HudPanel>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

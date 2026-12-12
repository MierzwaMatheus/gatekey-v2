import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Link } from "react-router";
import { api, type Id } from "../../../lib/convexApi";
import { formatError } from "../adminUtils";
import type { Schema } from "../UserAppAccessCard";

type Row = FunctionReturnType<typeof api.admin.bulkAccess.listAppAccess>[number];
type Item = { grantId: Id<"grants"> } | { inviteId: Id<"tenantInvites">; grantKey: string };

const rowKey = (r: Row) => (r.kind === "user" ? r.grantId : `${r.inviteId}:${r.grantKey}`);
const rowItem = (r: Row): Item =>
  r.kind === "user" ? { grantId: r.grantId } : { inviteId: r.inviteId, grantKey: r.grantKey };

/** Quem já tem acesso ao app (uma linha por acesso), com revogação em lote. */
export function CurrentAccessList({
  clientId,
  schema,
  rows,
  entityName,
  notify,
}: {
  clientId: Id<"clients">;
  schema: Schema;
  rows: Row[] | undefined;
  entityName: (id: string) => string;
  notify: (title: string, description?: string) => void;
}) {
  const [profile, setProfile] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const applyRevoke = useMutation(api.admin.bulkAccess.applyRevoke);

  const visible = (rows ?? []).filter((r) => !profile || r.profile === profile);
  const items = (rows ?? []).filter((r) => selected.includes(rowKey(r))).map(rowItem);
  const preview = useQuery(
    api.admin.bulkAccess.previewRevoke,
    confirming && items.length > 0 ? { clientId, items } : "skip",
  );
  const profileName = (key: string) => {
    const p = schema.profiles.find((x) => x.key === key);
    return p?.name ?? key;
  };
  const modName = (key: string) => schema.modifiers.find((m) => m.key === key)?.description ?? key;

  async function revoke() {
    setBusy(true);
    try {
      await applyRevoke({ clientId, items });
      notify("Acessos revogados", `${items.length} acesso(s) revogado(s).`);
      setSelected([]);
      setConfirming(false);
    } catch (err) {
      notify("Não foi possível revogar", formatError(err));
    } finally {
      setBusy(false);
    }
  }

  const losesAll = preview?.people.filter((p) => p.losesAll).length ?? 0;

  return (
    <section aria-label="Quem já tem acesso" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gk-fg-strong">
          Quem já tem acesso {rows ? `(${rows.length})` : ""}
        </h3>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filtrar por perfil"
            value={profile}
            onChange={(e) => setProfile(e.target.value)}
            className="h-9 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
          >
            <option value="">Todos os perfis</option>
            {schema.profiles.map((p) => (
              <option key={p.key} value={p.key}>
                {profileName(p.key)}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={selected.length === 0}
            onClick={() => setConfirming(true)}
          >
            Revogar selecionados ({selected.length})
          </Button>
        </div>
      </div>

      {rows === undefined ? (
        <p className="text-sm text-gk-muted">Carregando…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-gk-muted">Ninguém com acesso.</p>
      ) : (
        <ul className="grid gap-1">
          {visible.map((r) => {
            const k = rowKey(r);
            const who = r.email ?? r.name ?? "(sem e-mail)";
            return (
              <li
                key={k}
                className="flex flex-wrap items-center gap-2 rounded border border-white/10 bg-white/5 px-3 py-2 text-sm"
              >
                <input
                  type="checkbox"
                  aria-label={`Selecionar acesso de ${who} · ${profileName(r.profile)}`}
                  checked={selected.includes(k)}
                  onChange={() =>
                    setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
                  }
                />
                {r.kind === "user" ? (
                  <Link to="/admin/users" className="text-gk-fg-strong hover:underline">
                    {who}
                  </Link>
                ) : (
                  <span className="text-gk-fg-strong">{who}</span>
                )}
                {r.kind === "invite" ? (
                  <span className="text-xs text-gk-accent-2">convidado</span>
                ) : null}
                {r.kind === "user" && r.suspended ? (
                  <span className="text-xs text-red-300">suspenso</span>
                ) : null}
                <span className="rounded border border-white/15 px-2 py-0.5 text-xs">
                  {profileName(r.profile)}
                </span>
                {r.dimensions.map((d) => (
                  <span key={`${d.dimension}-${d.entityId}`} className="text-xs text-gk-muted">
                    {entityName(d.entityId)}
                  </span>
                ))}
                {r.scopes.length > 0 ? (
                  <span className="text-xs text-gk-muted">
                    {r.scopes
                      .map((k) => schema.scopes.find((x) => x.key === k)?.description ?? k)
                      .join(", ")}
                  </span>
                ) : null}
                {r.modifiers.length > 0 ? (
                  <span className="text-xs text-gk-muted">
                    {r.modifiers.map(modName).join(", ")}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={confirming} onOpenChange={(o) => !busy && setConfirming(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revogar {items.length} acesso(s)?</DialogTitle>
          </DialogHeader>
          {preview === undefined ? (
            <p className="text-sm text-gk-muted">Calculando o impacto…</p>
          ) : (
            <div className="grid gap-2 text-sm">
              <p>
                {preview.people.length} pessoa(s) afetada(s).{" "}
                {losesAll > 0
                  ? `${losesAll} ${losesAll === 1 ? "pessoa perde" : "pessoas perdem"} todo o acesso ao app e sai das sessões abertas.`
                  : "Todas continuam com algum acesso."}
              </p>
              {preview.errors.map((e) => (
                <p key={`${e.item}-${e.code}`} className="text-red-300">
                  {e.message}
                </p>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={busy || preview === undefined || preview.errors.length > 0}
              onClick={() => void revoke()}
            >
              Revogar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

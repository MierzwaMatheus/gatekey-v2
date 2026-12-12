import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useState } from "react";
import { api, type Id } from "../../../lib/convexApi";
import { formatError } from "../adminUtils";
import { GrantEditor, isGrantReady, type GrantValue, type Schema } from "../UserAppAccessCard";
import {
  applyDiff,
  diffLabel,
  diffOf,
  isEmptyDiff,
  matchEmails,
  parseEmails,
  type LineDiff,
} from "./bulkLines";

type Row = FunctionReturnType<typeof api.admin.bulkAccess.listAppAccess>[number];
type Target = { userId: Id<"users"> } | { inviteId: Id<"tenantInvites"> };
type Person = {
  key: string;
  target: Target;
  email: string | null;
  name: string | null;
  invite: boolean;
  suspended: boolean;
};

/** Teto de pessoas por lote (o mesmo do backend). */
export const BULK_MAX = 200;
const EMPTY_BASE: GrantValue = { profile: "", scopes: [], modifiers: [], dimensions: [] };
const NO_DIFF: LineDiff = {
  addModifiers: [],
  removeModifiers: [],
  addScopes: [],
  removeScopes: [],
};

/** Monta o lote: uma base, as pessoas e o ajuste de cada uma. Salva tudo de uma vez. */
export function BulkAddBuilder({
  clientId,
  tenantId,
  schema,
  rows,
  entityName,
  notify,
}: {
  clientId: Id<"clients">;
  tenantId: Id<"tenants">;
  schema: Schema;
  rows: Row[] | undefined;
  entityName: (id: string) => string;
  notify: (title: string, description?: string) => void;
}) {
  const users = useQuery(api.admin.users.listByTenant, { tenantId });
  const invites = useQuery(api.admin.users.listInvites, { tenantId });
  const applyAdd = useMutation(api.admin.bulkAccess.applyAdd);

  const [base, setBase] = useState<GrantValue>(EMPTY_BASE);
  const [selected, setSelected] = useState<string[]>([]);
  const [diffs, setDiffs] = useState<Record<string, LineDiff>>({});
  const [modes, setModes] = useState<Record<string, "add" | "replace">>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [pasted, setPasted] = useState("");
  const [unknown, setUnknown] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lineError, setLineError] = useState<{ key: string; message: string } | null>(null);

  const suspendedUsers = useMemo(
    () =>
      new Set((rows ?? []).flatMap((r) => (r.kind === "user" && r.suspended ? [r.userId] : []))),
    [rows],
  );
  const people = useMemo<Person[]>(
    () => [
      ...(users ?? []).map((u) => ({
        key: `u:${u.userId}`,
        target: { userId: u.userId },
        email: u.email,
        name: u.name,
        invite: false,
        suspended: suspendedUsers.has(u.userId),
      })),
      ...(invites ?? []).map((i) => ({
        key: `i:${i.inviteId}`,
        target: { inviteId: i.inviteId },
        email: i.email,
        name: i.name,
        invite: true,
        suspended: false,
      })),
    ],
    [users, invites, suspendedUsers],
  );
  const byKey = useMemo(() => new Map(people.map((p) => [p.key, p])), [people]);

  // Lote montado: avisa antes de fechar a aba.
  useEffect(() => {
    if (selected.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [selected.length]);

  const lineGrant = (key: string) => applyDiff(base, diffs[key] ?? NO_DIFF, schema.modifiers);
  const ready = isGrantReady(schema, base);
  const lines = selected.flatMap((key) => {
    const p = byKey.get(key);
    if (!p) return [];
    const g = lineGrant(key);
    return [
      {
        target: p.target,
        grant: {
          profile: g.profile,
          scopes: g.scopes,
          modifiers: g.modifiers,
          dimensions: g.dimensions.map((d) => ({
            dimension: d.dimension,
            entityId: d.entityId as Id<"entities">,
          })),
        },
        mode: modes[key] ?? ("add" as const),
      },
    ];
  });
  const preview = useQuery(
    api.admin.bulkAccess.previewAdd,
    ready && lines.length > 0 && lines.length <= BULK_MAX ? { clientId, lines } : "skip",
  );
  const statusOf = (key: string) => preview?.[selected.indexOf(key)];
  const problems = preview?.filter((p) => p.status !== "ok").length ?? 0;
  const replacing = selected.filter((k) => modes[k] === "replace").length;
  const adjusted = selected.filter((k) => diffs[k] && !isEmptyDiff(diffs[k])).length;
  const canSave =
    ready &&
    selected.length > 0 &&
    selected.length <= BULK_MAX &&
    preview !== undefined &&
    problems === 0 &&
    !busy;

  const remove = (key: string) => {
    setSelected((s) => s.filter((k) => k !== key));
    if (editing === key) setEditing(null);
  };
  const toggleSelected = (key: string) =>
    selected.includes(key) ? remove(key) : setSelected((s) => [...s, key]);

  const label = {
    modifier: (k: string) => schema.modifiers.find((m) => m.key === k)?.description ?? k,
    scope: (k: string) => schema.scopes.find((s) => s.key === k)?.description ?? k,
    entity: (d: { entityId: string }) => entityName(d.entityId),
  };

  function addPasted() {
    const { matched, unknown: notFound } = matchEmails(
      parseEmails(pasted),
      people.filter((p) => !p.suspended),
    );
    setSelected((s) => [...s, ...matched.filter((k) => !s.includes(k))]);
    setUnknown(notFound);
    setPasted("");
  }

  async function save() {
    setBusy(true);
    setLineError(null);
    try {
      await applyAdd({ clientId, lines });
      notify("Acesso liberado", `${lines.length} pessoa(s) receberam o acesso.`);
      setSelected([]);
      setDiffs({});
      setModes({});
      setEditing(null);
      setUnknown([]);
      setConfirming(false);
    } catch (err) {
      const data = err instanceof ConvexError ? (err.data as { line?: number }) : null;
      const key = typeof data?.line === "number" ? selected[data.line] : undefined;
      if (key) setLineError({ key, message: formatError(err) });
      else notify("Não foi possível salvar o lote", formatError(err));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  const term = search.trim().toLowerCase();
  const visiblePeople = people.filter(
    (p) =>
      selected.includes(p.key) ||
      !term ||
      p.email?.toLowerCase().includes(term) ||
      p.name?.toLowerCase().includes(term),
  );

  return (
    <div className="grid gap-6">
      <section aria-label="Base do lote" className="grid gap-3">
        <h3 className="text-sm font-semibold text-gk-fg-strong">1. Base do lote</h3>
        <p className="text-xs text-gk-muted">
          O que todo mundo do lote recebe. Ajustes por pessoa ficam na linha dela.
        </p>
        <GrantEditor
          idPrefix="lote-base"
          tenantId={tenantId}
          schema={schema}
          value={base}
          onChange={(next) => {
            if (next.profile !== base.profile) {
              setDiffs({});
              setEditing(null);
            }
            setBase(next);
          }}
        />
      </section>

      <section aria-label="Pessoas do lote" className="grid gap-3">
        <h3 className="text-sm font-semibold text-gk-fg-strong">
          2. Pessoas ({selected.length}/{BULK_MAX})
        </h3>
        <div className="grid gap-2 md:grid-cols-2">
          <Input
            aria-label="Buscar pessoa"
            placeholder="Buscar por nome ou e-mail"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="lote-emails">Colar e-mails</Label>
            <textarea
              id="lote-emails"
              rows={2}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder="Um por linha, ou copiados de uma planilha"
              className="rounded-md border border-white/15 bg-gk-surface px-3 py-2 text-sm text-gk-fg-strong"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!pasted.trim()}
              onClick={addPasted}
            >
              Adicionar e-mails
            </Button>
          </div>
        </div>
        {unknown.length > 0 ? (
          <p className="text-xs text-amber-300">
            Não encontrados no tenant (ficam de fora): {unknown.join(", ")}
          </p>
        ) : null}
        {selected.length > BULK_MAX ? (
          <p className="text-xs text-red-300">
            No máximo {BULK_MAX} pessoas por lote. Tire {selected.length - BULK_MAX} ou divida em
            dois lotes.
          </p>
        ) : null}

        <ul className="grid gap-1">
          {visiblePeople.map((p) => {
            const who = p.email ?? p.name ?? "(sem e-mail)";
            const on = selected.includes(p.key);
            const st = on ? statusOf(p.key) : undefined;
            const diff = diffs[p.key];
            const mode = modes[p.key] ?? "add";
            return (
              <li
                key={p.key}
                className="grid gap-1 rounded border border-white/10 bg-white/5 px-3 py-2 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={p.suspended}
                      onChange={() => toggleSelected(p.key)}
                    />
                    <span className="text-gk-fg-strong">{who}</span>
                    {p.name && p.email ? (
                      <span className="text-xs text-gk-muted">{p.name}</span>
                    ) : null}
                  </label>
                  {p.invite ? <span className="text-xs text-gk-accent-2">convidado</span> : null}
                  {p.suspended ? (
                    <span className="text-xs text-red-300">suspenso neste app</span>
                  ) : null}
                  {on && diff && !isEmptyDiff(diff) ? (
                    <span className="text-xs text-gk-accent">{diffLabel(diff, label)}</span>
                  ) : null}
                  {on && ready ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Ajustar ${who}`}
                      onClick={() => setEditing(editing === p.key ? null : p.key)}
                    >
                      Ajustar
                    </Button>
                  ) : null}
                </div>

                {on && st?.status === "exclusive_conflict" && mode === "add" ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300">
                    O perfil não convive com o acesso que a pessoa já tem.
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Substituir o acesso de ${who}`}
                      onClick={() => setModes((m) => ({ ...m, [p.key]: "replace" }))}
                    >
                      Substituir
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Tirar ${who} do lote`}
                      onClick={() => remove(p.key)}
                    >
                      Tirar do lote
                    </Button>
                  </div>
                ) : null}
                {on && st?.status === "duplicate" ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300">
                    Já tem este acesso.
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Tirar ${who} do lote`}
                      onClick={() => remove(p.key)}
                    >
                      Tirar do lote
                    </Button>
                  </div>
                ) : null}
                {on && (st?.status === "invalid" || st?.status === "suspended") ? (
                  <p className="text-xs text-red-300">
                    {st.status === "suspended" ? "Suspensa neste app." : st.message}
                  </p>
                ) : null}
                {on && mode === "replace" ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-gk-muted">
                    Substitui o acesso atual ({st?.existing ?? 0}).
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setModes((m) => ({ ...m, [p.key]: "add" }))}
                    >
                      Somar em vez de substituir
                    </Button>
                  </div>
                ) : null}
                {lineError?.key === p.key ? (
                  <p className="text-xs text-red-300">{lineError.message}</p>
                ) : null}

                {editing === p.key ? (
                  <section
                    aria-label={`Ajuste de ${who}`}
                    className="grid gap-2 rounded-md border border-white/10 bg-black/20 p-3"
                  >
                    <GrantEditor
                      idPrefix={`lote-${p.key}`}
                      tenantId={tenantId}
                      schema={schema}
                      value={lineGrant(p.key)}
                      lockProfile
                      onChange={(next) => setDiffs((d) => ({ ...d, [p.key]: diffOf(base, next) }))}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDiffs((d) => {
                            const next = { ...d };
                            delete next[p.key];
                            return next;
                          })
                        }
                      >
                        Voltar à base
                      </Button>
                      <Button type="button" size="sm" onClick={() => setEditing(null)}>
                        Concluir
                      </Button>
                    </div>
                  </section>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section
        aria-label="Revisar e salvar"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <p className="text-sm text-gk-muted">
          {selected.length} pessoa(s) · {adjusted} com ajuste · {replacing} substituem · {problems}{" "}
          a resolver
        </p>
        <Button type="button" disabled={!canSave} onClick={() => setConfirming(true)}>
          Salvar lote ({selected.length})
        </Button>
      </section>

      <Dialog open={confirming} onOpenChange={(o) => !busy && setConfirming(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Liberar acesso para {selected.length} pessoa(s)?</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            {replacing > 0
              ? `${replacing} pessoa(s) trocam o acesso atual por este; as demais somam ao que já têm.`
              : "Cada pessoa soma este acesso ao que já tem."}{" "}
            Se alguma linha falhar, nada é gravado.
          </p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

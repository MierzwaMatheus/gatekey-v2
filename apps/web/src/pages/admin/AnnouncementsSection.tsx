import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { Bell, Megaphone, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { schemaPermissions } from "./accessSchemaBuilder";
import { formatError, formatTimestamp, splitLinesOrCommas } from "./adminUtils";

const DAY_MS = 24 * 60 * 60 * 1000;

type AudienceKind = "all" | "grants" | "users";
type AudienceDraft = {
  kind: AudienceKind;
  profiles: string[];
  permissions: string[];
  userIds: string;
};
type Audience =
  | { kind: "all" }
  | { kind: "users"; userIds: Id<"users">[] }
  | { kind: "grants"; profiles: string[]; permissions: string[] };
type AudienceView =
  | { kind: "all" }
  | { kind: "users"; userIds: Id<"users">[] }
  | { kind: "grants"; profiles: string[]; permissions?: string[]; scopes?: string[] };

const EMPTY_AUDIENCE: AudienceDraft = {
  kind: "all",
  profiles: [],
  permissions: [],
  userIds: "",
};

const selectClass =
  "h-9 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none";
const textareaClass =
  "min-h-20 rounded-md border border-white/15 bg-gk-surface px-3 py-2 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none";

function toAudience(draft: AudienceDraft): Audience {
  if (draft.kind === "users") {
    return { kind: "users", userIds: splitLinesOrCommas(draft.userIds) as Id<"users">[] };
  }
  if (draft.kind === "grants") {
    return { kind: "grants", profiles: draft.profiles, permissions: draft.permissions };
  }
  return { kind: "all" };
}

function describeAudience(audience: AudienceView): string {
  if (audience.kind === "all") return "todos com grant";
  if (audience.kind === "users") return `${audience.userIds.length} usuário(s)`;
  return [...audience.profiles, ...(audience.permissions ?? audience.scopes ?? [])].join(", ");
}

function toggle(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/** Público por client e por grant (#22, #23): todos, perfis/permissões ou usuários escolhidos. */
function AudienceFields({
  value,
  onChange,
  profiles,
  permissions,
}: {
  value: AudienceDraft;
  onChange: (next: AudienceDraft) => void;
  profiles: string[];
  permissions: string[];
}) {
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label htmlFor={`${id}-kind`}>Público</Label>
      <select
        id={`${id}-kind`}
        value={value.kind}
        onChange={(e) => onChange({ ...value, kind: e.target.value as AudienceKind })}
        className={selectClass}
      >
        <option value="all">Todos com grant no app</option>
        <option value="grants">Por perfil ou permissão</option>
        <option value="users">Usuários escolhidos</option>
      </select>

      {value.kind === "grants" ? (
        <div className="grid gap-2 rounded border border-white/10 p-3">
          <p className="text-xs text-gk-muted">
            Quem tiver qualquer um dos perfis ou permissões marcados.
          </p>
          {[
            { title: "Perfis", keys: profiles, field: "profiles" as const },
            { title: "Permissões", keys: permissions, field: "permissions" as const },
          ].map((group) => (
            <fieldset key={group.field} className="flex flex-wrap gap-3">
              <legend className="mb-1 font-mono text-[11px] uppercase text-gk-muted">
                {group.title}
              </legend>
              {group.keys.length === 0 ? (
                <span className="text-xs text-gk-muted">Nenhum no accessSchema.</span>
              ) : (
                group.keys.map((key) => (
                  <label key={key} className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={value[group.field].includes(key)}
                      onChange={() =>
                        onChange({ ...value, [group.field]: toggle(value[group.field], key) })
                      }
                      className="h-4 w-4 accent-gk-accent"
                    />
                    {key}
                  </label>
                ))
              )}
            </fieldset>
          ))}
        </div>
      ) : null}

      {value.kind === "users" ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-users`}>IDs dos usuários</Label>
          <textarea
            id={`${id}-users`}
            value={value.userIds}
            onChange={(e) => onChange({ ...value, userIds: e.target.value })}
            placeholder="Um por linha ou separados por vírgula (aba Usuários)"
            className={textareaClass}
          />
        </div>
      ) : null}
    </div>
  );
}

function dateInputValue(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function AnnouncementForm({
  clientId,
  profiles,
  permissions,
}: {
  clientId: Id<"clients">;
  profiles: string[];
  permissions: string[];
}) {
  const { notify } = useAdminContext();
  const create = useMutation(api.admin.announcements.create);
  const generateUploadUrl = useMutation(api.admin.announcements.generateImageUploadUrl);
  const id = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [link, setLink] = useState("");
  const [expires, setExpires] = useState(() => dateInputValue(Date.now() + 30 * DAY_MS));
  const [files, setFiles] = useState<File[]>([]);
  const [audience, setAudience] = useState<AudienceDraft>(EMPTY_AUDIENCE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function uploadImages(): Promise<Id<"_storage">[]> {
    const ids: Id<"_storage">[] = [];
    for (const file of files) {
      const url = await generateUploadUrl({ clientId });
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!res.ok) throw new Error(`Falha no envio da imagem (${res.status}).`);
      ids.push(((await res.json()) as { storageId: Id<"_storage"> }).storageId);
    }
    return ids;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const imageStorageIds = await uploadImages();
      // Fim do dia escolhido, no fuso do navegador.
      const expiresAt = new Date(`${expires}T23:59:59`).getTime();
      const res = await create({
        clientId,
        title: title.trim(),
        description,
        ...(link.trim() ? { link: link.trim() } : {}),
        imageStorageIds,
        audience: toAudience(audience),
        expiresAt,
      });
      notify("Novidade publicada", `Alcança ${res.recipientCount} usuário(s) agora.`);
      setTitle("");
      setDescription("");
      setLink("");
      setFiles([]);
      setAudience(EMPTY_AUDIENCE);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form aria-label="Nova novidade" onSubmit={handleSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-title`}>Título</Label>
        <Input
          id={`${id}-title`}
          required
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-desc`}>Descrição</Label>
        <textarea
          id={`${id}-desc`}
          required
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={textareaClass}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-link`}>Link (opcional)</Label>
          <Input
            id={`${id}-link`}
            placeholder="https://... ou /caminho"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-expires`}>Exibir até</Label>
          <Input
            id={`${id}-expires`}
            type="date"
            required
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-images`}>Imagens (até 5, opcional)</Label>
        <input
          id={`${id}-images`}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))}
          className="text-xs text-gk-muted"
        />
      </div>
      <AudienceFields
        value={audience}
        onChange={setAudience}
        profiles={profiles}
        permissions={permissions}
      />
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={saving}>
          {saving ? "Publicando..." : "Publicar novidade"}
        </Button>
      </div>
    </form>
  );
}

function NotificationForm({
  clientId,
  profiles,
  permissions,
}: {
  clientId: Id<"clients">;
  profiles: string[];
  permissions: string[];
}) {
  const { notify } = useAdminContext();
  const send = useMutation(api.admin.notifications.send);
  const id = useId();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [audience, setAudience] = useState<AudienceDraft>(EMPTY_AUDIENCE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await send({
        clientId,
        title: title.trim(),
        body,
        ...(link.trim() ? { link: link.trim() } : {}),
        audience: toAudience(audience),
      });
      notify("Notificação enviada", `Alcança ${res.recipientCount} usuário(s) agora.`);
      setTitle("");
      setBody("");
      setLink("");
      setAudience(EMPTY_AUDIENCE);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form aria-label="Nova notificação" onSubmit={handleSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-title`}>Título</Label>
        <Input
          id={`${id}-title`}
          required
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-body`}>Mensagem</Label>
        <textarea
          id={`${id}-body`}
          required
          maxLength={2000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className={textareaClass}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-link`}>Link (opcional)</Label>
        <Input
          id={`${id}-link`}
          placeholder="https://... ou /caminho"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </div>
      <AudienceFields
        value={audience}
        onChange={setAudience}
        profiles={profiles}
        permissions={permissions}
      />
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={saving}>
          {saving ? "Enviando..." : "Enviar notificação"}
        </Button>
      </div>
    </form>
  );
}

/** Novidades (WhatsNew) e notificações (sino) por client (T15). */
export function AnnouncementsSection() {
  const { notify } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();
  const args = selectedClientId ? { clientId: selectedClientId } : "skip";
  const schema = useQuery(api.admin.accessSchema.get, args);
  const announcements = useQuery(api.admin.announcements.listByClient, args);
  const notifications = useQuery(api.admin.notifications.listByClient, args);
  const removeAnnouncement = useMutation(api.admin.announcements.remove);
  // Momento em que a tela abriu: marca as vencidas sem chamar Date.now() a cada render.
  const [now] = useState(() => Date.now());

  const profiles = schema?.profiles.map((p) => p.key) ?? [];
  const permissions = schemaPermissions(schema).map((p) => p.key);

  async function handleRemove(announcementId: Id<"announcements">) {
    try {
      await removeAnnouncement({ announcementId });
      notify("Novidade removida");
    } catch (err) {
      notify("Erro ao remover", formatError(err));
    }
  }

  return (
    <div className="grid gap-6">
      <SectionTitle>Novidades e notificações</SectionTitle>
      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={setSelectedClientId}
      />

      {selectedClientId ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <HudPanel className="grid content-start gap-4 p-5">
            <h3 className="flex items-center gap-2 font-mono text-sm text-gk-fg-strong">
              <Megaphone className="h-4 w-4" /> Novidades (WhatsNew)
            </h3>
            <AnnouncementForm
              clientId={selectedClientId}
              profiles={profiles}
              permissions={permissions}
            />
            <ul className="grid gap-2">
              {(announcements ?? []).map((a) => (
                <li
                  key={a._id}
                  className="flex items-start justify-between gap-3 rounded border border-white/10 p-3"
                >
                  <div className="grid gap-0.5">
                    <span className="text-sm font-semibold text-gk-fg-strong">{a.title}</span>
                    <span className="font-mono text-[11px] text-gk-muted">
                      {describeAudience(a.audience)} · até {formatTimestamp(a.expiresAt)}
                      {a.expiresAt <= now ? " · vencida" : ""}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remover ${a.title}`}
                    onClick={() => void handleRemove(a._id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
              {announcements && announcements.length === 0 ? (
                <li className="text-xs text-gk-muted">Nenhuma novidade publicada.</li>
              ) : null}
            </ul>
          </HudPanel>

          <HudPanel className="grid content-start gap-4 p-5">
            <h3 className="flex items-center gap-2 font-mono text-sm text-gk-fg-strong">
              <Bell className="h-4 w-4" /> Notificações (sino)
            </h3>
            <NotificationForm
              clientId={selectedClientId}
              profiles={profiles}
              permissions={permissions}
            />
            <ul className="grid gap-2">
              {(notifications ?? []).map((n) => (
                <li key={n._id} className="grid gap-0.5 rounded border border-white/10 p-3">
                  <span className="text-sm font-semibold text-gk-fg-strong">{n.title}</span>
                  <span className="font-mono text-[11px] text-gk-muted">
                    {describeAudience(n.audience)} · {formatTimestamp(n.createdAt)} ·{" "}
                    {n.createdBy.type === "client" ? "pela API" : "pelo painel/MCP"}
                  </span>
                </li>
              ))}
              {notifications && notifications.length === 0 ? (
                <li className="text-xs text-gk-muted">Nenhuma notificação enviada.</li>
              ) : null}
            </ul>
          </HudPanel>
        </div>
      ) : null}
    </div>
  );
}

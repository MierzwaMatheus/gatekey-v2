import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { parseConvexError } from "../../lib/mfaHelpers";

type Theme = "light" | "dark" | "system";
type Prefs = {
  name?: string;
  email?: string | null;
  photoUrl: string | null;
  theme?: Theme;
  accentColor?: string;
};

const selectClass =
  "h-9 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none";

/**
 * Perfil global do usuário (T15): nome, foto, tema e cor de destaque. Vale na central e nos apps
 * `shared`, e é o padrão dos apps `own`. Nome e foto vão no token (`profile.name`/`picture`).
 */
export function ProfileSection({ enabled }: { enabled: boolean }) {
  const prefs = useQuery(api.account.prefs.get, enabled ? {} : "skip");

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="grid gap-1">
        <SectionTitle>Perfil</SectionTitle>
        <p className="text-xs text-gk-muted">
          Nome, foto, tema e cor de destaque que os apps do GateKey mostram para você.
        </p>
      </div>
      {prefs === undefined ? (
        <p className="text-sm text-gk-muted">Carregando perfil...</p>
      ) : (
        <ProfileForm prefs={prefs} />
      )}
    </HudPanel>
  );
}

function ProfileForm({ prefs }: { prefs: Prefs }) {
  const update = useMutation(api.account.prefs.update);
  const generateUploadUrl = useMutation(api.account.prefs.generatePhotoUploadUrl);
  const setPhoto = useMutation(api.account.prefs.setPhoto);
  const removePhoto = useMutation(api.account.prefs.removePhoto);

  const [name, setName] = useState(prefs.name ?? "");
  const [theme, setTheme] = useState<Theme | "">(prefs.theme ?? "");
  const [accentColor, setAccentColor] = useState(prefs.accentColor ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function guarded(action: () => Promise<unknown>, ok: string) {
    setError(null);
    setSuccess(null);
    setPending(true);
    try {
      await action();
      setSuccess(ok);
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setPending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void guarded(
      () =>
        update({
          name: name.trim() === "" ? null : name.trim(),
          theme: theme === "" ? null : theme,
          accentColor: accentColor.trim() === "" ? null : accentColor.trim(),
        }),
      "Perfil salvo.",
    );
  }

  function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void guarded(async () => {
      const uploadUrl = await generateUploadUrl({});
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!res.ok) throw new Error(`Falha no envio da foto (${res.status}).`);
      const { storageId } = (await res.json()) as { storageId: string };
      await setPhoto({ storageId: storageId as Id<"_storage"> });
    }, "Foto atualizada.");
  }

  const label = prefs.name ?? prefs.email ?? "você";

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border-2 border-gk-accent bg-gk-surface">
          {prefs.photoUrl ? (
            <img
              src={prefs.photoUrl}
              alt={`Foto de ${label}`}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="font-mono text-lg text-gk-muted">
              {(prefs.name ?? prefs.email ?? "?").slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="profile-photo">Trocar foto</Label>
          <input
            id="profile-photo"
            type="file"
            accept="image/*"
            disabled={pending}
            onChange={handlePhoto}
            className="text-xs text-gk-muted"
          />
          <p className="text-[11px] text-gk-muted">Imagem de até 2 MB.</p>
        </div>
        {prefs.photoUrl ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => void guarded(() => removePhoto({}), "Foto removida.")}
          >
            Remover foto
          </Button>
        ) : null}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="profile-name">Nome</Label>
        <Input
          id="profile-name"
          maxLength={80}
          placeholder={prefs.email ?? "Seu nome"}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={pending}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="profile-theme">Tema</Label>
          <select
            id="profile-theme"
            value={theme}
            onChange={(e) => setTheme(e.target.value as Theme | "")}
            disabled={pending}
            className={selectClass}
          >
            <option value="">Não definido</option>
            <option value="system">Sistema</option>
            <option value="light">Claro</option>
            <option value="dark">Escuro</option>
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="profile-accent">Cor de destaque</Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Escolher cor"
              value={/^#[0-9a-f]{6}$/i.test(accentColor) ? accentColor : "#b670f8"}
              onChange={(e) => setAccentColor(e.target.value)}
              disabled={pending}
              className="h-9 w-12 cursor-pointer rounded border border-white/15 bg-transparent"
            />
            <Input
              id="profile-accent"
              placeholder="#b670f8"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              disabled={pending}
            />
          </div>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="rounded border border-gk-lime/40 bg-gk-lime/10 px-3 py-2 text-xs text-gk-lime">
          {success}
        </p>
      ) : null}

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando..." : "Salvar perfil"}
        </Button>
      </div>
    </form>
  );
}

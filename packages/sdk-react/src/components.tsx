// Componentes de user-prefs do SDK (#22), portados do `packages/user-prefs`: `UserMenu`,
// `NotificationBell` e `WhatsNew`. Sem dependência de design system: classes `gk-*` para o app
// estilizar, estilos inline mínimos e a cor de destaque em `--gk-accent`.
import { useId, useState, type ChangeEvent, type CSSProperties } from "react";
import { useGateKey } from "./GateKeyProvider";
import {
  useAnnouncements,
  useNotifications,
  useUserPrefs,
  type GateKeyTheme,
} from "./GateKeyRealtimeProvider";

const accent = "var(--gk-accent, #b670f8)";

const styles: Record<string, CSSProperties> = {
  wrapper: { position: "relative", display: "inline-block" },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: "50%",
    border: `2px solid ${accent}`,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    fontWeight: 600,
    cursor: "pointer",
    background: "transparent",
    color: "inherit",
    padding: 0,
  },
  avatarImg: { width: "100%", height: "100%", objectFit: "cover" },
  panel: {
    position: "absolute",
    right: 0,
    top: "calc(100% + 8px)",
    minWidth: 260,
    maxWidth: 360,
    padding: 12,
    borderRadius: 8,
    border: "1px solid rgba(127,127,127,.3)",
    background: "var(--gk-surface, #141414)",
    color: "var(--gk-fg, #f5f5f5)",
    boxShadow: "0 8px 24px rgba(0,0,0,.35)",
    zIndex: 50,
    display: "grid",
    gap: 8,
  },
  badge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    background: accent,
    color: "#0a0a0a",
    fontSize: 11,
    fontWeight: 700,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0 4px",
  },
  overlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,.6)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 100,
  },
  dialog: {
    width: "min(520px, 92vw)",
    padding: 20,
    borderRadius: 12,
    background: "var(--gk-surface, #141414)",
    color: "var(--gk-fg, #f5f5f5)",
    border: `1px solid ${accent}`,
    display: "grid",
    gap: 12,
  },
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

// ---------------------------------------------------------------------------
// UserMenu
// ---------------------------------------------------------------------------

export type UserMenuProps = {
  className?: string;
  /** Substitui o logout padrão (`useGateKey().logout()`). */
  onLogout?: () => void;
};

export function UserMenu({ className, onLogout }: UserMenuProps) {
  const { isAuthenticated, user, logout } = useGateKey();
  const { prefs, update, uploadPhoto, removePhoto } = useUserPrefs();
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();

  if (!isAuthenticated) return null;

  const displayName = prefs?.name ?? user?.name ?? user?.email ?? "Usuário";
  const email = prefs?.email ?? user?.email;
  const photoUrl = prefs ? prefs.photoUrl : (user?.picture ?? null);
  const editable = prefs !== undefined && prefs.mode !== "off";

  const run = (p: Promise<unknown>) =>
    p.then(
      () => setError(null),
      (e: unknown) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
    );

  const onPhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void run(uploadPhoto(file));
    event.target.value = "";
  };

  return (
    <div className={["gk-user-menu", className].filter(Boolean).join(" ")} style={styles.wrapper}>
      <button
        type="button"
        aria-label="Menu do usuário"
        aria-expanded={open}
        style={styles.avatar}
        onClick={() => setOpen((o) => !o)}
      >
        {photoUrl ? (
          <img src={photoUrl} alt={displayName} style={styles.avatarImg} />
        ) : (
          <span aria-hidden="true">{initials(displayName)}</span>
        )}
      </button>

      {open ? (
        <div className="gk-user-menu-panel" style={styles.panel}>
          <div>
            <strong>{displayName}</strong>
            {email ? <div style={{ fontSize: 12, opacity: 0.7 }}>{email}</div> : null}
          </div>

          {editable ? (
            <>
              <label htmlFor={`${ids}-name`}>Nome</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  id={`${ids}-name`}
                  value={nameDraft ?? prefs?.name ?? ""}
                  maxLength={80}
                  onChange={(e) => setNameDraft(e.target.value)}
                />
                <button
                  type="button"
                  disabled={nameDraft === null || nameDraft.trim() === ""}
                  onClick={() => {
                    if (nameDraft === null) return;
                    void run(update({ name: nameDraft }).then(() => setNameDraft(null)));
                  }}
                >
                  Salvar nome
                </button>
              </div>

              <label htmlFor={`${ids}-theme`}>Tema</label>
              <select
                id={`${ids}-theme`}
                value={prefs?.theme ?? "system"}
                onChange={(e) => void run(update({ theme: e.target.value as GateKeyTheme }))}
              >
                <option value="system">Sistema</option>
                <option value="light">Claro</option>
                <option value="dark">Escuro</option>
              </select>

              <label htmlFor={`${ids}-accent`}>Cor de destaque</label>
              <input
                id={`${ids}-accent`}
                type="color"
                value={prefs?.accentColor ?? "#b670f8"}
                onChange={(e) => void run(update({ accentColor: e.target.value }))}
              />

              <label htmlFor={`${ids}-photo`}>Foto</label>
              <input id={`${ids}-photo`} type="file" accept="image/*" onChange={onPhoto} />
              {prefs?.photoUrl ? (
                <button type="button" onClick={() => void run(removePhoto())}>
                  Remover foto
                </button>
              ) : null}
            </>
          ) : null}

          {error ? (
            <p role="alert" style={{ color: "#f87171", fontSize: 12, margin: 0 }}>
              {error}
            </p>
          ) : null}

          <button type="button" onClick={() => (onLogout ? onLogout() : void logout())}>
            Sair
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NotificationBell
// ---------------------------------------------------------------------------

export type NotificationBellProps = {
  className?: string;
  /** Abre o link da notificação. Padrão: `window.location.assign(link)`. */
  onNavigate?: (link: string) => void;
};

export function NotificationBell({ className, onNavigate }: NotificationBellProps) {
  const { isAuthenticated } = useGateKey();
  const { items, unreadCount, markRead, markAllRead } = useNotifications();
  const [open, setOpen] = useState(false);

  if (!isAuthenticated) return null;

  const label = unreadCount > 0 ? `Notificações (${unreadCount} não lidas)` : "Notificações";
  const navigate = onNavigate ?? ((link: string) => window.location.assign(link));

  return (
    <div
      className={["gk-notification-bell", className].filter(Boolean).join(" ")}
      style={styles.wrapper}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        style={{ ...styles.avatar, border: "none", position: "relative" }}
        onClick={() => setOpen((o) => !o)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unreadCount > 0 ? (
          <span data-testid="gk-badge" style={styles.badge}>
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="gk-notification-panel" style={styles.panel}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Notificações</strong>
            {unreadCount > 0 ? (
              <button type="button" onClick={() => void markAllRead()}>
                Marcar todas como lidas
              </button>
            ) : null}
          </div>
          {!items || items.length === 0 ? (
            <p style={{ margin: 0, opacity: 0.7 }}>Nenhuma notificação.</p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
              {items.map((n) => (
                <li key={n._id}>
                  <button
                    type="button"
                    className={n.isRead ? "gk-notification" : "gk-notification gk-unread"}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      background: "transparent",
                      color: "inherit",
                      border: "none",
                      borderLeft: `3px solid ${n.isRead ? "transparent" : accent}`,
                      padding: "6px 8px",
                      cursor: "pointer",
                    }}
                    onClick={() => {
                      if (!n.isRead) void markRead(n._id);
                      if (n.link) navigate(n.link);
                    }}
                  >
                    <div style={{ fontWeight: n.isRead ? 400 : 600 }}>{n.title}</div>
                    <div style={{ fontSize: 12, opacity: 0.8 }}>{n.body}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// WhatsNew
// ---------------------------------------------------------------------------

export type WhatsNewProps = {
  className?: string;
};

/** Abre sozinho quando há novidade não vista para o usuário neste app. */
export function WhatsNew({ className }: WhatsNewProps) {
  const { isAuthenticated } = useGateKey();
  const { unread, markRead } = useAnnouncements();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const titleId = useId();

  if (!isAuthenticated) return null;
  const pending = (unread ?? []).filter((a) => !dismissed.includes(a._id));
  const current = pending[0];
  if (!current) return null;

  const position = dismissed.length + 1;
  const total = dismissed.length + pending.length;
  const advance = (ids: string[]) => {
    setDismissed((d) => [...d, ...ids]);
    for (const id of ids) void markRead(id);
  };

  return (
    <div className={["gk-whats-new", className].filter(Boolean).join(" ")} style={styles.overlay}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} style={styles.dialog}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 id={titleId} style={{ margin: 0, fontSize: 18 }}>
            Novidades
          </h2>
          <button
            type="button"
            aria-label="Fechar"
            onClick={() => advance(pending.map((a) => a._id))}
          >
            ×
          </button>
        </div>
        {current.imageUrls.map((src, i) => (
          <img
            key={src}
            src={src}
            alt={i === 0 ? current.title : `${current.title} (imagem ${i + 1})`}
            style={{ width: "100%", borderRadius: 8, maxHeight: 280, objectFit: "cover" }}
          />
        ))}
        <h3 style={{ margin: 0 }}>{current.title}</h3>
        <p style={{ margin: 0, whiteSpace: "pre-line" }}>{current.description}</p>
        {current.link ? (
          <a href={current.link} target="_blank" rel="noreferrer" style={{ color: accent }}>
            Saiba mais
          </a>
        ) : null}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, opacity: 0.7 }}>
            {position} de {total}
          </span>
          <button type="button" onClick={() => advance([current._id])}>
            {pending.length > 1 ? "Próxima" : "Entendi"}
          </button>
        </div>
      </div>
    </div>
  );
}

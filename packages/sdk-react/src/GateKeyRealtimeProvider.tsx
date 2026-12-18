import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useGateKey } from "./GateKeyProvider";
import {
  createConvexRealtimeClient,
  GATEKEY_FUNCTIONS as F,
  type GateKeyRealtimeClient,
} from "./realtime";

export type GateKeyRealtimeProviderProps = {
  /** URL do deployment Convex do GateKey (`https://<deployment>.convex.cloud`). */
  url?: string;
  /** Conexão já criada (testes ou compartilhamento). Tem prioridade sobre `url`. */
  client?: GateKeyRealtimeClient;
  /** Aplica tema (`data-gk-theme`) e cor (`--gk-accent`) do usuário no `<html>`. Padrão: true. */
  applyPrefs?: boolean;
  children: ReactNode;
};

const RealtimeContext = createContext<GateKeyRealtimeClient | null>(null);

/**
 * Conexão em tempo real com o GateKey para `UserMenu`, `NotificationBell` e `WhatsNew`. Fica dentro
 * do `<GateKeyProvider>`: as funções são autenticadas pelo access token do usuário (renovado por
 * evento, a assinatura troca de token sozinha).
 */
export function GateKeyRealtimeProvider({
  url,
  client,
  applyPrefs = true,
  children,
}: GateKeyRealtimeProviderProps) {
  const realtime = useMemo(() => {
    if (client) return client;
    if (!url) throw new Error("GateKeyRealtimeProvider: informe `url` (deployment do GateKey).");
    return createConvexRealtimeClient(url);
  }, [client, url]);

  useEffect(
    () => () => {
      if (!client) void realtime.close?.();
    },
    [realtime, client],
  );

  return (
    <RealtimeContext.Provider value={realtime}>
      {applyPrefs ? <ApplyUserPrefs /> : null}
      {children}
    </RealtimeContext.Provider>
  );
}

function useRealtime(): GateKeyRealtimeClient {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("Use os componentes do GateKey dentro de <GateKeyRealtimeProvider>.");
  return ctx;
}

type QueryState<T> = { token: string | null; data: T | undefined; error: Error | null };

/**
 * Assina uma query pública do GateKey com o access token atual. Ao renovar o token a assinatura
 * troca e o último valor continua na tela até o novo chegar.
 */
export function useGateKeyQuery<T>(
  name: string,
  extraArgs?: Record<string, unknown>,
): { data: T | undefined; error: Error | null } {
  const { accessToken } = useGateKey();
  const realtime = useRealtime();
  const [state, setState] = useState<QueryState<T>>({ token: null, data: undefined, error: null });
  const extraKey = JSON.stringify(extraArgs ?? {});

  useEffect(() => {
    if (!accessToken) return;
    const args = { ...(JSON.parse(extraKey) as Record<string, unknown>), token: accessToken };
    return realtime.onUpdate(
      name,
      args,
      (value) => setState({ token: accessToken, data: value as T, error: null }),
      (error) => setState((s) => ({ ...s, error })),
    );
  }, [realtime, name, accessToken, extraKey]);

  if (!accessToken) return { data: undefined, error: null };
  return { data: state.data, error: state.error };
}

/** Mutation pública do GateKey com o access token injetado. */
export function useGateKeyMutation<R = unknown>(name: string) {
  const { getAccessToken } = useGateKey();
  const realtime = useRealtime();
  return useCallback(
    async (args: Record<string, unknown> = {}): Promise<R> => {
      const token = await getAccessToken();
      if (!token) throw new Error("Sessão do GateKey ausente.");
      return (await realtime.mutation(name, { ...args, token })) as R;
    },
    [getAccessToken, realtime, name],
  );
}

// ---------------------------------------------------------------------------
// Preferências
// ---------------------------------------------------------------------------

export type GateKeyTheme = "light" | "dark" | "system";

export type GateKeyUserPrefs = {
  mode: "shared" | "own" | "off";
  name?: string;
  email?: string | null;
  photoUrl: string | null;
  theme?: GateKeyTheme;
  accentColor?: string;
};

export type GateKeyPrefsPatch = {
  name?: string | null;
  theme?: GateKeyTheme | null;
  accentColor?: string | null;
};

export function useUserPrefs() {
  const { data, error } = useGateKeyQuery<GateKeyUserPrefs>(F.prefsGet);
  const update = useGateKeyMutation<void>(F.prefsUpdate);
  const generateUploadUrl = useGateKeyMutation<string>(F.prefsUploadUrl);
  const setPhoto = useGateKeyMutation<string | null>(F.prefsSetPhoto);
  const removePhoto = useGateKeyMutation<void>(F.prefsRemovePhoto);

  const uploadPhoto = useCallback(
    async (file: Blob): Promise<string | null> => {
      const uploadUrl = await generateUploadUrl();
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!res.ok) throw new Error(`Falha no envio da foto (${res.status}).`);
      const { storageId } = (await res.json()) as { storageId: string };
      return await setPhoto({ storageId });
    },
    [generateUploadUrl, setPhoto],
  );

  return {
    prefs: data,
    error,
    update: (patch: GateKeyPrefsPatch) => update(patch),
    uploadPhoto,
    removePhoto: () => removePhoto(),
  };
}

function ApplyUserPrefs() {
  const { prefs } = useUserPrefs();
  const theme = prefs?.theme;
  const accent = prefs?.accentColor;
  useEffect(() => {
    const root = document.documentElement;
    if (theme) root.setAttribute("data-gk-theme", theme);
    if (accent) root.style.setProperty("--gk-accent", accent);
  }, [theme, accent]);
  return null;
}

// ---------------------------------------------------------------------------
// Notificações e novidades
// ---------------------------------------------------------------------------

export type GateKeyNotification = {
  _id: string;
  title: string;
  body: string;
  link?: string;
  createdAt: number;
  isRead: boolean;
};

export function useNotifications() {
  const { data, error } = useGateKeyQuery<{ items: GateKeyNotification[]; unreadCount: number }>(
    F.notificationsList,
  );
  const markReadMutation = useGateKeyMutation<void>(F.notificationsMarkRead);
  const markAllReadMutation = useGateKeyMutation<{ marked: number }>(F.notificationsMarkAllRead);
  return {
    items: data?.items,
    unreadCount: data?.unreadCount ?? 0,
    error,
    markRead: (notificationId: string, isRead?: boolean) =>
      markReadMutation(isRead === undefined ? { notificationId } : { notificationId, isRead }),
    markAllRead: () => markAllReadMutation(),
  };
}

export type GateKeyAnnouncement = {
  _id: string;
  title: string;
  description: string;
  link?: string;
  imageUrls: string[];
  createdAt: number;
};

export function useAnnouncements() {
  const { data, error } = useGateKeyQuery<GateKeyAnnouncement[]>(F.announcementsListUnread);
  const markReadMutation = useGateKeyMutation<void>(F.announcementsMarkRead);
  return {
    unread: data,
    error,
    markRead: (announcementId: string) => markReadMutation({ announcementId }),
  };
}

/** Item do histórico de novidades: a novidade e se o usuário já a viu. */
export type GateKeyAnnouncementHistoryItem = GateKeyAnnouncement & { isRead: boolean };

/**
 * Histórico de novidades do usuário neste app: lidas e não lidas, inclusive as vencidas (o prazo
 * só tira a novidade do `WhatsNew`), mais novas primeiro, no máximo 50. Requer GateKey com
 * `sdk/announcements:list`.
 */
export function useAnnouncementHistory() {
  const { data, error } = useGateKeyQuery<GateKeyAnnouncementHistoryItem[]>(F.announcementsList);
  const markReadMutation = useGateKeyMutation<void>(F.announcementsMarkRead);
  return {
    items: data,
    error,
    markRead: (announcementId: string) => markReadMutation({ announcementId }),
  };
}

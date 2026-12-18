// Conexão Convex dedicada ao GateKey (#22): prefs, notificações e novidades em tempo real. É uma
// conexão à parte da do app (que segue com o próprio deployment), então não usa o contexto do
// `convex/react`: fala direto com o `ConvexClient` do `convex/browser`.
import { ConvexClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

/** O mínimo que os componentes precisam de uma conexão em tempo real. */
export type GateKeyRealtimeClient = {
  onUpdate(
    name: string,
    args: Record<string, unknown>,
    callback: (value: unknown) => void,
    onError?: (error: Error) => void,
  ): () => void;
  mutation(name: string, args: Record<string, unknown>): Promise<unknown>;
  close?(): void | Promise<void>;
};

/** Nomes das funções públicas do GateKey usadas pelo SDK. */
export const GATEKEY_FUNCTIONS = {
  prefsGet: "sdk/prefs:get",
  prefsUpdate: "sdk/prefs:update",
  prefsUploadUrl: "sdk/prefs:generatePhotoUploadUrl",
  prefsSetPhoto: "sdk/prefs:setPhoto",
  prefsRemovePhoto: "sdk/prefs:removePhoto",
  notificationsList: "sdk/notifications:list",
  notificationsMarkRead: "sdk/notifications:markRead",
  notificationsMarkAllRead: "sdk/notifications:markAllRead",
  announcementsListUnread: "sdk/announcements:listUnread",
  announcementsList: "sdk/announcements:list",
  announcementsMarkRead: "sdk/announcements:markRead",
} as const;

/** Conexão real com o deployment Convex do GateKey (`https://<deployment>.convex.cloud`). */
export function createConvexRealtimeClient(url: string): GateKeyRealtimeClient {
  const client = new ConvexClient(url);
  return {
    onUpdate(name, args, callback, onError) {
      const unsubscribe = client.onUpdate(
        makeFunctionReference<"query">(name),
        args,
        callback,
        onError,
      );
      return () => unsubscribe();
    },
    mutation: (name, args) => client.mutation(makeFunctionReference<"mutation">(name), args),
    close: () => client.close(),
  };
}

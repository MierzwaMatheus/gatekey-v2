import { HudPanel, SectionTitle } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { ExternalLink } from "lucide-react";
import { api } from "../../lib/convexApi";

/** Meus apps: qualquer usuário vê onde tem acesso e abre o app por aqui. */
export function MyAppsSection() {
  const apps = useQuery(api.account.apps.list, {});

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <SectionTitle>Meus apps</SectionTitle>
        <p className="text-sm text-gk-muted">Os apps em que você tem acesso. Clique para abrir.</p>
      </div>

      {apps === undefined ? (
        <p className="text-sm text-gk-muted">Carregando...</p>
      ) : apps.length === 0 ? (
        <HudPanel className="p-6 text-sm text-gk-muted">
          Você ainda não tem acesso a nenhum app. Quando um admin liberar, ele aparece aqui.
        </HudPanel>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {apps.map((app) => (
            <li key={app.clientId}>
              <HudPanel className="flex h-full flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  {app.logoUrl ? (
                    <img src={app.logoUrl} alt="" className="h-10 w-10 rounded-md object-cover" />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-md border border-white/15 font-mono text-sm font-bold text-gk-fg-strong">
                      {app.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate font-medium text-gk-fg-strong">{app.name}</span>
                    <span className="font-mono text-[11px] text-gk-muted">
                      {app.tenantName} · {app.profiles.join(", ")}
                    </span>
                  </div>
                  {app.status === "suspended" ? (
                    <span className="rounded border border-amber-400/40 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                      Suspenso
                    </span>
                  ) : null}
                </div>

                {app.url && app.status === "active" ? (
                  <a
                    href={app.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-[var(--gk-brand-color,#b670f8)] px-4 text-sm font-medium text-black"
                  >
                    Abrir <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : app.status === "suspended" ? (
                  <p className="text-xs text-gk-muted">
                    Seu acesso a este app está suspenso. Fale com o admin.
                  </p>
                ) : (
                  <p className="text-xs text-gk-muted">Este app ainda não tem endereço público.</p>
                )}

                {app.urls.length > 1 && app.status === "active" ? (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
                    {app.urls.map((url) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-gk-muted underline-offset-4 hover:text-gk-fg-strong hover:underline"
                      >
                        {url.replace(/^https?:\/\//, "")}
                      </a>
                    ))}
                  </div>
                ) : null}
              </HudPanel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

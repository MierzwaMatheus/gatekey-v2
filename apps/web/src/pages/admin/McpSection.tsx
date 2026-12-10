import { Button, HudPanel, Input, SectionTitle } from "@gatekey/ui";
import { useAction, useMutation, useQuery } from "convex/react";
import { Copy } from "lucide-react";
import { useState } from "react";
import { convexUrl } from "../../lib/convexUrl";
import { api } from "../../lib/convexApi";
import { formatTimestamp } from "./adminUtils";

/** O MCP fica nas HTTP actions do deployment: `https://<nome>.convex.site/mcp`. */
export function defaultMcpUrl(url: string = convexUrl): string {
  return `${url.replace(/\.convex\.cloud\/?$/, ".convex.site").replace(/\/$/, "")}/mcp`;
}

function CopyLine({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md border border-white/10 bg-black/40 p-2">
      <code className="min-w-0 flex-1 break-all font-mono text-xs text-gk-fg-strong">{value}</code>
      <button
        type="button"
        aria-label="Copiar"
        className="rounded p-1 text-gk-muted hover:bg-white/10 hover:text-gk-fg-strong"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <span className="text-xs text-gk-lime">ok</span> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function McpSection({ mcpUrl = defaultMcpUrl() }: { mcpUrl?: string }) {
  const connections = useQuery(api.mcp.listConnections, {});
  const revoke = useMutation(api.mcp.revokeConnection);
  const createApiKey = useAction(api.mcp.createApiKey);
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const addCommand = `claude mcp add --transport http gatekey ${mcpUrl}`;

  return (
    <div className="grid gap-6">
      <SectionTitle>Agentes (MCP)</SectionTitle>

      <HudPanel className="grid gap-4 p-5">
        <p className="text-sm text-gk-muted">
          O MCP deixa um agente de IA fazer tudo o que este painel faz, com as suas permissões. Cada
          ação fica no audit log.
        </p>
        <div className="grid gap-1">
          <p className="font-mono text-[10px] uppercase tracking-wider text-gk-muted">
            Endereço do servidor
          </p>
          <CopyLine value={mcpUrl} />
        </div>

        <div className="grid gap-2">
          <p className="font-medium text-gk-fg-strong">Claude Code</p>
          <ol className="grid list-decimal gap-1 pl-5 text-sm">
            <li>No terminal, rode uma vez:</li>
          </ol>
          <CopyLine value={addCommand} />
          <ol start={2} className="grid list-decimal gap-1 pl-5 text-sm">
            <li>
              Numa sessão, digite <code className="font-mono">/mcp</code>, escolha{" "}
              <strong>gatekey</strong> e <strong>Authenticate</strong>.
            </li>
            <li>O navegador abre a tela de conexão: confira o agente e clique em Permitir.</li>
          </ol>
        </div>

        <div className="grid gap-2">
          <p className="font-medium text-gk-fg-strong">Claude.ai (web ou desktop)</p>
          <p className="text-sm">
            Em Configurações → Conectores → Adicionar conector personalizado, cole o endereço acima
            e clique em Conectar. A mesma tela de autorização abre.
          </p>
        </div>
      </HudPanel>

      <HudPanel className="grid gap-3 p-5">
        <p className="font-medium text-gk-fg-strong">Agentes conectados</p>
        {connections === undefined ? (
          <p className="text-sm text-gk-muted">Carregando...</p>
        ) : connections.length === 0 ? (
          <p className="text-sm text-gk-muted">Nenhum agente conectado ainda.</p>
        ) : (
          connections.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-white/10 p-3"
            >
              <div className="grid gap-0.5">
                <p className="text-sm text-gk-fg-strong">{c.name}</p>
                <p className="font-mono text-xs text-gk-muted">
                  {c.kind === "apiKey" ? "chave de API" : "OAuth"} · {c.scopes.join(", ")} ·
                  conectado {formatTimestamp(c.createdAt)}
                  {c.lastUsedAt ? ` · último uso ${formatTimestamp(c.lastUsedAt)}` : ""}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => void revoke({ id: c.id })}>
                Desconectar
              </Button>
            </div>
          ))
        )}
      </HudPanel>

      <HudPanel className="grid gap-3 p-5">
        <p className="font-medium text-gk-fg-strong">Chave de API (agentes sem navegador)</p>
        <p className="text-sm text-gk-muted">
          Para agentes que não conseguem abrir a tela de autorização. A chave aparece uma única vez;
          guarde num cofre.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid flex-1 gap-1 text-sm">
            Nome da chave
            <Input
              value={keyName}
              placeholder="ex.: notebook"
              onChange={(e) => setKeyName(e.target.value)}
            />
          </label>
          <Button
            type="button"
            disabled={busy || !keyName.trim()}
            onClick={() => {
              setBusy(true);
              void createApiKey({ name: keyName.trim() })
                .then((r) => {
                  setNewKey(r.apiKey);
                  setKeyName("");
                })
                .finally(() => setBusy(false));
            }}
          >
            Gerar chave
          </Button>
        </div>
        {newKey ? (
          <div className="grid gap-1">
            <p className="text-xs text-gk-muted">
              Comando pronto (a chave não será mostrada de novo):
            </p>
            <CopyLine
              value={`claude mcp add --transport http gatekey ${mcpUrl} --header "Authorization: Bearer ${newKey}"`}
            />
          </div>
        ) : null}
      </HudPanel>
    </div>
  );
}

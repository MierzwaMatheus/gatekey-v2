import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@gatekey/ui";
import {
  ArrowRight,
  GitBranch,
  KeyRound,
  Layers,
  ShieldCheck,
  Sliders,
  Sparkles,
} from "lucide-react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoadExample: () => void;
};

const FLOW_STEPS = [
  {
    icon: GitBranch,
    title: "1. Entidades",
    badge: "Tela de Entidades",
    desc: "Você cadastra os itens reais da empresa (ex.: Regional Sul, Loja Centro).",
    tone: "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
  },
  {
    icon: Layers,
    title: "2. Dimensões",
    badge: "Recorte",
    desc: "Transforma um tipo de entidade em filtro de acesso para este app.",
    tone: "border-cyan-400/30 bg-cyan-500/10 text-cyan-200",
  },
  {
    icon: ShieldCheck,
    title: "3. Perfis & Extras",
    badge: "Papel + Trava",
    desc: "Define o nível (Admin, Gerente) e quais dimensões, escopos e modificadores ele aceita.",
    tone: "border-purple-400/30 bg-purple-500/10 text-purple-200",
  },
  {
    icon: KeyRound,
    title: "4. Token JWT",
    badge: "O que o app lê",
    desc: "Quando o usuário entra, o GateKey entrega tudo estruturado nas claims do token.",
    tone: "border-amber-400/30 bg-amber-500/10 text-amber-200",
  },
];

const BLOCK_CARDS = [
  {
    title: "Dimensão — recorte por entidade",
    example: "Ex.: regional → loja (loja depende de regional)",
    detail:
      "Conecta este app a um tipo cadastrado na tela Entidades. Se uma dimensão depende de outra, na hora de dar acesso ao usuário as opções são filtradas em cascata.",
  },
  {
    title: "Perfil — papel ou nível do usuário",
    example: "Ex.: Gerente (por Loja) ou Admin Geral (exclusivo)",
    detail:
      "É o papel principal escolhido na tela de Usuários. Você pode arrastar Dimensões e Modificadores para dentro de um Perfil para vinculá-los.",
  },
  {
    title: "Escopo — permissões técnicas",
    example: "Ex.: read, write, delete",
    detail:
      "Ações que o usuário pode fazer no app. Um Perfil pode trazer escopos padrão marcados automaticamente.",
  },
  {
    title: "Modificador — extras e travas",
    example: "Ex.: export, approve (exige export)",
    detail:
      "Habilidades opcionais que refinam um perfil. Um modificador pode exigir outro, e você pode limitar quais perfis aceitam quais modificadores.",
  },
];

const FORMAT_CARDS = [
  {
    title: "Acesso simples",
    when: "App sem níveis internos",
    how: "1 perfil sem dimensões (ex.: Usuário). Na tela de Usuários vira só um botão de Liberar/Revogar.",
  },
  {
    title: "Níveis de acesso",
    when: "Papéis no app inteiro",
    how: "Perfis sem dimensões (ex.: Admin, Editor, Leitor). Na tela de Usuários vira um seletor de nível.",
  },
  {
    title: "Acesso por entidade",
    when: "Papel por loja, área ou projeto",
    how: "Perfis ligados a 1 ou mais Dimensões. O usuário pode acumular acessos diferentes em entidades diferentes.",
  },
];

export function AccessSchemaGuideModal({ open, onOpenChange, onLoadExample }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Sliders className="h-5 w-5 text-gk-accent" />
            Como funcionam as Regras de acesso
          </DialogTitle>
          <DialogDescription>
            Entenda como Entidades, Dimensões, Perfis, Escopos e Modificadores se conectam até
            chegar ao Token JWT do aplicativo.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 py-2">
          {/* Diagrama de conexão */}
          <div className="grid gap-2">
            <h3 className="font-mono text-xs uppercase tracking-wider text-gk-muted">
              Fluxo completo (do cadastro ao login)
            </h3>
            <div className="grid gap-2 sm:grid-cols-4">
              {FLOW_STEPS.map((step, idx) => {
                const Icon = step.icon;
                return (
                  <div key={step.title} className="relative flex items-stretch gap-2">
                    <div className={`flex-1 rounded-lg border p-3 ${step.tone}`}>
                      <div className="flex items-center justify-between gap-1">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="font-mono text-[10px] opacity-80">{step.badge}</span>
                      </div>
                      <p className="mt-2 text-xs font-semibold text-gk-fg-strong">{step.title}</p>
                      <p className="mt-1 text-[11px] leading-relaxed opacity-90">{step.desc}</p>
                    </div>
                    {idx < FLOW_STEPS.length - 1 ? (
                      <ArrowRight className="hidden h-4 w-4 shrink-0 self-center text-gk-muted sm:block" />
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* O que significa cada bloco */}
          <div className="grid gap-2">
            <h3 className="font-mono text-xs uppercase tracking-wider text-gk-muted">
              O que significa cada bloco
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {BLOCK_CARDS.map((card) => (
                <div
                  key={card.title}
                  className="rounded-lg border border-white/10 bg-white/[0.03] p-3"
                >
                  <p className="text-xs font-semibold text-gk-fg-strong">{card.title}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-gk-accent">{card.example}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-gk-muted">{card.detail}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Como aparece na tela de Usuários */}
          <div className="grid gap-2">
            <h3 className="font-mono text-xs uppercase tracking-wider text-gk-muted">
              Os 3 formatos na tela de Usuários
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {FORMAT_CARDS.map((fmt) => (
                <div key={fmt.title} className="rounded-lg border border-white/10 bg-black/20 p-3">
                  <p className="text-xs font-semibold text-gk-fg-strong">{fmt.title}</p>
                  <p className="text-[11px] text-gk-accent">{fmt.when}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-gk-muted">{fmt.how}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              onLoadExample();
              onOpenChange(false);
            }}
          >
            <Sparkles className="mr-1.5 h-4 w-4 text-gk-accent" />
            Carregar exemplo interativo no rascunho
          </Button>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            Entendi
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

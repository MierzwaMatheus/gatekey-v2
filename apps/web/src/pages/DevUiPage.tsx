import {
  AuthShell,
  Avatar,
  AvatarFallback,
  Button,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  GateKeyLogo,
  HudPanel,
  Input,
  Label,
  SectionTitle,
  Sidebar,
  TenantBrandSlot,
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@gatekey/ui";
import { KeyRound, Shield, Users } from "lucide-react";
import { useState } from "react";

export function DevUiPage() {
  const [activeNav, setActiveNav] = useState("tokens");
  const [toastOpen, setToastOpen] = useState(false);

  const navItems = [
    {
      id: "tokens",
      label: "Tokens & HUD",
      href: "#tokens",
      icon: <Shield className="h-4 w-4" />,
      active: activeNav === "tokens",
    },
    {
      id: "components",
      label: "Componentes",
      href: "#components",
      icon: <KeyRound className="h-4 w-4" />,
      active: activeNav === "components",
    },
    {
      id: "shells",
      label: "Branding & Shells",
      href: "#shells",
      icon: <Users className="h-4 w-4" />,
      active: activeNav === "shells",
    },
  ];

  return (
    <ToastProvider>
      <div className="flex min-h-screen flex-col bg-gk-bg text-gk-fg lg:flex-row">
        <Sidebar
          navItems={navItems}
          user={{
            name: "Matheus",
            email: "matheus@mmlo.app",
            role: "root_admin",
          }}
          onNavigate={(item) => {
            setActiveNav(item.id);
            document.getElementById(item.id)?.scrollIntoView({ behavior: "smooth" });
          }}
        />

        <main className="flex-1 px-4 py-8 sm:px-8 lg:px-12">
          <div className="mx-auto grid max-w-5xl gap-12">
            <header className="border-b border-white/10 pb-6">
              <SectionTitle as="h1" className="text-2xl sm:text-3xl">
                packages/ui · neon cyberpunk
              </SectionTitle>
              <p className="mt-2 text-sm text-gk-muted">
                Tokens do mmlo.app no esquema neon do Rubrica (#141414/#0A0A0A, #B670F8, #BEF264,
                #22D3EE, Chakra Petch).
              </p>
            </header>

            <section id="tokens" className="grid gap-6">
              <SectionTitle>tokens &amp; molduras HUD</SectionTitle>
              <div className="grid gap-4 sm:grid-cols-3">
                <HudPanel tone="purple">
                  <CardHeader>
                    <CardTitle comment>roxo #B670F8</CardTitle>
                    <CardDescription>Cor primária / marca GateKey</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-10 rounded-md bg-gk-purple shadow-[0_0_18px_color-mix(in_srgb,#b670f8_40%,transparent)]" />
                  </CardContent>
                </HudPanel>

                <HudPanel tone="lime">
                  <CardHeader>
                    <CardTitle comment>lima #BEF264</CardTitle>
                    <CardDescription>Acento / delimitadores /* */</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-10 rounded-md bg-gk-lime shadow-[0_0_18px_color-mix(in_srgb,#bef264_35%,transparent)]" />
                  </CardContent>
                </HudPanel>

                <HudPanel tone="cyan">
                  <CardHeader>
                    <CardTitle comment>ciano #22D3EE</CardTitle>
                    <CardDescription>Acento secundário / badges</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-10 rounded-md bg-gk-cyan shadow-[0_0_18px_color-mix(in_srgb,#22d3ee_35%,transparent)]" />
                  </CardContent>
                </HudPanel>
              </div>
            </section>

            <section id="components" className="grid gap-6">
              <SectionTitle>componentes base</SectionTitle>
              <HudPanel tone="purple">
                <CardHeader>
                  <CardTitle>Botões, Inputs, Avatar, Dialog e Toast</CardTitle>
                  <CardDescription>Base shadcn/Radix com foco e brilho neon.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-6">
                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant="primary">Primary</Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="outline">Outline</Button>
                    <Button variant="ghost">Ghost</Button>
                    <Button variant="destructive">Destructive</Button>
                    <Button variant="link">Link</Button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-2">
                      <Label htmlFor="dev-email">E-mail</Label>
                      <Input id="dev-email" type="email" placeholder="voce@mmlo.app" />
                    </div>
                    <div className="flex items-end gap-4">
                      <Avatar size="sm">
                        <AvatarFallback>M</AvatarFallback>
                      </Avatar>
                      <Avatar size="md">
                        <AvatarFallback>GK</AvatarFallback>
                      </Avatar>
                      <Avatar size="lg">
                        <AvatarFallback>ML</AvatarFallback>
                      </Avatar>
                    </div>
                  </div>
                </CardContent>
                <CardFooter>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="outline">Abrir Dialog</Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Confirmar ação</DialogTitle>
                        <DialogDescription>
                          Exemplo de modal Radix com moldura HUD e foco acessível.
                        </DialogDescription>
                      </DialogHeader>
                      <DialogFooter>
                        <Button variant="primary">Confirmar</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>

                  <Button variant="secondary" onClick={() => setToastOpen(true)}>
                    Disparar Toast
                  </Button>
                </CardFooter>
              </HudPanel>
            </section>

            <section id="shells" className="grid gap-6">
              <SectionTitle>branding por tenant &amp; AuthShell</SectionTitle>
              <div className="grid gap-6 md:grid-cols-2">
                <HudPanel tone="purple">
                  <CardHeader>
                    <CardTitle>Branding padrão (GateKey)</CardTitle>
                    <CardDescription>
                      Sem selo extra quando usa a identidade padrão.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex justify-center py-6">
                    <TenantBrandSlot />
                  </CardContent>
                </HudPanel>

                <HudPanel tone="cyan">
                  <CardHeader>
                    <CardTitle>Tenant com marca própria</CardTitle>
                    <CardDescription>
                      Exibe logo/cor do tenant + &quot;protegido por GateKey&quot;.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex justify-center py-6">
                    <TenantBrandSlot
                      tenant={{
                        name: "Tucano",
                        color: "#22D3EE",
                        isCustomBrand: true,
                      }}
                    />
                  </CardContent>
                </HudPanel>
              </div>

              <div className="grid gap-4 sm:grid-cols-4">
                <HudPanel
                  tone="neutral"
                  className="flex flex-col items-center justify-center gap-2 p-4"
                >
                  <GateKeyLogo variant="lockup-horizontal" tone="color" className="h-7" />
                  <span className="font-mono text-[11px] text-gk-muted">lockup-horizontal</span>
                </HudPanel>
                <HudPanel
                  tone="neutral"
                  className="flex flex-col items-center justify-center gap-2 p-4"
                >
                  <GateKeyLogo variant="lockup-stacked" tone="color" className="h-14" />
                  <span className="font-mono text-[11px] text-gk-muted">lockup-stacked</span>
                </HudPanel>
                <HudPanel
                  tone="neutral"
                  className="flex flex-col items-center justify-center gap-2 p-4"
                >
                  <GateKeyLogo variant="symbol" tone="color" className="h-10" />
                  <span className="font-mono text-[11px] text-gk-muted">symbol</span>
                </HudPanel>
                <HudPanel
                  tone="neutral"
                  className="flex flex-col items-center justify-center gap-2 p-4"
                >
                  <GateKeyLogo variant="symbol-small" className="h-5" />
                  <span className="font-mono text-[11px] text-gk-muted">symbol-small</span>
                </HudPanel>
              </div>

              <div className="overflow-hidden rounded-xl border border-white/10">
                <AuthShell
                  title="entrar no GateKey"
                  subtitle="Preview embutido do AuthShell"
                  tenant={{
                    name: "MY·SHORT",
                    color: "#BEF264",
                    isCustomBrand: true,
                  }}
                  className="min-h-[460px]"
                >
                  <div className="grid gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="auth-preview-email">E-mail</Label>
                      <Input id="auth-preview-email" type="email" placeholder="nome@dominio.app" />
                    </div>
                    <Button variant="primary" className="w-full">
                      Continuar
                    </Button>
                  </div>
                </AuthShell>
              </div>
            </section>
          </div>
        </main>
      </div>

      <Toast open={toastOpen} onOpenChange={setToastOpen} variant="success">
        <div className="grid gap-1">
          <ToastTitle>Sessão atualizada</ToastTitle>
          <ToastDescription>Token e preferências sincronizados no GateKey.</ToastDescription>
        </div>
        <ToastClose />
      </Toast>
      <ToastViewport />
    </ToastProvider>
  );
}

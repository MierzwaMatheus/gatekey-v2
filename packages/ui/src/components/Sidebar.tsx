import { Menu, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { cn } from "../lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "./Avatar";
import { GateKeyLogo, MmloLogo } from "./BrandLogo";

export interface SidebarNavItem {
  id: string;
  label: string;
  href: string;
  icon?: ReactNode;
  active?: boolean;
}

export interface SidebarUser {
  name: string;
  email?: string;
  role?: string;
  avatarSrc?: string;
}

export interface SidebarProps {
  navItems: SidebarNavItem[];
  user: SidebarUser;
  logo?: ReactNode;
  gateKeyLogoSrc?: string;
  mmloLogoSrc?: string;
  onNavigate?: (item: SidebarNavItem) => void;
  footerExtra?: ReactNode;
  className?: string;
}

export function Sidebar({
  navItems,
  user,
  logo,
  gateKeyLogoSrc,
  mmloLogoSrc,
  onNavigate,
  footerExtra,
  className,
}: SidebarProps) {
  const [open, setOpen] = useState(false);
  const initial = user.name.trim().charAt(0).toUpperCase() || "U";

  return (
    <>
      <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-white/10 bg-gk-bg/90 px-4 backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-2.5">
          {logo ?? (
            <div className="flex items-center gap-2">
              <GateKeyLogo src={gateKeyLogoSrc} className="h-6 w-6" />
              <span className="font-mono text-sm font-bold tracking-wider text-gk-fg-strong">
                GateKey
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label={open ? "Fechar menu" : "Abrir menu"}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-white/10 text-gk-fg-strong hover:border-[var(--gk-brand-color,#b670f8)] hover:bg-white/5"
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {open ? (
        <div
          aria-hidden="true"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs lg:hidden"
        />
      ) : null}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-white/10 bg-gk-bg transition-transform duration-200 lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
          className,
        )}
      >
        <div className="flex items-center justify-between px-6 pt-7 pb-3">
          {logo ?? (
            <div className="flex items-center gap-2.5">
              <GateKeyLogo src={gateKeyLogoSrc} className="h-7 w-7" />
              <span className="font-mono text-base font-bold tracking-wider text-gk-fg-strong">
                GateKey
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col items-center border-b border-white/10 px-6 py-5 text-center">
          <Avatar size="lg" className="mb-3">
            {user.avatarSrc ? (
              <AvatarImage src={user.avatarSrc} alt={user.name} />
            ) : null}
            <AvatarFallback>{initial}</AvatarFallback>
          </Avatar>
          <p className="text-base font-bold text-gk-fg-strong">{user.name}</p>
          {user.email ? (
            <p className="mt-0.5 font-mono text-xs text-gk-muted">{user.email}</p>
          ) : null}
          {user.role ? (
            <span className="mt-2 rounded border border-[color-mix(in_srgb,var(--gk-accent-2,#22d3ee)_40%,transparent)] bg-[color-mix(in_srgb,var(--gk-accent-2,#22d3ee)_10%,transparent)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--gk-accent-2,#22d3ee)]">
              {user.role}
            </span>
          ) : null}
        </div>

        <nav aria-label="Navegação principal" className="flex-1 overflow-y-auto p-4">
          <ul className="grid gap-1">
            {navItems.map((item) => (
              <li key={item.id}>
                <a
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  onClick={(event) => {
                    if (onNavigate) {
                      event.preventDefault();
                      onNavigate(item);
                    }
                    setOpen(false);
                  }}
                  className={cn(
                    "relative flex min-h-11 items-center gap-3 overflow-hidden rounded-md border border-transparent px-3.5 py-2.5 text-sm font-medium transition-colors",
                    item.active
                      ? "border-white/10 bg-white/5 text-gk-fg-strong before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[var(--gk-brand-color,#b670f8)] before:shadow-[0_0_10px_var(--gk-brand-color,#b670f8)]"
                      : "text-gk-muted hover:bg-white/5 hover:text-gk-fg-strong",
                  )}
                >
                  {item.icon ? (
                    <span
                      className={cn(
                        "shrink-0",
                        item.active
                          ? "text-[var(--gk-brand-color,#b670f8)]"
                          : "text-gk-muted",
                      )}
                    >
                      {item.icon}
                    </span>
                  ) : null}
                  <span>{item.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-t border-white/10 px-6 py-4">
          {footerExtra ? <div className="mb-3">{footerExtra}</div> : null}
          <div className="flex items-center justify-between gap-2 text-xs text-gk-muted">
            <span className="font-mono uppercase tracking-wider">
              desenvolvido por
            </span>
            <MmloLogo src={mmloLogoSrc} className="h-4 text-gk-fg-strong" />
          </div>
        </div>
      </aside>
    </>
  );
}

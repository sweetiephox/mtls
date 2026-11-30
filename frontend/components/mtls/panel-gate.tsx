"use client"

import { createContext, useContext, useEffect, useState } from "react"
import {
  FileClockIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  RefreshCwIcon,
  ShieldOffIcon,
  UsersIcon,
  UsersRoundIcon,
} from "lucide-react"

import {
  AppShell,
  ProductMark,
  type NavGroup,
} from "@/components/kit/app-shell"
import { PanelBreadcrumb } from "@/components/kit/crumbs"
import { OperatorBadge } from "@/components/kit/operator"
import { PanelProvider } from "@/components/kit/panel-context"
import { EmptyState, ErrorState, LoadingState } from "@/components/kit/states"
import { Tag } from "@/components/kit/tag"
import { ThemeToggle } from "@/components/kit/theme-toggle"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useRefreshOnFocus } from "@/components/mtls/use-refresh-on-focus"
import { usePoll } from "@/hooks/use-poll"
import { api, onForbidden, type Me } from "@/lib/mtls-api"
import { kitConfig } from "@/kit.config"

/**
 * The sidebar's sections. Create and detail pages live under their section
 * (/users/new, /users/view?name=…) and keep it lit.
 */
export const NAV: NavGroup[] = [
  {
    label: "Authority",
    items: [
      {
        href: "/",
        label: "Overview",
        icon: <LayoutDashboardIcon aria-hidden />,
      },
      { href: "/users", label: "Users", icon: <UsersIcon aria-hidden /> },
      {
        href: "/groups",
        label: "Groups",
        icon: <UsersRoundIcon aria-hidden />,
      },
      {
        href: "/certs",
        label: "Certificates",
        icon: <KeyRoundIcon aria-hidden />,
      },
      {
        href: "/audit",
        label: "Audit log",
        icon: <FileClockIcon aria-hidden />,
      },
    ],
  },
]

const CRUMBS = { new: "New user", view: "User", issue: "Issue certificate" }

const MeContext = createContext<Me | null>(null)

/** The signed-in administrator (always a member of sudo inside the shell). */
export function useMe(): Me | null {
  return useContext(MeContext)
}

/** The sidebar state the shadcn sidebar wrote to its cookie, read once in the browser. */
function sidebarOpen(): boolean {
  if (typeof document === "undefined") return true
  return !document.cookie.split("; ").includes("sidebar_state=false")
}

/**
 * Who is this? `GET /api/me` decides what the page shows: the panel for
 * members of sudo, a short explanation for everyone else. The identity is
 * the client certificate's, checked by Caddy; there is no sign-in here.
 *
 * It is checked again whenever the window gets focus and after any 403
 * (permissions may have changed: a demoted administrator gets the non-sudo
 * screen, a promoted user the panel), so an open tab never keeps a shell
 * the server no longer backs.
 */
export function PanelGate({ children }: { children: React.ReactNode }) {
  const me = usePoll((signal) => api.me(signal))
  const recheck = me.reload
  useRefreshOnFocus(recheck)
  useEffect(() => onForbidden(recheck), [recheck])
  // Read on the first client render: the shell only mounts after /api/me.
  const [open] = useState(sidebarOpen)

  const checking = me.initial && !me.error
  if (checking || me.data?.sudo) {
    // The same shell (and tree) while checking and after: the logo and the
    // sidebar never move or swap layouts on a reload, and React keeps the
    // shell mounted when the identity arrives.
    const who = checking ? null : (me.data ?? null)
    return (
      <MeContext value={who}>
        <PanelProvider>
          <AppShell
            defaultOpen={open}
            product={kitConfig.productName}
            icon={kitConfig.icon}
            nav={who ? NAV : []}
            breadcrumb={
              who ? (
                <PanelBreadcrumb groups={NAV} home="/" labels={CRUMBS} />
              ) : null
            }
            footer={
              who ? (
                <OperatorBadge
                  name={who.username}
                  detail="via client certificate"
                />
              ) : null
            }
          >
            {who ? (
              children
            ) : (
              <LoadingState
                label="Checking your certificate…"
                className="justify-center py-24"
              />
            )}
          </AppShell>
        </PanelProvider>
      </MeContext>
    )
  }
  if (!me.data) {
    return (
      <Standalone>
        <ErrorState
          title="Couldn’t check who you are"
          message={me.error ?? undefined}
          onRetry={me.reload}
          retrying={me.loading}
        />
      </Standalone>
    )
  }
  return (
    <Standalone>
      <EmptyState
        icon={ShieldOffIcon}
        titleAs="h1"
        className="wrap-anywhere"
        title={`Signed in as ${me.data.username}`}
        description={
          <span className="grid gap-3">
            <span>
              Only members of <span className="font-mono">sudo</span> can use
              this panel. Ask an administrator if you need access.
            </span>
            <span className="flex flex-wrap items-center justify-center gap-1">
              {me.data.groups.length ? (
                <>
                  <span className="text-xs">Your groups:</span>
                  {me.data.groups.map((group) => (
                    <Tag key={group} mono>
                      {group}
                    </Tag>
                  ))}
                </>
              ) : (
                <span className="text-xs">You are in no groups.</span>
              )}
            </span>
          </span>
        }
        action={
          <Button variant="outline" disabled={me.loading} onClick={recheck}>
            {me.loading ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCwIcon data-icon="inline-start" aria-hidden />
            )}
            Check again
          </Button>
        }
      />
    </Standalone>
  )
}

/** A page without the shell: the product mark, the theme toggle and one message. */
function Standalone({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-12 items-center justify-between border-b border-shell-line px-3">
        <ProductMark product={kitConfig.productName} icon={kitConfig.icon} />
        <ThemeToggle />
      </header>
      <main className="mx-auto grid w-full max-w-xl flex-1 content-center px-4 py-10">
        {children}
      </main>
    </div>
  )
}

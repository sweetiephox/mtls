"use client"

import { useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  KeyRoundIcon,
  RefreshCwIcon,
  SearchXIcon,
  Trash2Icon,
} from "lucide-react"

import { ConfirmDialog } from "@/components/kit/confirm-dialog"
import { SetCrumb } from "@/components/kit/crumbs"
import { Facts } from "@/components/kit/facts"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/kit/leave-guard"
import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { PageHeader, Section } from "@/components/kit/page-header"
import { EmptyState, ErrorState, PageSkeleton } from "@/components/kit/states"
import { Tag } from "@/components/kit/tag"
import { Time } from "@/components/kit/time"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { CertTable } from "@/components/mtls/cert-table"
import {
  FeedWarning,
  REVOCATION_TIMING,
  useOverview,
} from "@/components/mtls/feed-status"
import { GroupsInput, withPending } from "@/components/mtls/groups-input"
import { useMe } from "@/components/mtls/panel-gate"
import { useRefreshOnFocus } from "@/components/mtls/use-refresh-on-focus"
import { usePoll } from "@/hooks/use-poll"
import { num } from "@/lib/format"
import {
  ApiError,
  api,
  messageOf,
  type User,
  type UserDetail,
} from "@/lib/mtls-api"
import { ROOT, SUDO } from "@/lib/names"

export const issueHref = (name: string) =>
  `/users/issue?name=${encodeURIComponent(name)}`

/** /users/view?name=…: one user, their groups and certificates. */
export function UserView() {
  const name = useSearchParams().get("name") ?? ""
  const user = usePoll<UserDetail | null>(
    async (signal) => {
      if (!name) return null
      try {
        return await api.user(name, signal)
      } catch (error) {
        // Deleted, or a typo in the address: say so instead of failing.
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
    },
    // Polled like the lists, and again on focus: groups and certificate
    // states change from other tabs and the command line. The editor keeps
    // unsaved edits across refreshes (GroupsEditor).
    { key: name, every: 30_000 }
  )
  useRefreshOnFocus(user.reload)

  if (user.data === null) {
    return (
      <EmptyState
        icon={SearchXIcon}
        titleAs="h1"
        title="No such user"
        description={
          name ? (
            <span className="wrap-anywhere">
              There is no user named {name}.
            </span>
          ) : (
            "No user was named in the address."
          )
        }
        action={<LinkButton href="/users">Users</LinkButton>}
      />
    )
  }
  if (!user.data) {
    return user.error ? (
      <ErrorState
        title="Couldn’t load the user"
        message={user.error}
        onRetry={user.reload}
      />
    ) : (
      <PageSkeleton back actions stats rows={3} variant="detail" />
    )
  }
  return <UserDetailView user={user.data} reload={user.reload} poll={user} />
}

function UserDetailView({
  user,
  reload,
  poll,
}: {
  user: UserDetail
  reload: () => void
  poll: { updatedAt: number | null; loading: boolean; error: string | null }
}) {
  const router = useRouter()
  const me = useMe()
  const overview = useOverview()
  const [deleting, setDeleting] = useState(false)
  const isRoot = user.name.toLowerCase() === ROOT
  const isMe = me?.username.toLowerCase() === user.name.toLowerCase()

  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <SetCrumb segment="view" label={user.name} />
      <PageHeader
        back={{ href: "/users", label: "Users" }}
        title={<span className="wrap-anywhere">{user.name}</span>}
        mono
        meta={isMe ? <Tag>you</Tag> : null}
        status={
          <Freshness
            updatedAt={poll.updatedAt}
            loading={poll.loading}
            error={poll.error}
            onRefresh={reload}
          />
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={isRoot}
              title={isRoot ? "root can’t be deleted" : undefined}
              onClick={() => setDeleting(true)}
            >
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete user
            </Button>
            <LinkButton href={issueHref(user.name)} variant="default" size="sm">
              <KeyRoundIcon data-icon="inline-start" aria-hidden />
              Issue certificate
            </LinkButton>
          </>
        }
      />
      {poll.error ? (
        <ErrorState
          title="Couldn’t refresh the user"
          message={poll.error}
          onRetry={reload}
        />
      ) : null}
      <Facts
        items={[
          { label: "Created", value: <Time iso={user.created_at} /> },
          {
            label: "Created by",
            value: (
              <span className="font-mono wrap-anywhere">
                {user.created_by || "—"}
              </span>
            ),
          },
          { label: "Live certificates", value: num(user.live_certs) },
          { label: "All certificates", value: num(user.certs.length) },
        ]}
      />

      <GroupsEditor key={user.name} user={user} reload={reload} />

      <Section id="certs" title="Certificates" description={REVOCATION_TIMING}>
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <FeedWarning overview={overview} />
          <CertTable
            certs={user.certs}
            onChanged={reload}
            empty={`${user.name} has no certificates yet. Issue one to let them in.`}
          />
        </div>
      </Section>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${user.name}?`}
        description={`Their ${user.certs.length === 1 ? "certificate is" : `${num(user.certs.length)} certificates are`} deleted with them and stop working within seconds while Caddy’s access-list feed is healthy. This can’t be undone.`}
        action="Delete user"
        typeToConfirm={user.name}
        onConfirm={async () => {
          await api.deleteUser(user.name)
          toast.add({
            title: "User deleted",
            description: user.name,
            type: "success",
          })
          router.replace("/users")
        }}
      />
    </div>
  )
}

type Base = Pick<User, "groups" | "revision">

const sameGroups = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((g, i) => g === b[i])

/**
 * Add and remove groups, then Save. root's sudo can't be removed.
 *
 * The editor works against the revision it loaded (`base`). A refresh with a
 * newer revision is taken in silently while nothing is edited; with unsaved
 * edits they stay on screen and a notice offers the server's groups. Save
 * sends the loaded revision, so a change made meanwhile elsewhere answers
 * 409 instead of being overwritten.
 */
function GroupsEditor({
  user,
  reload,
}: {
  user: UserDetail
  reload: () => void
}) {
  const [base, setBase] = useState<Base>({
    groups: user.groups,
    revision: user.revision,
  })
  const [groups, setGroups] = useState<string[]>(user.groups)
  const [pending, setPending] = useState("")
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const isRoot = user.name.toLowerCase() === ROOT
  const dirty = !sameGroups(groups, base.groups) || pending.trim() !== ""
  const newer = user.revision !== base.revision

  // A refresh brought a newer revision and nothing is edited: take it in
  // (adjusting state during render, per the React docs).
  if (newer && !dirty && !busy) {
    setBase({ groups: user.groups, revision: user.revision })
    setGroups(user.groups)
    setConflict(false)
    setError(null)
  }

  const guard = useLeaveGuard(dirty || busy)

  /** Adopt the server's current revision as the base, keeping the edits. */
  function rebase() {
    setBase({ groups: user.groups, revision: user.revision })
    setConflict(false)
    setError(null)
  }

  function discard() {
    setBase({ groups: user.groups, revision: user.revision })
    setGroups(user.groups)
    setPending("")
    setTried(false)
    setConflict(false)
    setError(null)
  }

  async function save() {
    setTried(true)
    const resolved = withPending(groups, pending)
    if (resolved.problem) {
      document.getElementById("groups-add")?.focus()
      return
    }
    setGroups(resolved.groups)
    setPending("")
    setTried(false)
    setBusy(true)
    setError(null)
    setConflict(false)
    try {
      const saved = await api.setGroups(
        user.name,
        resolved.groups,
        base.revision
      )
      setBase({ groups: saved.groups, revision: saved.revision })
      setGroups(saved.groups)
      toast.add({
        title: "Groups saved",
        description: user.name,
        type: "success",
      })
      reload()
    } catch (caught) {
      setError(messageOf(caught))
      if (isStale(caught)) setConflict(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      id="groups"
      title="Groups"
      description={
        isRoot
          ? "root always stays in sudo."
          : "Sites name the groups they let in. Members of sudo administer this panel."
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={!dirty || busy}
            onClick={discard}
          >
            Discard
          </Button>
          <Button
            size="sm"
            variant={dirty ? "default" : "outline"}
            disabled={!dirty || busy}
            onClick={save}
          >
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Save groups
          </Button>
        </>
      }
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 surface p-4">
        {newer && dirty && !conflict ? (
          <Alert role="status">
            <AlertTitle>Changed elsewhere since you started editing</AlertTitle>
            <AlertDescription className="grid gap-2">
              <span className="wrap-anywhere">
                The groups are now:{" "}
                <span className="font-mono">
                  {user.groups.length ? user.groups.join(", ") : "none"}
                </span>
                . Saving would replace them with yours.
              </span>
              <span className="flex flex-wrap gap-2">
                <Button size="xs" variant="outline" onClick={discard}>
                  Use theirs
                </Button>
                <Button size="xs" variant="outline" onClick={rebase}>
                  Keep mine
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        ) : null}
        <GroupsInput
          id="groups-add"
          label="Add a group"
          value={groups}
          onChange={(next) => {
            setGroups(next)
            setError(null)
          }}
          pending={pending}
          onPendingChange={setPending}
          showProblem={tried}
          locked={isRoot ? [SUDO] : []}
          lockedHint="root always stays in sudo"
          disabled={busy}
        />
        {error ? (
          <div role="alert" className="grid gap-2 text-sm text-destructive">
            <p className="wrap-anywhere">{error}</p>
            {conflict ? (
              <p className="flex flex-wrap items-center gap-2 text-foreground">
                <span className="text-muted-foreground">
                  Your edits are kept.
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    // The newest groups arrive with the reload; the notice
                    // above then shows them next to these edits.
                    setConflict(false)
                    setError(null)
                    reload()
                  }}
                >
                  <RefreshCwIcon data-icon="inline-start" aria-hidden />
                  Reload the user
                </Button>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <LeaveGuardDialog
        guard={guard}
        title={busy ? "Leave while saving?" : "Discard your changes?"}
        description={
          busy
            ? "The groups are being saved. If you leave now, check this user before changing them again."
            : "Your unsaved group changes are lost if you leave this page."
        }
      />
    </Section>
  )
}

/**
 * A 409 for an edit made against an old revision: the server marks it
 * {"code": "stale"} (root's sudo rule answers 409 too, without it).
 */
const isStale = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  (error.detail as { code?: unknown } | undefined)?.code === "stale"

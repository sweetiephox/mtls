"use client"

import { useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { KeyRoundIcon, SearchXIcon, Trash2Icon } from "lucide-react"

import { ConfirmDialog } from "@/components/kit/confirm-dialog"
import { SetCrumb } from "@/components/kit/crumbs"
import { Facts } from "@/components/kit/facts"
import { Freshness } from "@/components/kit/freshness"
import { LinkButton } from "@/components/kit/link-button"
import { PageHeader, Section } from "@/components/kit/page-header"
import { EmptyState, ErrorState, PageSkeleton } from "@/components/kit/states"
import { Tag } from "@/components/kit/tag"
import { Time } from "@/components/kit/time"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { CertTable } from "@/components/mtls/cert-table"
import { GroupsInput } from "@/components/mtls/groups-input"
import { useMe } from "@/components/mtls/panel-gate"
import { usePoll } from "@/hooks/use-poll"
import { num } from "@/lib/format"
import { ApiError, api, messageOf, type UserDetail } from "@/lib/mtls-api"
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
    { key: name }
  )

  if (user.data === null) {
    return (
      <EmptyState
        icon={SearchXIcon}
        titleAs="h1"
        title="No such user"
        description={
          name
            ? `There is no user named ${name}.`
            : "No user was named in the address."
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
  const [deleting, setDeleting] = useState(false)
  const isRoot = user.name.toLowerCase() === ROOT
  const isMe = me?.username.toLowerCase() === user.name.toLowerCase()

  return (
    <div className="grid gap-8">
      <SetCrumb segment="view" label={user.name} />
      <PageHeader
        back={{ href: "/users", label: "Users" }}
        title={user.name}
        mono
        meta={isMe ? <Tag>you</Tag> : null}
        status={
          <Freshness
            updatedAt={poll.updatedAt}
            loading={poll.loading}
            error={poll.error}
            onRefresh={reload}
            staleAfter={3600}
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
            value: <span className="font-mono">{user.created_by || "—"}</span>,
          },
          { label: "Live certificates", value: num(user.live_certs) },
          { label: "All certificates", value: num(user.certs.length) },
        ]}
      />

      <GroupsEditor key={user.groups.join(",")} user={user} onSaved={reload} />

      <Section
        id="certs"
        title="Certificates"
        description="Revoking takes effect on every site within seconds."
      >
        <CertTable
          certs={user.certs}
          onChanged={reload}
          empty={`${user.name} has no certificates yet. Issue one to let them in.`}
        />
      </Section>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${user.name}?`}
        description={`Their ${user.certs.length === 1 ? "certificate is" : `${num(user.certs.length)} certificates are`} deleted with them and stop working within seconds. This can’t be undone.`}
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

/** Add and remove groups, then Save. root's sudo can't be removed. */
function GroupsEditor({
  user,
  onSaved,
}: {
  user: UserDetail
  onSaved: () => void
}) {
  const [groups, setGroups] = useState<string[]>(user.groups)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isRoot = user.name.toLowerCase() === ROOT
  const dirty =
    groups.length !== user.groups.length ||
    groups.some((g, i) => g !== user.groups[i])

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await api.setGroups(user.name, groups)
      toast.add({
        title: "Groups saved",
        description: user.name,
        type: "success",
      })
      onSaved()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : messageOf(caught))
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
            onClick={() => {
              setGroups(user.groups)
              setError(null)
            }}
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
      <div className="grid gap-2 surface p-4">
        <GroupsInput
          id="groups-add"
          value={groups}
          onChange={(next) => {
            setGroups(next)
            setError(null)
          }}
          locked={isRoot ? [SUDO] : []}
          lockedHint="root always stays in sudo"
          disabled={busy}
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </Section>
  )
}

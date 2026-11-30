import type { Metadata } from "next"

import { PageHeader } from "@/components/kit/page-header"
import { NewUserForm } from "@/components/mtls/new-user-form"

export const metadata: Metadata = { title: "New user" }

export default function Page() {
  return (
    <>
      <PageHeader
        back={{ href: "/users", label: "Users" }}
        title="New user"
        description="Then issue them a certificate from their page."
      />
      <NewUserForm />
    </>
  )
}

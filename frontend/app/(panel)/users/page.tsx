import type { Metadata } from "next"
import { Suspense } from "react"

import { PageSkeleton } from "@/components/kit/states"
import { UsersView } from "@/components/mtls/users-view"

export const metadata: Metadata = { title: "Users" }

export default function Page() {
  return (
    // Reads the query string (useSearchParams): rendered in the browser.
    <Suspense fallback={<PageSkeleton actions filters rows={6} />}>
      <UsersView />
    </Suspense>
  )
}

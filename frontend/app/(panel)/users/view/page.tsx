import type { Metadata } from "next"
import { Suspense } from "react"

import { PageSkeleton } from "@/components/kit/states"
import { UserView } from "@/components/mtls/user-view"

export const metadata: Metadata = { title: "User" }

export default function Page() {
  return (
    // Reads the query string (useSearchParams): rendered in the browser.
    <Suspense
      fallback={<PageSkeleton back actions stats rows={3} variant="detail" />}
    >
      <UserView />
    </Suspense>
  )
}

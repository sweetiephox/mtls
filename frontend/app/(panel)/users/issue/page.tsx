import type { Metadata } from "next"
import { Suspense } from "react"

import { PageSkeleton } from "@/components/kit/states"
import { IssueForm } from "@/components/mtls/issue-form"

export const metadata: Metadata = { title: "Issue certificate" }

export default function Page() {
  return (
    // Reads the query string (useSearchParams): rendered in the browser.
    <Suspense fallback={<PageSkeleton back variant="form" />}>
      <IssueForm />
    </Suspense>
  )
}

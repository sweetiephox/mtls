import type { Metadata } from "next"
import { Suspense } from "react"

import { PageSkeleton } from "@/components/kit/states"
import { AuditView } from "@/components/mtls/audit-view"

export const metadata: Metadata = { title: "Audit log" }

export default function Page() {
  return (
    // Reads the query string (useSearchParams): rendered in the browser.
    <Suspense fallback={<PageSkeleton filters rows={10} />}>
      <AuditView />
    </Suspense>
  )
}

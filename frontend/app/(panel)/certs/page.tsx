import type { Metadata } from "next"
import { Suspense } from "react"

import { PageSkeleton } from "@/components/kit/states"
import { CertsView } from "@/components/mtls/certs-view"

export const metadata: Metadata = { title: "Certificates" }

export default function Page() {
  return (
    // Reads the query string (useSearchParams): rendered in the browser.
    <Suspense fallback={<PageSkeleton filters rows={6} />}>
      <CertsView />
    </Suspense>
  )
}

import { BanIcon } from "lucide-react"

import { defineStatuses } from "@/components/kit/status-badge"

/** Certificate states, as the backend sends them (DESIGN.md › Badges). */
export const CERT_STATUS = defineStatuses({
  live: { tone: "ok", label: "Live" },
  revoked: { tone: "neutral", label: "Revoked", icon: BanIcon },
  expired: { tone: "warn", label: "Expired" },
})

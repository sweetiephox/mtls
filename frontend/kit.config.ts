import { KeyRoundIcon } from "lucide-react"

import type { KitConfig } from "@/lib/kit-config"

export type { KitConfig } from "@/lib/kit-config"

/** Who this panel is (field docs: lib/kit-config.ts). */
export const kitConfig: KitConfig = {
  productName: "mTLS",
  description: "Users, groups and client certificates for the mtls Caddy CA.",
  icon: KeyRoundIcon,
  numbers: { locale: "en-US", groupSeparator: null },
  // The Caddy plugin sets it; the panel reads the identity from GET /api/me.
  operatorHeader: "X-Mtls-Username",
}

import { SearchXIcon } from "lucide-react"

import { NotFoundCrumb } from "@/components/kit/crumbs"
import { LinkButton } from "@/components/kit/link-button"
import { EmptyState } from "@/components/kit/states"
import { PanelGate } from "@/components/mtls/panel-gate"

/** 404.html: the Go server answers unknown paths with it, inside the shell. */
export default function NotFound() {
  return (
    <PanelGate>
      <NotFoundCrumb />
      <EmptyState
        icon={SearchXIcon}
        titleAs="h1"
        title="Nothing at this address"
        description="The page may have moved, or the link has a typo."
        action={<LinkButton href="/">Overview</LinkButton>}
      />
    </PanelGate>
  )
}

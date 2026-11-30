import { UserIcon } from "lucide-react"

import { defineEntities } from "@/components/kit/entity-chip"

/** The panel's one URL mapping for linked entities (DESIGN.md › EntityChip). */
export const userHref = (name: string) =>
  `/users/view?name=${encodeURIComponent(name)}`

export const entities = defineEntities<{ user: { name: string } }>({
  user: { icon: UserIcon, href: ({ name }) => userHref(name), mono: true },
})

export const EntityLink = entities.Chip

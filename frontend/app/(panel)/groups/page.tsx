import type { Metadata } from "next"

import { GroupsView } from "@/components/mtls/groups-view"

export const metadata: Metadata = { title: "Groups" }

export default function Page() {
  return <GroupsView />
}

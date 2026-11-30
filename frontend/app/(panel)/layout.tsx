import { PanelGate } from "@/components/mtls/panel-gate"

/** Every page: checks who is signed in (GET /api/me), then the shell. */
export default function PanelLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <PanelGate>{children}</PanelGate>
}

/**
 * next/navigation and next/link without the app router, for component tests.
 * `setSearch` changes what useSearchParams returns; `router` records calls.
 */
import { vi } from "vitest"

export const router = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}

let search = new URLSearchParams()
let pathname = "/"
export function setLocation(path: string, query = "") {
  pathname = path
  search = new URLSearchParams(query)
}

export const navigationMock = {
  useRouter: () => router,
  useSearchParams: () => search,
  usePathname: () => pathname,
}

export function LinkMock({
  href,
  ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string
  prefetch?: unknown
}) {
  const { prefetch, ...rest } = props
  void prefetch // next/link's own prop, not an <a> attribute
  // eslint-disable-next-line no-restricted-syntax -- the stand-in for next/link itself
  return <a href={href} {...rest} />
}

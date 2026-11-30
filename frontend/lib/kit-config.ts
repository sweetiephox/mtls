import type { ProductIcon } from "@/components/kit/app-shell"

/**
 * The shape of `kit.config.ts` at the project root: the one place a panel
 * says who it is. The kit reads it for the product mark and page titles
 * (app/layout.tsx), the number formatter (lib/format.ts) and the identity
 * header (lib/operator.ts). `bin/new-panel` writes a filled-in copy.
 */
export type KitConfig = {
  /** The product's name, spelled as everywhere else. One line in the sidebar. */
  productName: string
  /** One sentence for `metadata.description`. */
  description: string
  /** The product's mark (DESIGN.md › Icons): lucide first, else `bin/icon add`. */
  icon: ProductIcon
  numbers: {
    /** BCP 47 locale for digits, decimals and compact notation. */
    locale: string
    /**
     * The thousands separator. `null` keeps the locale's own (en-US: "2,870");
     * " " (narrow no-break space) gives "2 870" and never wraps.
     */
    groupSeparator: string | null
  }
  /**
   * The request header the access proxy puts the verified client identity in
   * (for mTLS: the client certificate's identity). The proxy must set it on
   * every request and drop any copy the client sent; only the proxy may reach
   * the panel's port. Header names are case-insensitive.
   */
  operatorHeader: string
  /**
   * How long the `/api` proxy waits for the backend to start answering, in ms
   * (default 30 000). Raise it when a backend call is known to take longer (a check
   * that scans for 30 s), and keep it under the browser's own 60 s.
   */
  apiTimeoutMs?: number
}

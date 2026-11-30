/**
 * Hands the browser a file made in the page (a Blob behind an object URL and
 * a temporary `<a download>`): no request, nothing inline for the CSP.
 */
export function saveFile(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.rel = "noopener"
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** base64 → bytes (for the PKCS#12 the server returns once). */
export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** "ab12cd34…ef90": enough of a fingerprint or serial to tell them apart. */
export const shortHex = (value: string, head = 12) =>
  value.length > head + 4 ? `${value.slice(0, head)}…` : value

// Renders app/icon.png (64 px, rounded tile) and app/apple-icon.png (180 px, square: iOS
// rounds it) from lucide's key-round, the panel's product icon (kit.config.ts).
// Run from frontend/: node scripts/make-icons.mjs
import { writeFile } from "node:fs/promises"
import sharp from "sharp"
import { __iconData as key } from "lucide-react/dist/esm/icons/key-round.mjs"

const TILE = "#FDC700"
const GLYPH = "#733E0A"
const GLYPH_SHARE = 0.72 // of the tile's side

function svg(size, radius) {
  const g = size * GLYPH_SHARE
  const off = (size - g) / 2
  const nodes = key.node
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .filter(([k]) => k !== "key")
        .map(([k, v]) => `${k}="${v === "currentColor" ? GLYPH : v}"`)
        .join(" ")
      return `<${tag} ${a}/>`
    })
    .join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
<rect width="${size}" height="${size}" rx="${radius}" fill="${TILE}"/>
<g transform="translate(${off} ${off}) scale(${g / 24})" fill="none" stroke="${GLYPH}"
   stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${nodes}</g></svg>`
}

for (const [file, size, radius] of [
  ["app/icon.png", 64, 16],
  ["app/apple-icon.png", 180, 0],
]) {
  await writeFile(
    file,
    await sharp(Buffer.from(svg(size, radius)))
      .png()
      .toBuffer()
  )
  console.log("wrote", file)
}

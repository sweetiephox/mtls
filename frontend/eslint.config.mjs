import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Design rules as code (DESIGN.md › No clickable text, › Dropdowns).
  //
  // No clickable text: a bare <Link> renders words that navigate. A link is a
  // Button (`render={<Link … />}`), a LinkButton (components/kit/link-button.tsx), an EntityChip,
  // a whole row (RowLink, components/kit/row-link.tsx), a sidebar item or a
  // tab. The three link components are the only files allowed a bare <Link>.
  {
    files: ["**/*.tsx"],
    ignores: [
      "components/kit/entity-chip.tsx",
      "components/kit/link-button.tsx",
      "components/kit/row-link.tsx",
      "components/ui/**",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXElement[openingElement.name.name=/^(Link|IntentLink)$/]:not(JSXAttribute[name.name='render'] JSXElement)",
          message:
            "No clickable text: use RowLink (a whole row), LinkButton or a Button with render={<Link … />} (DESIGN.md).",
        },
        {
          selector:
            "JSXOpeningElement[name.name='a']:not(JSXAttribute[name.name='render'] JSXOpeningElement) > JSXAttribute[name.name='href']",
          message:
            "No clickable text: an <a href> needs to be a Button (render={<a … />}) or a LinkButton (DESIGN.md).",
        },
        {
          selector:
            "JSXAttribute[name.name=/^(className)$/] Literal[value=/(^|\\s)(hover:)?underline(\\s|$)/]",
          message:
            "No underlined text: links are LinkButtons or Buttons (DESIGN.md).",
        },
        {
          selector:
            "JSXOpeningElement[name.name=/^(span|div|td|p|li)$/] > JSXAttribute[name.name=/^onClick(Capture)?$/]",
          message:
            "No clickable text: put the action on a Button, not a span/div/td/p/li (DESIGN.md).",
        },
        // One dropdown family: no OS menus or pickers.
        {
          selector: "JSXOpeningElement[name.name=/^(select|datalist)$/]",
          message:
            "No native <select>/<datalist> (OS menu): use SelectField, SearchSelect or MultiSelect from components/kit (DESIGN.md › Dropdowns).",
        },
        {
          selector:
            "JSXAttribute[name.name='type'][value.value=/^(date|time|datetime-local|month|week|color)$/]",
          message:
            "No OS picker inputs: use DateField or DateTimeField from components/kit (DESIGN.md › Dropdowns).",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // Builds into their own dist dir (NEXT_DIST_DIR, e.g. .next-serve, .next-check).
    ".next-*/**",
    "test-results/**",
    "playwright-report/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
])

export default eslintConfig

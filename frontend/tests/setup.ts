import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { afterEach } from "vitest"

// Loading UI plays at least 500ms (lib/min-duration.ts), so a findBy* waiting
// for what replaces it needs more than the default 1s on a busy machine.
configure({ asyncUtilTimeout: 3000 })

afterEach(() => cleanup())

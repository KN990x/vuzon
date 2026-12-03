// The one Vite value the Worker reads (`import.meta.env.MODE`: 'development' only under `vite dev`).
// Same shape as Vite's own declaration, so both merge where a program sees the two.
interface ImportMetaEnv {
  readonly MODE: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

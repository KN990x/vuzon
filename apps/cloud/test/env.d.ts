declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[]
  }
}

// Raw file imports (`wrangler.jsonc?raw`), resolved by Vite.
declare module '*?raw' {
  const text: string
  export default text
}

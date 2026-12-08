// tsc has no type for `.astro` imports (astro/client does not declare one in
// Astro 7; editors get it from the Astro language server). The render tests
// import components directly, so they need this; nothing else imports .astro
// from TypeScript.
declare module '*.astro' {
  import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
  const Component: AstroComponentFactory;
  export default Component;
}

/**
 * `cloudflare:workers` is provided by the Workers runtime, not by a package, so its shape is declared
 * here. Only the ambient environment is used; the rest of the module is deliberately absent so that
 * reaching for more of it fails to compile.
 */
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}

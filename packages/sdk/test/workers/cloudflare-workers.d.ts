/** What a suite here reads of workerd's module. The published types declare every global again. */
declare module 'cloudflare:workers' {
  export const env: Readonly<Record<string, unknown>>;
}

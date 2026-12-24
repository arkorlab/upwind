interface CloudflareEnv {
  GUESTBOOK: { get(key: string): Promise<string | null> };
}

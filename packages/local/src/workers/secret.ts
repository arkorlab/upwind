const ENCODER = new TextEncoder();

/**
 * Whether what a caller of one of the stack's own sockets sent is the secret the socket asks for:
 * compared by workerd's constant-time WebCrypto extension, which says nothing of how much of it was
 * right. A socket told no secret takes none.
 */
export function isSecret(received: string, secret: string | undefined): boolean {
  if (secret === undefined || secret === '' || received.length !== secret.length) {
    return false;
  }
  const a = ENCODER.encode(received);
  const b = ENCODER.encode(secret);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

/**
 * What `url` asks for past the secret its path begins with (`/<secret>/…`); nothing where it begins
 * with none, or with another.
 */
export function pastSecret(url: URL, secret: string | undefined): URL | undefined {
  const end = url.pathname.indexOf('/', 1);
  if (end === -1 || !isSecret(url.pathname.slice(1, end), secret)) {
    return undefined;
  }
  const asked = new URL(url);
  asked.pathname = url.pathname.slice(end);
  return asked;
}

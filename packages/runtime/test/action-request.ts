/**
 * The options a Server Action's handler calls `fetch` with: marked `internal`, which Next.js gives no
 * type of, and which only its action handler sets to `1` (`server/app-render/action-handler.ts`).
 */
export function askedByAction(init: RequestInit, internal: unknown = 1): RequestInit {
  return { ...init, next: { internal } as RequestInit['next'] };
}

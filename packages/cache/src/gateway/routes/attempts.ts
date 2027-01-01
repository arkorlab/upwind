import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  artifactEncodingSchema,
  artifactRoleSchema,
  isRepairStorageRef,
  r2BlobKey,
} from '@stayingupwind/core/cache';
import { fromBase64, toBase64 } from '@stayingupwind/core/util';
import {
  ARTIFACT_ENCODING_HEADER,
  ARTIFACT_ROLE_HEADER,
  artifactContentTypeSchema,
  commitRequestSchema,
  failRequestSchema,
  FENCING_TOKEN_HEADER,
  heartbeatRequestSchema,
  MAX_ARTIFACT_BATCH_BYTES,
  MAX_FIRST_GET_BYTES,
  type StartWithBody,
  MAX_BATCHED_ARTIFACT_BYTES,
  MAX_BATCHED_ARTIFACTS,
  startWithBodySchema,
  uploadArtifactsRequestSchema,
} from '@stayingupwind/host/cache';
import { Hono } from 'hono';
import { z } from 'zod';

import type { RecordedArtifact, UploadedArtifact } from '../../scope/attempts.ts';
import type { CommitOutcome } from '../../scope/commit.ts';
import type { FirstGet } from '../../scope/regeneration.ts';
import { repairUploadMatches, repairUploadMetadata } from '../../scope/repair-upload.ts';
import { isRefusal, type Refusal } from '../../scope/state.ts';
import { answerScope, type GatewayContext, type GatewayEnv, meterWrite } from '../auth.ts';
import { ENTRY_BODY_BYTES, inBodyRoom, readBody, readRequest } from '../body.ts';
import { fail, ok } from '../respond.ts';

/**
 * A regeneration, as the application's Worker drives it: take the lease, keep it alive, upload
 * each output's bytes, then commit them as one generation — or say it failed.
 */

const MISMATCH = 'the bytes do not hash to the name they were uploaded under';
const sha256Param = z.string().regex(/^[0-9a-f]{64}$/u);
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';
const KIB = 1024;
const MIB = KIB * KIB;
const COMMIT_MIB = 1;
/**
 * How far a commit is read. Most of what one carries is headers the edge replays, the
 * generation's own and each output's, and Cloudflare sends no response whose headers come to more
 * than 128 KB in all (Workers limits, "Response header size":
 * https://developers.cloudflare.com/workers/platform/limits/): a commit replaying more could never
 * be delivered. Beside them it carries tags, at most 1,024 of 256 characters, and again with a
 * revision each where it says what its view held of them (`heldTagRevisions`); the outputs' keys
 * and artifacts, which the authority holds with the headers to the 256 KiB of a record's header
 * (`MAX_PACK_HEADER_BYTES`); and dependencies, which the runtime sends none of. A mebibyte is room
 * for all of it. More would buy nothing but memory: `JSON.parse` makes 22 MiB of heap of a mebibyte
 * of `[{},{},…]`, and 89 of four.
 */
export const COMMIT_BODY_BYTES = COMMIT_MIB * MIB;

interface UploadHeaders {
  readonly role: UploadedArtifact['role'];
  readonly encoding: UploadedArtifact['encoding'];
  readonly contentType: string;
  readonly fencingToken: number;
}

/** What the upload's headers say about the bytes, or why they cannot be taken. */
function uploadHeaders(c: GatewayContext): UploadHeaders | Response {
  const role = artifactRoleSchema.safeParse(c.req.header(ARTIFACT_ROLE_HEADER));
  if (!role.success) {
    return fail(c, 'invalid_request', `${ARTIFACT_ROLE_HEADER} must name the artifact's role`);
  }
  const encoding = artifactEncodingSchema.safeParse(
    c.req.header(ARTIFACT_ENCODING_HEADER) ?? 'identity',
  );
  if (!encoding.success) {
    return fail(c, 'invalid_request', `${ARTIFACT_ENCODING_HEADER} is not an encoding`);
  }
  const fencingToken = Number(c.req.header(FENCING_TOKEN_HEADER));
  if (!Number.isSafeInteger(fencingToken) || fencingToken <= 0) {
    return fail(c, 'invalid_request', `${FENCING_TOKEN_HEADER} must be the lease's token`);
  }
  // Held to the rule a batch's artifact and a commit's are: the commit that publishes this upload
  // names its type again, and is refused for one outside it.
  const contentType = artifactContentTypeSchema.safeParse(
    c.req.header('content-type') ?? DEFAULT_CONTENT_TYPE,
  );
  if (!contentType.success) {
    return fail(c, 'invalid_request', 'content-type must be a type an artifact can be served as');
  }
  return {
    role: role.data,
    encoding: encoding.data,
    contentType: contentType.data,
    fencingToken,
  };
}

/** What an upload too large to take is told. */
function tooLargeOf(maxBytes: number): string {
  return `an artifact may hold at most ${maxBytes} bytes`;
}

/**
 * `PUT /attempts/:attemptId/artifacts/:sha256`. The bytes are read no further than an artifact may
 * hold, hashed before anything is written, counted against the scope by the authority before they
 * are stored, and stored under their content so a second upload of the same bytes is a no-op. Read
 * whole and held until then, in room the isolate keeps for such bodies (`inBodyRoom`).
 */
async function uploadArtifact(c: GatewayContext): Promise<Response> {
  const headers = uploadHeaders(c);
  if (headers instanceof Response) {
    return headers;
  }
  const claimed = sha256Param.safeParse(c.req.param('sha256'));
  if (!claimed.success) {
    return fail(c, 'invalid_request', 'the path must name the SHA-256 of the bytes');
  }
  const maxBytes = c.get('vars').MAX_ARTIFACT_BYTES;
  return inBodyRoom(c, maxBytes, tooLargeOf(maxBytes), () =>
    storeArtifact(c, headers, claimed.data),
  );
}

/** Publish one create-once reservation, or report an occupied key for the caller to rotate. */
async function storeFreshArtifact(
  c: GatewayContext,
  artifact: DecodedArtifact,
  target: string,
  attemptId: string,
): Promise<boolean> {
  const { upload, bytes } = artifact;
  if (!isRepairStorageRef(target)) throw new Error('invalid fresh repair reservation');
  const namespace = target.split('/', 2)[1];
  if (namespace === undefined) throw new Error('missing repair namespace');
  const proof = {
    namespace,
    scopeOwner: c.get('scope').id.toString(),
    attemptId,
    sha256: upload.sha256,
    byteLength: bytes.byteLength,
  };
  // Avoid another write to our own completed reservation (R2 limits same-key writes). Only a
  // matching positive receipt can skip it; absence still requires the atomic create below.
  if (repairUploadMatches(await c.env.ARTIFACTS.head(target), proof)) return true;
  let object: R2Object | null;
  try {
    // R2 validates this already-computed SHA and evaluates If-None-Match atomically at commit.
    object = await c.env.ARTIFACTS.put(target, bytes as BufferSource, {
      sha256: upload.sha256,
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      customMetadata: repairUploadMetadata(proof),
      httpMetadata: { contentType: upload.contentType },
    });
  } catch (error) {
    // A competing identical upload may have completed after our HEAD. A rate-limit error is
    // rescued only by its positive receipt, never by an absent or unrelated object.
    if (
      error instanceof Error &&
      error.message.endsWith('(10058)') &&
      repairUploadMatches(await c.env.ARTIFACTS.head(target), proof)
    )
      return true;
    throw error;
  }
  if (object !== null) {
    if (!repairUploadMatches(object, proof)) throw new Error('unverified repair write receipt');
    return true;
  }
  return repairUploadMatches(await c.env.ARTIFACTS.head(target), proof);
}

/**
 * A version-two replacement is create-once. A nonce, an earlier negative HEAD, and caller metadata
 * are not proof that a key is safe to overwrite. Retry our own positive receipt idempotently;
 * leave an unrelated object alone and ask the authority to rotate the exact reservation.
 * https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes
 */
async function storeAdmittedArtifact(
  c: GatewayContext,
  artifact: DecodedArtifact,
  recorded: RecordedArtifact,
  fencingToken: number,
): Promise<Refusal | undefined> {
  const { upload, bytes } = artifact;
  const attemptId = c.req.param('attemptId') ?? '';
  let answer = recorded;
  for (;;) {
    const target = answer.storageRef ?? upload.storageRef;
    if (answer.fresh !== true) {
      if (answer.replace === true || (await c.env.ARTIFACTS.head(target)) === null) {
        await c.env.ARTIFACTS.put(target, bytes as BufferSource, {
          sha256: upload.sha256,
          httpMetadata: { contentType: upload.contentType },
        });
      }
      return;
    }
    if (await storeFreshArtifact(c, artifact, target, attemptId)) return;
    // A definitive failed precondition found someone else's object. Keep it and choose a nonce.
    const next = await c
      .get('scope')
      .recordArtifact(
        attemptId,
        { ...upload, fencingToken, avoidStorageRef: target },
        c.get('now'),
      );
    if (isRefusal(next)) return next;
    answer = next;
  }
}

/** The upload's bytes, read whole, checked against the digest `claimed` for them, and stored. */
async function storeArtifact(
  c: GatewayContext,
  headers: UploadHeaders,
  claimed: string,
): Promise<Response> {
  const maxBytes = c.get('vars').MAX_ARTIFACT_BYTES;
  const bytes = await readBody(c, maxBytes, tooLargeOf(maxBytes));
  if (bytes instanceof Response) {
    return bytes;
  }
  const sha256 = await sha256Hex(bytes);
  if (sha256 !== claimed) {
    return fail(c, 'artifact_mismatch', MISMATCH);
  }
  const storageRef = r2BlobKey(c.get('scopeId'), sha256);
  const recorded = await c.get('scope').recordArtifact(
    c.req.param('attemptId') ?? '',
    {
      sha256,
      byteLength: bytes.byteLength,
      contentType: headers.contentType,
      encoding: headers.encoding,
      role: headers.role,
      storageRef,
      fencingToken: headers.fencingToken,
    },
    c.get('now'),
  );
  if (isRefusal(recorded)) {
    return answerScope(c, recorded);
  }
  const refused = await storeAdmittedArtifact(
    c,
    {
      bytes,
      upload: {
        sha256,
        byteLength: bytes.byteLength,
        contentType: headers.contentType,
        encoding: headers.encoding,
        role: headers.role,
        storageRef,
      },
    },
    recorded,
    headers.fencingToken,
  );
  if (refused !== undefined) return answerScope(c, refused);
  return ok(c, { sha256, byteLength: bytes.byteLength });
}

const BASE64_GROUP_BYTES = 3;
const BASE64_GROUP_CHARACTERS = 4;
/**
 * How far a batch is read: its artifacts' base64, at a byte a character, and a kibibyte beside each
 * for what names it — its role, its hash, its type.
 */
export const BATCH_BODY_BYTES =
  Math.ceil(MAX_ARTIFACT_BATCH_BYTES / BASE64_GROUP_BYTES) * BASE64_GROUP_CHARACTERS +
  MAX_BATCHED_ARTIFACTS * KIB;

/** An artifact of a batch, decoded and hashed. */
interface DecodedArtifact {
  readonly upload: UploadedArtifact;
  readonly bytes: Uint8Array;
  readonly replace?: true;
  readonly fresh?: true;
}

function decodedBase64(value: string): Uint8Array | undefined {
  try {
    return fromBase64(value);
  } catch {
    return undefined;
  }
}

/** Select each admitted blob once, retaining its first metadata and any later repair request. */
function admittedBlobs(
  decoded: readonly DecodedArtifact[],
  recorded: readonly (RecordedArtifact | Refusal)[],
): Map<string, DecodedArtifact> {
  const blobs = new Map<string, DecodedArtifact>();
  for (const [index, artifact] of decoded.entries()) {
    const answer = recorded[index];
    if (answer === undefined || isRefusal(answer)) continue;
    const storageRef = answer.storageRef ?? artifact.upload.storageRef;
    const first = blobs.get(storageRef);
    if (first !== undefined && answer.replace !== true) continue;
    const selected = first ?? artifact;
    const located =
      selected.upload.storageRef === storageRef
        ? selected
        : { ...selected, upload: { ...selected.upload, storageRef } };
    blobs.set(
      storageRef,
      answer.replace === true
        ? { ...located, replace: true, ...(answer.fresh === true && { fresh: true }) }
        : located,
    );
  }
  return blobs;
}

/**
 * `POST /attempts/:attemptId/artifacts`. Several of the attempt's small artifacts in one request:
 * each read no further than a batch may hold, decoded and hashed before anything is written,
 * counted against the scope by the authority before any is stored, as one upload's bytes are
 * (`uploadArtifact`), and then stored together, each under its content. Where the authority refuses
 * one, the others it recorded are stored all the same and stay the attempt's, as an upload's does
 * when one beside it is refused, and the refusal is the answer.
 */
async function uploadArtifacts(c: GatewayContext): Promise<Response> {
  const request = await readRequest(c, uploadArtifactsRequestSchema, BATCH_BODY_BYTES);
  if (request instanceof Response) {
    return request;
  }
  const maxBytes = Math.min(c.get('vars').MAX_ARTIFACT_BYTES, MAX_BATCHED_ARTIFACT_BYTES);
  const decoded: DecodedArtifact[] = [];
  let total = 0;
  for (const artifact of request.artifacts) {
    const bytes = decodedBase64(artifact.bytes);
    if (bytes === undefined) {
      return fail(c, 'invalid_request', "an artifact's bytes must be base64");
    }
    total += bytes.byteLength;
    if (bytes.byteLength > maxBytes || total > MAX_ARTIFACT_BATCH_BYTES) {
      return fail(
        c,
        'invalid_request',
        `a batch may hold artifacts of ${maxBytes} bytes, ${MAX_ARTIFACT_BATCH_BYTES} in all`,
      );
    }
    const sha256 = await sha256Hex(bytes);
    if (sha256 !== artifact.sha256) {
      return fail(c, 'artifact_mismatch', MISMATCH);
    }
    const upload: UploadedArtifact = {
      sha256,
      byteLength: bytes.byteLength,
      contentType: artifact.contentType,
      encoding: 'identity',
      role: artifact.role,
      storageRef: r2BlobKey(c.get('scopeId'), sha256),
    };
    decoded.push({ upload, bytes });
  }
  // Asked of the authority together, which takes them one after another: the round trips overlap.
  const attemptId = c.req.param('attemptId') ?? '';
  const recorded = await Promise.all(
    decoded.map(({ upload }) => {
      return c
        .get('scope')
        .recordArtifact(attemptId, { ...upload, fencingToken: request.fencingToken }, c.get('now'));
    }),
  );
  // Each artifact the authority recorded is stored, refused beside another or not, as one upload's
  // bytes are once it is recorded; each blob once, as the first of the batch's artifacts that are
  // its bytes types it, as the first upload of them does.
  const blobs = admittedBlobs(decoded, recorded);
  const stored = await Promise.allSettled(
    [...blobs.values()].map((artifact) => {
      return storeAdmittedArtifact(
        c,
        artifact,
        {
          ok: true,
          ...(artifact.replace === true && { replace: true }),
          ...(artifact.fresh === true && { fresh: true }),
        },
        request.fencingToken,
      );
    }),
  );
  // Drain started writes before releasing the request; preserve the first failure in input order.
  for (const result of stored) {
    if (result.status === 'rejected') throw result.reason;
  }
  const storedRefusal = stored.find(
    (result) => result.status === 'fulfilled' && result.value !== undefined,
  );
  const refused =
    recorded.find(isRefusal) ??
    (storedRefusal?.status === 'fulfilled' ? storedRefusal.value : undefined);
  if (refused !== undefined) {
    return answerScope(c, refused);
  }
  return ok(c, {
    artifacts: decoded.map(({ upload }) => {
      return {
        sha256: upload.sha256,
        byteLength: upload.byteLength,
      };
    }),
  });
}

// Validate the small body exactly as a separate upload would be validated,
// before a lease or an upload reservation can be taken.
async function firstGetFor(
  c: GatewayContext,
  request: StartWithBody,
): Promise<FirstGet | Response | undefined> {
  const first = request.firstGet;
  if (first === undefined) return undefined;
  const { commit } = first;
  const { outputs, producer } = commit.generation;
  const output = outputs[0];
  const artifact = output?.artifacts[0];
  const bytes = decodedBase64(first.body);
  if (
    bytes === undefined ||
    request.reason !== 'miss' ||
    request.replaces !== null ||
    request.entry.kind !== 'app-route' ||
    producer?.kind !== 'attempt' ||
    producer.reason !== 'miss' ||
    outputs.length !== 1 ||
    output?.artifacts.length !== 1 ||
    artifact?.role !== 'route-body' ||
    artifact.encoding !== 'identity' ||
    bytes.byteLength > MAX_FIRST_GET_BYTES ||
    bytes.byteLength > c.get('vars').MAX_ARTIFACT_BYTES ||
    artifact.byteLength !== bytes.byteLength
  )
    return fail(c, 'invalid_request', 'expected a single small GET body for a first attempt');
  const sha256 = await sha256Hex(bytes);
  if (artifact.sha256 !== sha256) return fail(c, 'artifact_mismatch', MISMATCH);
  return {
    bytes,
    commit,
    upload: { ...artifact, storageRef: r2BlobKey(c.get('scopeId'), sha256) },
  };
}

/** Meter the actual commit once, whether it accompanied a lease or was asked for separately. */
function commitResponse(c: GatewayContext, outcome: CommitOutcome) {
  const { metered, recordBytes, ...response } = outcome;
  if (metered !== undefined) meterWrite(c, metered);
  return recordBytes === undefined ? response : { ...response, record: toBase64(recordBytes) };
}

export const attemptRoutes = new Hono<GatewayEnv>()
  // Not `zValidator`: it parses whatever arrives before anything has measured it.
  .post('/attempts', async (c) => {
    const posted = await readRequest(c, startWithBodySchema, ENTRY_BODY_BYTES);
    if (posted instanceof Response) return posted;
    const first = await firstGetFor(c, posted);
    if (first instanceof Response) return first;
    // Only the decoded bytes cross the Durable Object boundary.
    delete posted.firstGet;
    const request = posted;
    const outcome = await c.get('scope').startAttempt(request, c.get('now'), first);
    if (isRefusal(outcome)) {
      return answerScope(c, outcome);
    }
    // The record of a later generation than the one the request judged, where the scope handed it
    // back: the Worker answers from it where KV is behind it.
    const { recordBytes, committed, ...response } = outcome;
    if (committed !== undefined)
      return answerScope(c, { ...response, completed: commitResponse(c, committed) });
    return answerScope(
      c,
      recordBytes === undefined ? response : { ...response, record: toBase64(recordBytes) },
    );
  })
  .post('/attempts/:attemptId/heartbeat', async (c) => {
    const request = await readRequest(c, heartbeatRequestSchema, ENTRY_BODY_BYTES);
    if (request instanceof Response) {
      return request;
    }
    return answerScope(
      c,
      await c.get('scope').heartbeat(c.req.param('attemptId'), request.fencingToken, c.get('now')),
    );
  })
  .put('/attempts/:attemptId/artifacts/:sha256', (c) => uploadArtifact(c))
  .post('/attempts/:attemptId/artifacts', (c) => uploadArtifacts(c))
  .post('/attempts/:attemptId/commit', async (c) => {
    const request = await readRequest(c, commitRequestSchema, COMMIT_BODY_BYTES);
    if (request instanceof Response) {
      return request;
    }
    const outcome = await c.get('scope').commit(c.req.param('attemptId'), request, c.get('now'));
    if (isRefusal(outcome)) {
      return answerScope(c, outcome);
    }
    return answerScope(c, commitResponse(c, outcome));
  })
  .post('/attempts/:attemptId/fail', async (c) => {
    const request = await readRequest(c, failRequestSchema, ENTRY_BODY_BYTES);
    if (request instanceof Response) {
      return request;
    }
    return answerScope(
      c,
      await c.get('scope').fail(c.req.param('attemptId'), request, c.get('now')),
    );
  });

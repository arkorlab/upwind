---
title: Object storage (R2)
sidebar: Blob storage
description: Store and serve files with `@stayingupwind/sdk/blob` — uploads from Server Actions and Route Handlers, streaming downloads with ranges and ETags, listing, multipart uploads, limits and deploy.
---

`@stayingupwind/sdk/blob` is the project's object storage: a Cloudflare R2 bucket. It keeps files and other large values — uploads, images, exports, backups — under a key, with HTTP metadata of their own, and streams them back. Locally, `upwind dev` and `upwind build` give every project one, kept in `.upwind/`. Deployed, it is the bucket your host attached. This page covers uploading from forms and Route Handlers, serving files with the right headers, the whole API, and what to know before you deploy.

```ts title="app/files/[...key]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const object = await bucket.get((await params).key.join('/'));
  if (object === null) return new Response('Not found', { status: 404 });
  return new Response(object.body as unknown as ReadableStream, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      // A download, never a page of this app: see Serve a file for showing files in the browser.
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
    },
  });
}
```

The SDK calls it `blob`, not `r2`, because what your app does is keep blobs; which product holds them is the deployment's business.

## Before you begin

- **An app that runs `upwind dev` and `upwind build`.** A plain `next dev` or `next build` publishes no bucket. See [Storage and services](/docs/storage/overview).
- **`@stayingupwind/sdk` installed**, at the same version as `upwind`:

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **No account, no setup.** The local bucket exists as soon as `upwind dev` starts, empty.

:::prompt{title="Add file uploads backed by R2" description="Paste into a coding agent in an app that runs `upwind dev`. It adds an upload form, a route that serves the files with ETags and ranges, and checks both."}
Add file uploads to this Next.js app, stored in Upwind's built-in object storage.

1. Confirm `package.json` runs `upwind dev` and `upwind build`, and that `@stayingupwind/sdk` is installed at the same version as `upwind`; install it with this project's package manager if it is missing.
2. Create `app/uploads/page.tsx`: a page that renders, under `<Suspense>`, a Server Component that awaits `connection()` from `next/server`, lists `bucket.list({ prefix: 'uploads/' })` (default export of `@stayingupwind/sdk/blob`, imported as `bucket`) and links each object to `/files/<key>`. Add a form with `<input type="file" name="file">` whose Server Action (`'use server'`) takes `formData.get('file')`, rejects anything that is not a non-empty `File`, stores it with `bucket.put('uploads/' + crypto.randomUUID() + '-' + safeName, await file.arrayBuffer(), { httpMetadata })` where `safeName` keeps only `[A-Za-z0-9._-]` of `file.name`, and calls `revalidatePath('/uploads')`. `httpMetadata` is `{ contentType: file.type }` only when `file.type` is one of `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`, `application/pdf` or `text/plain`, and `{ contentType: 'application/octet-stream', contentDisposition: 'attachment' }` otherwise: the type is whatever the browser sent, and an uploaded HTML or SVG file must never be served as a page of this app.
3. Create `app/files/[...key]/route.ts` with a `GET` that joins the awaited `params.key` with `/`, calls `bucket.get(key, { onlyIf: request.headers as never, range: request.headers as never })`, answers 404 for `null`; when the result has no `body`, 412 if the request sent `If-Match` or `If-Unmodified-Since` and 304 otherwise; and otherwise a `Response` of `object.body as unknown as ReadableStream` with headers from `object.writeHttpMetadata(headers as never)`, `etag: object.httpEtag` and `x-content-type-options: nosniff`, plus `content-disposition: attachment` unless the stored content type (before any `;`, lowercased) is one of the seven above, and, when the request has a `Range` header and `object.range` is set, status 206 with a `content-range` header (handle both `{ offset, length }` and `{ suffix }` ranges). Keep the casts: the bucket's types are Cloudflare's, not the DOM's, and the build's type check refuses the code without them.
4. Leave Next.js's Server Action body limit at its default (1 MB) unless I say otherwise, and say so in your report. Also say that anyone who can reach `/uploads` can upload and read every file: it needs this app's sign-in before it is deployed.
5. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, fetch `http://localhost:3000/uploads` and confirm 200, then fetch `http://localhost:3000/files/does-not-exist` and confirm 404. Stop the server.

Do not change any other page, layout or configuration file. Report the files you created and anything the dev server printed starting with `upwind:`.
:::

## Get the bucket

| Import                                                                          | What you get                                                                                                                                                  |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import bucket from '@stayingupwind/sdk/blob'`                                  | The one R2 bucket published in this run, whatever it is called. Throws at first use when there is none or more than one.                                      |
| `import { blob } from '@stayingupwind/sdk/blob'` or `from '@stayingupwind/sdk'` | `blob(name: string): R2Bucket \| undefined` — the bucket bound under that name, or `undefined` when nothing is, or when that name is another kind of storage. |

The default export resolves on first use, following [the same rule as `db`](/docs/storage/overview#the-rule-for-a-bare-db). The default local binding name is `UPWIND_R2`. Both give you Cloudflare's own `R2Bucket`, unwrapped; its reference is [Cloudflare's R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).

## Upload from a form

A Server Action receives the file as a `File`. Hand `put` its bytes, which the form has already brought into memory (a `File` itself works at run time, but the bucket's types are Cloudflare's, whose `Blob` is not the DOM's, so the type check refuses it):

```tsx title="app/avatar/page.tsx"
import bucket from '@stayingupwind/sdk/blob';
import { revalidatePath } from 'next/cache';

import { currentUser } from '@/lib/session';

// Not `image/*`: an SVG is an image that can carry script.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

async function upload(formData: FormData) {
  'use server';
  const user = await currentUser(); // a Server Action is a public endpoint: sign-in first
  const file = formData.get('avatar');
  if (!(file instanceof File) || file.size === 0) return;
  if (!IMAGE_TYPES.includes(file.type))
    throw new Error('Choose a PNG, JPEG, GIF, WebP or AVIF image');

  await bucket.put(`avatars/${user.id}/${crypto.randomUUID()}`, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { originalName: file.name },
  });
  revalidatePath('/avatar');
}

export default function Avatar() {
  return (
    <form action={upload}>
      <input type="file" name="avatar" accept={IMAGE_TYPES.join(',')} />
      <button type="submit">Upload</button>
    </form>
  );
}
```

- **Store the content type yourself**, in `httpMetadata.contentType`. That is what `writeHttpMetadata` serves it from; an object stored without one is served without one. `file.type` is whatever the browser sent, so keep it only when it is a type you allow; see [Files people upload](#files-people-upload).
- **Never use the file's name as the key by itself.** It is whatever the browser sent. Make your own key and keep the name in `customMetadata` if you want it.
- **Check who is uploading.** The bucket takes whatever your app hands it, and a Server Action can be called by anyone who can reach the site. `currentUser()` is the helper in [Authentication](/docs/storage/auth#check-who-is-asking-where-you-write); putting the user's id in the key keeps each user's files apart.
- **Next.js limits a Server Action's body to 1 MB** by default, form encoding included. Raise it with `experimental.serverActions.bodySizeLimit` in `next.config` (for example `'10mb'`), or upload large files through a Route Handler.

```ts title="next.config.ts"
import type { NextConfig } from 'next';

const config: NextConfig = {
  // keep the adapterPath your project already has
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
};

export default config;
```

## Upload from a Route Handler

A Route Handler has no body limit of Next.js's own, so set one yourself: count the bytes as they arrive, and stop reading past the limit. Then store what you read:

```ts title="app/api/uploads/[name]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

import { auth } from '@/auth';

// Types a browser shows without running anything. Not HTML, and not SVG.
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'application/pdf',
  'text/plain',
]);

const MAX_BYTES = 10 * 1024 * 1024; // 10 MiB

/** The body, or `null` once it passes `limit` bytes. Nothing larger is held in memory. */
async function readAtMost(request: Request, limit: number): Promise<Uint8Array | null> {
  // A declared length is only a claim, but one over the limit can be refused before reading.
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function PUT(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const { name } = await params;
  if (!/^[\w.-]{1,200}$/.test(name)) return new Response('Bad name', { status: 400 });

  const body = await readAtMost(request, MAX_BYTES);
  if (body === null) return new Response('Too large', { status: 413 });

  // The client chose the type: keep it only when it is one of those, and make anything else a download.
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  // Under the user's own prefix: one user cannot overwrite another's file.
  const object = await bucket.put(`uploads/${session.user.id}/${name}`, body, {
    httpMetadata: INLINE_TYPES.has(type)
      ? { contentType: type }
      : { contentType: 'application/octet-stream', contentDisposition: 'attachment' },
  });
  return Response.json({ key: object.key, size: object.size, etag: object.etag }, { status: 201 });
}
```

```console
$ curl -X PUT --data-binary @report.pdf -H 'content-type: application/pdf' \
    -H "cookie: $SESSION_COOKIE" http://localhost:3000/api/uploads/report.pdf
{"key":"uploads/<user id>/report.pdf","size":48213,"etag":"…"}
```

`$SESSION_COOKIE` is the `cookie` header of a browser signed in to the app, copied from its developer tools; without it the route answers 401.

The route holds the body in memory before `put`, which a Function has a limited amount of: that is why it reads at most `MAX_BYTES`, and answers 413 past it, whatever the client declared. Never call `await request.arrayBuffer()` on a body you have not bounded. For files larger than you want to hold at once, use a [multipart upload](#upload-in-parts), with a limit on each part.

:::note[Why not pass `request.body` straight to `put`?]
R2 accepts a `ReadableStream` only when its length is known in advance. Under `upwind dev`, a request's body reaches the local bucket as a stream of unknown length, so `put` refuses it. A `string`, an `ArrayBuffer`, a typed array or a `Blob` (a `File` is one) always works.
:::

:::caution[Under `upwind dev`, a `proxy.ts` that matches the route cuts a large body short]
While `proxy.ts` runs, Next.js's own server keeps at most 10 MB of the request's body, and the route then reads what was kept. A larger upload arrives without its end, with a `Content-Length` changed to match, so the route above stores it as if it were whole. The only sign is a warning in the log, `Request body exceeded 10MB for /api/uploads/…`.

Set `experimental.proxyClientMaxBodySize` in `next.config` higher than your own limit (`'11mb'` for the 10 MiB here), or leave the route out of the proxy's `matcher`. A deployed Function, `upwind preview` and the Node.js target hand the route the whole body.
:::

Who may upload is yours to decide. Check the session, the size and the type before you `put`, as the route above does. Count the bytes you read rather than trusting `Content-Length`, which the client sets.

## Serve a file

`get` returns the object with its `body`, a stream you hand to a `Response` as it is: the file is never held in memory. Pass the request's headers as `onlyIf` and `range` and R2 answers conditional and partial requests for you:

```ts title="app/files/[...key]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

// The same list as the upload route: types a browser shows without running anything.
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'application/pdf',
  'text/plain',
]);

export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const key = (await params).key.join('/');
  // `as never`: the bucket's types are Cloudflare's, and its `Headers` is not the DOM's.
  const conditions = request.headers as never;
  const object = await bucket.get(key, { onlyIf: conditions, range: conditions });
  if (object === null) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers as never); // content-type, cache-control, … as stored
  headers.set('etag', object.httpEtag);
  // Whatever was stored, a file is never run as a page of this app: no sniffing, and any other
  // type is a download.
  headers.set('x-content-type-options', 'nosniff');
  const type = object.httpMetadata?.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!INLINE_TYPES.has(type)) headers.set('content-disposition', 'attachment');

  // A condition kept the body back. If-Match or If-Unmodified-Since failed: 412.
  // If-None-Match matched or If-Modified-Since found nothing newer: the client's copy is current, 304.
  if (!('body' in object)) {
    const precondition =
      request.headers.has('if-match') || request.headers.has('if-unmodified-since');
    return new Response(null, { status: precondition ? 412 : 304, headers });
  }

  // A Range header was sent and R2 answered part of the object.
  if (request.headers.has('range') && object.range) {
    const { range } = object;
    const start = 'suffix' in range ? object.size - range.suffix : (range.offset ?? 0);
    const length = 'suffix' in range ? range.suffix : (range.length ?? object.size - start);
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    return new Response(object.body as unknown as ReadableStream, { status: 206, headers });
  }
  return new Response(object.body as unknown as ReadableStream, { headers });
}
```

- **The casts are for TypeScript only.** The SDK hands out Cloudflare's own types (`@cloudflare/workers-types`), whose `Headers` and `ReadableStream` are not the DOM's that `Request` and `Response` use in a Next.js app, so `next build` refuses the code without them. At run time they are the same objects.

- **`writeHttpMetadata(headers)`** writes the stored `contentType`, `contentLanguage`, `contentDisposition`, `contentEncoding`, `cacheControl` and `cacheExpiry` as their HTTP headers.
- **`httpEtag`** is the ETag quoted for HTTP; `etag` is the same value unquoted.
- **The client sets the pace.** The file is read from R2 as fast as the client takes it. Up to 0.9.0, a route on the Node.js runtime reads it as fast as R2 sends it, and what a slow client has not taken yet waits in the Function's memory.
- **The bucket is private.** Nothing in it is reachable except through a route of your app, so the route decides who may read what.

### Files people upload

A file served from your app's origin is a page of your app to the browser. An HTML or SVG file that someone uploaded, served inline, runs its script as your app, with your users' cookies. The examples above guard against that in two places:

- **On upload**, the type the client sent is kept only when it is one a browser shows without running anything: PNG, JPEG, GIF, WebP, AVIF, PDF or plain text. Anything else is stored as `application/octet-stream` with `contentDisposition: 'attachment'`. `image/*` is not enough, because `image/svg+xml` is an image that can carry script.
- **On serving**, every file gets `x-content-type-options: nosniff`, so the browser keeps to the stored type, and `content-disposition: attachment` unless its type is on that list. This also covers objects stored before the check, or by other code.

To show other kinds of files in the browser, serve them from a separate origin that has no cookies of your app's. And decide who may upload at all: check the session before you `put`.

- **Read the body once.** `object.body` is a stream; read it as `await object.text()`, `.json()`, `.arrayBuffer()`, `.bytes()` or `.blob()` instead when you need the content in your code. `bodyUsed` says whether it has been read.

`head(key)` returns the same object without a body, or `null`: the cheap way to check that a key exists, or read its size and metadata.

## The API

| Method                                 | Returns                                                                   | What it does                                                       |
| -------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `head(key)`                            | `Promise<R2Object \| null>`                                               | Metadata only.                                                     |
| `get(key, options?)`                   | `Promise<R2ObjectBody \| null>`; `R2Object` (no body) when `onlyIf` fails | The object and its body.                                           |
| `put(key, value, options?)`            | `Promise<R2Object>`; `null` when `onlyIf` fails                           | Store, replacing what the key held.                                |
| `delete(keys)`                         | `Promise<void>`                                                           | Delete one key or an array of keys. A missing key is not an error. |
| `list(options?)`                       | `Promise<R2Objects>`                                                      | Keys in order, a page at a time.                                   |
| `createMultipartUpload(key, options?)` | `Promise<R2MultipartUpload>`                                              | Start an upload in parts.                                          |
| `resumeMultipartUpload(key, uploadId)` | `R2MultipartUpload`                                                       | Continue one, in another request.                                  |

`put` takes a `string`, `ArrayBuffer`, `ArrayBufferView`, `Blob`, `ReadableStream` of known length, or `null`, and these options:

| `put` option                                | Type                                                                                                                  | What it does                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `httpMetadata`                              | `{ contentType?, contentLanguage?, contentDisposition?, contentEncoding?, cacheControl?, cacheExpiry? }` or `Headers` | Stored and given back by `writeHttpMetadata`.                             |
| `customMetadata`                            | `Record<string, string>`                                                                                              | Your own key-value pairs, returned with the object.                       |
| `onlyIf`                                    | `{ etagMatches?, etagDoesNotMatch?, uploadedBefore?, uploadedAfter? }` or `Headers`                                   | Store only if the current object matches; otherwise `put` returns `null`. |
| `md5`, `sha1`, `sha256`, `sha384`, `sha512` | `ArrayBuffer` or hex `string`                                                                                         | R2 checks the content against it and refuses a mismatch. Only one.        |
| `storageClass`                              | `string`                                                                                                              | Cloudflare's storage class for the object.                                |
| `ssecKey`                                   | `ArrayBuffer` or `string`                                                                                             | Encrypt with your own key; the same key is then needed to read it.        |

`get` takes `onlyIf` (as above), `range` (`{ offset, length? }`, `{ offset?, length }`, `{ suffix }` or `Headers` with a `Range` header) and `ssecKey`.

An `R2Object` has `key`, `version`, `size`, `etag`, `httpEtag`, `checksums`, `uploaded` (a `Date`), `httpMetadata`, `customMetadata`, `range` (on a ranged `get`), `storageClass`, and `writeHttpMetadata(headers)`.

## List objects

| `list` option | Type                                     | What it does                                                                              |
| ------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `prefix`      | `string`                                 | Only keys starting with this.                                                             |
| `delimiter`   | `string`                                 | Group keys at this character, as folders: keys below it come back in `delimitedPrefixes`. |
| `limit`       | `number`                                 | Objects per page, at most 1000 (the default).                                             |
| `cursor`      | `string`                                 | The `cursor` of the previous page.                                                        |
| `startAfter`  | `string`                                 | Only keys after this one.                                                                 |
| `include`     | `('httpMetadata' \| 'customMetadata')[]` | Return these with each object; they are left out otherwise.                               |

It returns `{ objects, delimitedPrefixes, truncated, cursor }`; `cursor` is there while `truncated` is `true`.

```ts title="lib/folders.ts"
import bucket from '@stayingupwind/sdk/blob';

/** The files and sub-folders directly under `folder/`. */
export async function browse(folder: string) {
  const files: { key: string; size: number }[] = [];
  const folders: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: `${folder}/`, delimiter: '/', cursor });
    files.push(...page.objects.map(({ key, size }) => ({ key, size })));
    folders.push(...page.delimitedPrefixes);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return { files, folders };
}
```

## Upload in parts

A multipart upload sends a large object in parts, each its own request if you like, and joins them at the end. Every part but the last must be at least 5 MiB, all but the last must be the same size, and the last no larger than them.

```ts title="lib/multipart.ts"
import bucket from '@stayingupwind/sdk/blob';

const PART = 10 * 1024 * 1024;

export async function putLarge(key: string, data: Uint8Array, contentType: string) {
  const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
  try {
    const parts = [];
    for (let offset = 0, number = 1; offset < data.byteLength; offset += PART, number += 1) {
      parts.push(await upload.uploadPart(number, data.subarray(offset, offset + PART)));
    }
    return await upload.complete(parts);
  } catch (error) {
    await upload.abort();
    throw error;
  }
}
```

To spread the parts over several requests — a browser sending one part per request — create the upload in the first, return its `uploadId`, call `bucket.resumeMultipartUpload(key, uploadId).uploadPart(n, body)` in each part's request and return the `{ partNumber, etag }` it gives, then `complete(parts)` with all of them in the last. Part numbers start at 1.

## Locally

- **One bucket by default, `UPWIND_R2`**, kept in `.upwind/` and shared by `upwind dev` and `upwind build`. Objects survive restarts. Delete `.upwind/` to start from empty.
- **Or the buckets you name.** Each R2 bucket of `deploy.storage` and `deploy.bindings` is bound locally under its own name, in place of `UPWIND_R2`. One of the local buckets retains the objects from `UPWIND_R2`. See [Two databases in one project](/docs/storage/overview#two-databases-in-one-project).
- **The same API.** Conditional and ranged reads, metadata, `list` with delimiters, and multipart uploads all work as they do deployed, and the local runtime refuses what R2 refuses (see [Limits](#limits)).
- **One process at a time.** While `upwind dev` runs, an `upwind build` of the same project gets no storage. Stop the dev server before building.
- **A plain `next dev`, `next build` or test runner has no bucket.** The default export throws there: `` `blob` found no storage published in this run, so there is no R2 bucket to reach: … ``.
- **No S3 API, no signed URLs.** The binding cannot presign a URL. Upload and download through your own routes.

## Deploy

To use an existing R2 bucket, [list it in `deploy.bindings`](/docs/deploy/cloudflare#stores-you-already-have). To have `upwind deploy` create a new one, list it in `deploy.storage` as shown below.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_R2: 'r2' },
  },
};
```

- **It is made empty**, once, as a private R2 bucket on your account: for the project `shop`, `UPWIND_R2` is the bucket `shop-r2-upwind-r2`. Every later deploy finds it again and binds it to every Function of the new deployment. Nothing of `.upwind/` is uploaded.
- **The token needs Workers R2 Storage: Edit**, which every deploy needs anyway. See [Deploy to Cloudflare](/docs/deploy/cloudflare).
- **It is not the deployment's own bucket.** `upwind deploy` keeps each deployment's files in a bucket of its own (`shop-artifacts`); yours holds only what your code puts in it.
- **It outlives the project's deployments.** `upwind destroy --yes` leaves it, and deletes it and every object in it only with `--include-storage`.
- **`upwind preview` binds a fresh, empty bucket** under the same name, gone when the preview stops.

A host other than `upwind deploy` attaches its own bucket; the SDK reads it the same way. The native Node.js target has no R2 bucket, and a build for it refuses `deploy.storage`.

## Limits

These are R2's limits; the local bucket enforces the same. [Cloudflare's R2 limits](https://developers.cloudflare.com/r2/platform/limits/) are the authority.

| Limit                                      | Value                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| Key size                                   | 1024 bytes                                                                |
| One `put`                                  | 5 GiB less 5 MiB; larger objects need a multipart upload                  |
| Multipart part                             | At least 5 MiB and all the same size, except the last, which is no larger |
| `customMetadata`, keys and values together | 8 KiB                                                                     |
| Objects per `list` page                    | 1000                                                                      |

Two more limits apply before R2's: Next.js's Server Action body limit (1 MB by default) and Cloudflare's request body limit for a Function, which depends on your plan ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)). And a body you read with `arrayBuffer()` counts against the Function's memory.

## Troubleshooting

| You see                                                                                                                                                              | Why                                                                                                          | Fix                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `` `blob` found no storage published in this run, … ``                                                                                                               | The code runs under a plain `next dev`, `next build`, a test runner, or a deploy's build while prerendering. | Use `upwind dev` and `upwind build`; read at request time in a deployment.                                                                                         |
| `` `blob` found 2 R2 buckets published — … — and will not choose between them ``                                                                                     | Two buckets are published.                                                                                   | Use `blob('NAME')`.                                                                                                                                                |
| `TypeError: Provided readable stream must have a known length (request/response body or readable half of FixedLengthStream)` from `put`                              | The stream's length is not known.                                                                            | Read the body with a size limit, as in [Upload from a Route Handler](#upload-from-a-route-handler), or pass `await file.arrayBuffer()`, or use a multipart upload. |
| A Server Action upload fails for larger files                                                                                                                        | Next.js's 1 MB Server Action body limit.                                                                     | Raise `experimental.serverActions.bodySizeLimit`, or upload through a Route Handler.                                                                               |
| Under `upwind dev`, an upload over 10 MB is stored without its end                                                                                                   | A `proxy.ts` matches the route, and Next.js keeps only 10 MB of the body while it runs.                      | Raise `experimental.proxyClientMaxBodySize`, as in [Upload from a Route Handler](#upload-from-a-route-handler).                                                    |
| Files download instead of displaying, or display as text                                                                                                             | No `contentType` was stored, or it is not a type the route shows inline.                                     | Store an allowed `httpMetadata.contentType`; see [Files people upload](#files-people-upload).                                                                      |
| `list` objects have empty `httpMetadata` and `customMetadata`                                                                                                        | They are left out unless asked for.                                                                          | Pass `include: ['httpMetadata', 'customMetadata']`.                                                                                                                |
| `Argument of type 'Headers' is not assignable …` or `Argument of type 'ReadableStream<any>' is not assignable to parameter of type 'BodyInit …'` from the type check | The bucket's types are Cloudflare's, not the DOM's.                                                          | Cast where they meet, as in [Serve a file](#serve-a-file).                                                                                                         |

## Related

::::cards
:::card{title="Storage and services" href="/docs/storage/overview"}
How the SDK finds storage, `.upwind/`, storage during a build, and `deploy.storage`.
:::

:::card{title="Key-value (KV)" href="/docs/storage/kv"}
Small values read everywhere, cached close to visitors.
:::

:::card{title="Database (D1)" href="/docs/storage/database"}
Keep what you know about each file — owner, name, size — in SQL.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`blob`, `published` and every other export, with signatures.
:::
::::

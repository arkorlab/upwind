# Pictures whose EXIF refers to itself

Next.js's suite `image-optimizer-sanitize-exif` asks the image optimizer for pictures whose EXIF directories point
back at one another. All three tools fail most of it on the local preview. `measure.mjs` asks only Miniflare, whose
`images` binding is the local stand-in for Cloudflare Images, with no adapter in between.

```sh
# From a built checkout of this repository, with Next.js 16.5.3 beside it
node measure.mjs <next.js>/test/e2e/app-dir/image-optimizer-sanitize-exif/public
```

With Miniflare 5.20261208.1, on 2026-12-27:

| Picture                           | As it is              | EXIF cleaned as Next.js does |
| --------------------------------- | --------------------- | ---------------------------- |
| `exif-cycle-jpeg.jpg`             | no answer in 10 s     | 200 in 0.1 s                 |
| `exif-cycle-jpeg-big-endian.jpg`  | no answer in 10 s     | 200 in 0.1 s                 |
| `exif-cycle-png.png`              | no answer in 10 s     | 200 in 0.1 s                 |
| `exif-cycle-webp.webp`            | no answer in 10 s     | 200 in 0.1 s                 |
| `exif-cycle-avif-mini.avif`       | no answer in 10 s     | 500 in 0.1 s                 |
| An ordinary one                   | 200 in 0.1 s          | 200 in 0.1 s                 |
| An ordinary one, after 1 of these | 200                   |                              |
| An ordinary one, after 2 or more  | **no answer in 10 s** |                              |

So the suite's ordinary pictures time out as well, behind the others, and how many do depends on the order in
which they are asked for. That is why one case, `537963bbdd3f`, passes in one run and not in the next.

Next.js serves the last of the five as it is, without optimizing it, since its EXIF cannot be cleaned.

What an adapter could do: clean the EXIF before it hands the picture to Images. Upwind does so on Node.js
(`packages/runtime/src/native/image-exif.ts`) and not on Workers, and OpenNext and vinext do not.

**Not tried:** Cloudflare Images itself, which takes an account. It may well answer.

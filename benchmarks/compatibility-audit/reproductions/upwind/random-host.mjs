// Stands in for next-data-api-endpoint.vercel.app/api/random (see `random-host` in patch-tests.mjs).
import http from 'node:http';

http
  .createServer((_, response) => {
    response.setHeader('content-type', 'text/plain');
    response.end(String(Math.random()));
  })
  .listen(39_117, '127.0.0.1');

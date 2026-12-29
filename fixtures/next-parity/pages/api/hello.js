export default function handler(request, response) {
  response.json({ api: 'hello', cookie: request.headers.cookie ?? null });
}

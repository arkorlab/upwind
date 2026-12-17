export default async function handler(request, response) {
  const { greet } = await import('../../lib/greet.js');
  response.end(greet(request.headers['x-visitor']));
}

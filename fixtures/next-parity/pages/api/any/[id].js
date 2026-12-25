export default function handler(request, response) {
  response.json({ any: request.query });
}

// text.mjs <origin> <path>...: each path's status, where it redirects to, and what it says.
const [origin, ...paths] = process.argv.slice(2);
for (const path of paths) {
  const response = await fetch(origin + path, { redirect: 'manual' });
  const body = (await response.text())
    .replaceAll(/<(script|style)\b[^>]*>.*?<\/\1>/gsu, '')
    .replaceAll(/<[^>]*>/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  const to = response.headers.get('location') ?? '';
  console.log(`${path}: ${response.status} ${to}${body.slice(0, 80)}`);
}

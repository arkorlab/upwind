import { Client } from 'ssh2';

/**
 * Run a command on the SSH server the request names, and say whether ssh2 has its addon. The command
 * is this route's own: one that the request named would be run whatever it was.
 */
export async function POST(request) {
  const server = await request.json();
  const client = new Client();
  const messages = [];
  try {
    await new Promise((resolve, reject) => {
      client.on('ready', resolve).on('error', reject);
      client.connect({ ...server, debug: (message) => messages.push(message) });
    });
    const output = await new Promise((resolve, reject) => {
      client.exec('uptime', (error, channel) => {
        if (error) {
          reject(error);
          return;
        }
        const chunks = [];
        channel.on('data', (chunk) => chunks.push(chunk));
        channel.on('close', () => resolve(Buffer.concat(chunks).toString()));
      });
    });
    return Response.json({
      output,
      addon: messages.includes('Custom crypto binding available'),
    });
  } finally {
    client.end();
  }
}

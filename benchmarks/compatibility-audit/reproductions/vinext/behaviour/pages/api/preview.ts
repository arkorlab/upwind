import type { NextApiRequest, NextApiResponse } from 'next';

/** `?set` turns preview mode on; without it, what a request carrying those cookies is told. */
export default function handler(request: NextApiRequest, response: NextApiResponse) {
  if (request.query['set'] !== undefined) {
    response.setPreviewData({ lets: 'goooo' });
  }
  response.json({ preview: request.preview ?? false, previewData: request.previewData ?? false });
}

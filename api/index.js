// Vercel runs this file for every /api request. See vercel.json.
import { createHostedHandler } from '../server/hosted.js';
import { originalUrl } from '../server/original-url.js';

const handler = createHostedHandler();

export default function api(req, res) {
  req.url = originalUrl(req.url);
  return handler(req, res);
}

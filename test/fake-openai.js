// A stand-in for the OpenAI Responses API. Chat searches once, then answers citing
// passage 1. A picture is "read" as the next of the texts in pictureTexts.
import http from 'node:http';

const base = { id: 'resp_1', object: 'response', created_at: 0, model: 'test-model', error: null, incomplete_details: null };
const completed = (output) => ({ type: 'response.completed', response: { ...base, status: 'completed', output } });

const search = (query) => [completed([
  { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'secret' },
  { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'search_documents', arguments: JSON.stringify({ query }), status: 'completed' },
])];

function reply() {
  const pieces = ['Radiance improved ', 'at week 4 [', '1]. A made-up source [99].'];
  const content = [{ type: 'output_text', text: pieces.join(''), annotations: [] }];
  return [
    ...pieces.map((delta) => ({ type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, content_index: 0, delta })),
    completed([{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content }]),
  ];
}

const isPicture = (request) => Array.isArray(request.input[0]?.content) && request.input[0].content.some((part) => part.type === 'input_image');

export function startFakeOpenAI(port = 0) {
  const requests = [];
  const pictureTexts = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const request = JSON.parse(body);
    requests.push(request);
    if (isPicture(request)) {
      const text = pictureTexts.shift() ?? '';
      if (text === 'FAIL') return res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"refused"}}');
      const content = [{ type: 'output_text', text, annotations: [] }];
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ...base, status: 'completed', output: [{ type: 'message', id: 'msg_2', role: 'assistant', status: 'completed', content }] }));
    }
    const events = request.input.at(-1).type === 'function_call_output' ? reply() : search('radiance week');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.end(events.map((event, i) => `event: ${event.type}\ndata: ${JSON.stringify({ sequence_number: i, ...event })}\n\n`).join(''));
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, requests, pictureTexts, close: () => server.close() }));
  });
}

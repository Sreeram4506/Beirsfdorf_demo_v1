// A stand-in for the self-hosted model servers. Its "meaning" is a few word groups.
import http from 'node:http';

const GROUPS = [/radian|glow|bright/i, /sensitiv|irritat|toleran/i, /moistur|hydrat/i, /budget|salary/i];
const vectorOf = (text) => [...GROUPS.map((group) => (group.test(text) ? 1 : 0)), 0.01];

export function startFakeModels() {
  const requests = [];
  const state = { rerankFails: false, pictureText: 'Table 9 Study 9003 redness 1.25' };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    requests.push({ path: req.url, body });
    const json = (value) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (req.url === '/v1/embeddings') return json({ data: body.input.map((text, index) => ({ index, embedding: vectorOf(text) })) });
    if (req.url === '/v1/rerank') {
      if (state.rerankFails) return res.writeHead(500).end();
      return json({ results: body.documents.map((text, index) => ({ index, relevance_score: text.includes('Conclusion') ? 1 : 0.1 })) });
    }
    if (!body.stream) return json({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: state.pictureText } }] });
    const hasSearched = body.messages.at(-1).role === 'tool';
    const call = (part) => ({ tool_calls: [{ index: 0, ...part }] });
    const deltas = hasSearched
      ? [{ content: 'Radiance improved ' }, { content: '[1].' }]
      : [call({ id: 'call_1', type: 'function', function: { name: 'search_documents', arguments: '{"que' } }), call({ function: { arguments: 'ry":"glow"}' } })];
    const events = [...deltas.map((delta) => ({ delta, finish_reason: null })), { delta: {}, finish_reason: hasSearched ? 'stop' : 'tool_calls' }];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.end(`${events.map((choice) => `data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`).join('')}data: [DONE]\n\n`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, requests, state, close: () => server.close() }));
  });
}

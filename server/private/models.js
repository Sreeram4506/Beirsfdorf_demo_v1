// Turns text into vectors and puts passages in order, using models on the company's own servers.
const TIMEOUT_MS = 120000;
const EMBED_BATCH = 32;

async function post({ baseURL, apiKey }, path, body) {
  const res = await fetch(`${baseURL}${path}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body),
  });
  if (res.ok) return res.json();
  await res.body?.cancel();
  throw Object.assign(new Error(`A model server answered ${res.status}.`), { status: res.status });
}

// Vectors of length 1, so their dot product says how alike they are.
function toUnit(values) {
  const length = Math.hypot(...values) || 1;
  return Float32Array.from(values, (value) => value / length);
}

export function createModels({ embed: embedder, rerank: reranker }) {
  async function embed(texts) {
    const vectors = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const input = texts.slice(i, i + EMBED_BATCH);
      const { data } = await post(embedder, '/embeddings', { model: embedder.model, input, encoding_format: 'float' });
      if (data?.length !== input.length) throw new Error('The embedding model skipped some text.');
      vectors.push(...[...data].sort((a, b) => a.index - b.index).map(({ embedding }) => toUnit(embedding)));
    }
    return vectors;
  }

  // Returns the positions of the texts, best first.
  async function rerank(query, documents) {
    const { results } = await post(reranker, '/rerank', { model: reranker.model, query, documents });
    const scoreOf = (result) => result.relevance_score ?? result.score;
    return [...results].filter(({ index }) => documents[index] !== undefined).sort((a, b) => scoreOf(b) - scoreOf(a)).map(({ index }) => index);
  }

  return { embed, rerank, embedModel: embedder.model };
}

// Keeps every passage's vector in memory and compares them all, which is exact
// and quick enough for about a hundred thousand passages.
export function createVectorIndex() {
  const byDocument = new Map();
  return {
    set: (documentId, entries) => byDocument.set(documentId, entries),
    remove: (documentId) => byDocument.delete(documentId),
    search(query, limit) {
      const scored = [];
      for (const entries of byDocument.values()) {
        for (const { id, vector } of entries) {
          if (vector.length !== query.length) continue;
          let score = 0;
          for (let i = 0; i < query.length; i += 1) score += query[i] * vector[i];
          scored.push({ id, score });
        }
      }
      return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(({ id }) => id);
    },
  };
}

export const toBytes = (vector) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);

export function fromBytes(binary) {
  const bytes = Uint8Array.from(binary.buffer.subarray(0, binary.position ?? binary.buffer.length));
  return new Float32Array(bytes.buffer);
}

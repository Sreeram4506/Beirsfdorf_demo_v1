// Verdicts are fixed rules over the registry. Search is word matching, not AI.
(function (root) {
  const MATCH_THRESHOLD = 0.5;
  const GENERIC_WEIGHT = 0.25;
  const STOPWORDS = new Set(('a an the and or of on in for to is are it its me my we our us i you this that ' +
    'what which who how do does did can could have has be say show find check any there ' +
    'support supports supported supporting substantiate substantiates evidence claim claims study studies product').split(' '));
  const GENERIC = new Set(['skin', 'great', 'all', 'type', 'leave', 'give']);
  const SYNONYMS = {
    radiance: 'radiant', glow: 'radiant', glowing: 'radiant',
    hydration: 'moisture', hydrating: 'moisture', hydrate: 'moisture', moisturizing: 'moisture', moisturize: 'moisture',
    soften: 'soft', softer: 'soft', softness: 'soft', hr: 'hour', dermatologically: 'dermatologist',
  };

  const words = (text) => (text.toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((w) => !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  const canonical = (w) => SYNONYMS[w] || w;
  const weight = (w) => (GENERIC.has(w) ? GENERIC_WEIGHT : 1);
  const total = (list) => list.reduce((sum, w) => sum + weight(w), 0);
  const sameWords = (a, b) => [...new Set(a)].sort().join(' ') === [...new Set(b)].sort().join(' ');

  function findIssues(link, study, claim) {
    return [
      !link.approved && 'The link is only suggested. A scientist has not approved it.',
      !study.final && 'The study report is still a draft.',
      !study.qaChecked && 'The study data has not been QA checked.',
      !study.productIds.includes(claim.productId) && 'The study tested a different product.',
    ].filter(Boolean);
  }

  function decideVerdict(evidence) {
    const counted = evidence.filter((e) => e.issues.length === 0);
    if (counted.some((e) => e.link.coverage === 'full')) return 'supported';
    if (counted.length > 0) return 'partial';
    return evidence.length > 0 ? 'review' : 'none';
  }

  function checkClaim(registry, claim) {
    const evidence = registry.links.filter((l) => l.claimId === claim.id).map((link) => {
      const study = registry.studies.find((s) => s.id === link.studyId);
      return { link, study, issues: findIssues(link, study, claim) };
    });
    const product = registry.products.find((p) => p.id === claim.productId);
    return { claim, product, evidence, verdict: decideVerdict(evidence) };
  }

  // Products named in the query, by NART or by the most product-name words matched.
  function matchProducts(registry, queryWords) {
    const byNart = registry.products.filter((p) => queryWords.includes(p.nart));
    if (byNart.length > 0) return byNart;
    const scored = registry.products.map((product) => ({
      product, hits: words(product.name).filter((w) => queryWords.includes(w)).length,
    }));
    const best = Math.max(...scored.map((s) => s.hits));
    return best === 0 ? [] : scored.filter((s) => s.hits === best).map((s) => s.product);
  }

  function matchClaim(claim, queryWords) {
    const claimWords = words(claim.text);
    if (sameWords(claimWords, queryWords)) return { match: 'exact', score: 2 };
    const known = new Set(claimWords.map(canonical));
    const wanted = queryWords.map(canonical);
    const score = total(wanted.filter((w) => known.has(w))) / total(wanted);
    return score >= MATCH_THRESHOLD ? { match: 'similar', score } : null;
  }

  function findMatches(registry, query) {
    const listed = (claims) => claims.map((claim) => ({ claim, match: 'listed', score: 1 }));
    if (!query.trim()) return listed(registry.claims);
    const queryWords = words(query);
    if (queryWords.length === 0) return [];

    const products = matchProducts(registry, queryWords);
    const nameWords = new Set(registry.products.flatMap((p) => [...words(p.name), p.nart]));
    const rest = queryWords.filter((w) => !nameWords.has(w));
    const inScope = registry.claims.filter((c) => products.length === 0 || products.some((p) => p.id === c.productId));
    if (rest.length === 0) return listed(inScope);

    const studyIds = rest.filter((w) => /^\d{4}$/.test(w));
    if (studyIds.length > 0) {
      return listed(inScope.filter((c) => registry.links.some((l) => l.claimId === c.id && studyIds.includes(l.studyId))));
    }
    return inScope.map((claim) => ({ claim, ...matchClaim(claim, rest) }))
      .filter((m) => m.match)
      .sort((a, b) => b.score - a.score);
  }

  function lookup(registry, { query = '', includeDiscontinued = false } = {}) {
    const all = findMatches(registry, query)
      .map(({ claim, match }) => ({ ...checkClaim(registry, claim), match }));
    const results = all.filter((r) => includeDiscontinued || !r.product.discontinued);
    return { results, hiddenCount: all.length - results.length };
  }

  const api = { checkClaim, lookup };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CrepoClaimCheck = api;
})(globalThis);

(function () {
  const { lookup } = globalThis.CrepoClaimCheck;
  const registry = globalThis.CrepoRegistry;
  const EXAMPLES = ['What supports “Leaves Skin Radiant”?', 'Great for all skin types', '48-hour moisture', 'Study 1024', 'Reduces wrinkles'];
  const VERDICTS = {
    supported: { label: 'Supported', reason: 'An approved, final study covers the whole claim.' },
    partial: { label: 'Partially supported', reason: 'Approved evidence covers only part of the claim.' },
    review: { label: 'Needs review', reason: 'There is a linked study, but it cannot be counted as support yet.' },
    none: { label: 'No evidence found', reason: 'No study in the registry is linked to this claim.' },
  };
  const $ = (id) => document.getElementById(id);

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(Boolean));
    return node;
  }

  function renderEvidence({ link, study, issues }) {
    const notes = [...issues, link.gap].filter(Boolean);
    return el('section', 'evidence',
      el('h3', '', `Study ${study.id}: ${study.title}`),
      el('p', 'muted', study.design),
      el('blockquote', '', link.passage),
      el('p', 'muted', `${link.section}. ${study.final ? 'Final report' : 'Draft report'}, ${study.qaChecked ? 'QA checked' : 'not QA checked'}.`),
      notes.length > 0 && el('ul', 'notes', ...notes.map((n) => el('li', '', n))));
  }

  function renderResult(result, open) {
    const { claim, product, verdict, evidence, match } = result;
    const { label, reason } = VERDICTS[verdict];
    const studies = evidence.map((e) => `Study ${e.study.id}`).join(', ') || 'No study';
    const status = product.discontinued ? ' (discontinued in the US)' : '';
    const details = el('details', `result ${verdict}`,
      el('summary', '',
        el('span', 'claim', el('strong', '', claim.text), el('span', 'muted', `${product.name}${status}, ${claim.placement}`)),
        el('span', 'studies', studies),
        el('span', 'verdict', label)),
      el('div', 'body',
        match === 'similar' && el('p', 'wording', `Your wording is different. This verdict applies only to “${claim.text}”.`),
        el('p', '', reason),
        ...evidence.map(renderEvidence)));
    details.open = open;
    return details;
  }

  function summarize(query, results, hiddenCount) {
    const hidden = hiddenCount > 0
      ? ` ${hiddenCount} more on discontinued products ${hiddenCount === 1 ? 'is' : 'are'} hidden.` : '';
    if (results.length > 0) return `${results.length} ${results.length === 1 ? 'claim' : 'claims'}${query.trim() ? ' found' : ' in the registry'}.${hidden}`;
    if (hidden) return `No claims on current products.${hidden}`;
    return 'Nothing in the registry matches. The claim may not be registered yet, so this does not mean it is unsupported.';
  }

  function render() {
    const query = $('query').value;
    const { results, hiddenCount } = lookup(registry, { query, includeDiscontinued: $('discontinued').checked });
    $('summary').textContent = summarize(query, results, hiddenCount);
    $('results').replaceChildren(...results.map((r) => renderResult(r, results.length === 1)));
  }

  EXAMPLES.forEach((text) => {
    const button = el('button', '', text);
    button.type = 'button';
    button.addEventListener('click', () => { $('query').value = text; render(); });
    $('examples').append(button);
  });
  $('search').addEventListener('submit', (event) => { event.preventDefault(); render(); });
  $('discontinued').addEventListener('change', render);
  render();
})();

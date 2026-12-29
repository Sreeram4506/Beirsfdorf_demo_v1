import { documentView, revealMark } from './document.js';
import { resultRow } from './library.js';
import { $, documentLink, el, getJson, icon, postJson, tile } from './shared.js';

const EXAMPLES = [
  ['dermatology', 'Which studies tested sensitive skin?'],
  ['star_shine', 'What supports our radiance claims?'],
  ['science', 'Which studies had no control group?'],
];
const STATUS_ICONS = { searching: 'manage_search', info: 'info', problem: 'error' };
const sideBySide = matchMedia('(min-width: 820px)');
let history = [];
let running = null;
let settings = { enabled: false };
let latestSource = 0;

async function* readEvents(res) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const lines = (pending + part.value).split('\n');
    pending = lines.pop();
    yield* lines.filter(Boolean).map((line) => JSON.parse(line));
  }
}

function closeSource() {
  latestSource += 1;
  if ($('ask-source').contains(document.activeElement)) document.querySelector('#ask-log [aria-current]')?.focus();
  $('ask-source').hidden = true;
  document.querySelectorAll('#ask-log [aria-current]').forEach((node) => node.removeAttribute('aria-current'));
}

// Opens a cited document beside the conversation with its evidence marked.
async function openSource({ documentId, chunkId }, quote) {
  latestSource += 1;
  const mine = latestSource;
  const pane = $('ask-source');
  pane.hidden = false;
  document.querySelectorAll('#ask-log [data-chunk]').forEach((node) => {
    if (node.dataset.chunk === chunkId) node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  });
  try {
    const { view } = await documentView(documentId, { chunkId, quote, onClose: closeSource });
    if (mine !== latestSource) return;
    pane.replaceChildren(view);
    revealMark(view);
    if (!sideBySide.matches) view.querySelector('button').focus({ preventScroll: true });
  } catch (error) {
    if (mine === latestSource) pane.replaceChildren(el('div', { className: 'alert problem', role: 'alert' }, icon('error'), el('span', {}, error.message), el('button', { type: 'button', onclick: closeSource }, 'Close')));
  }
}

const isPlainClick = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey;

function sourceLink(source, quote, props, ...children) {
  const link = el('a', { href: documentLink(source.documentId, source.chunkId), ...props }, ...children);
  link.dataset.chunk = source.chunkId;
  link.addEventListener('click', (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    openSource(source, quote);
  });
  return link;
}

function setStarted(started) {
  $('ask').classList.toggle('started', started);
  $('ask-input').placeholder = started ? 'Ask a follow-up' : 'Ask about a study, product, claim or paper';
}

function setStatus(turn, text, kind = '', ...actions) {
  turn.status.className = kind === 'info' || kind === 'problem' ? `status alert ${kind}` : 'status';
  turn.status.replaceChildren(...(text ? [kind && icon(STATUS_ICONS[kind]), el('span', {}, text), ...actions].filter(Boolean) : []));
}

function addTurn(question) {
  setStarted(true);
  $('ask-log').querySelector('.welcome')?.remove();
  const status = el('div', { className: 'status' });
  const body = el('div', { className: 'answer-text' });
  const sources = el('ol', { className: 'sources' });
  const article = el('article', { className: 'turn' },
    el('div', { className: 'question' }, el('span', { className: 'label' }, 'Your question'), el('h2', {}, question)),
    status,
    el('div', { className: 'answer card' }, el('span', { className: 'label' }, 'Answer'), body),
    sources);
  $('ask-log').append(article);
  const turn = { article, status, body, sources };
  setStatus(turn, 'Searching your library…', 'searching');
  article.scrollIntoView({ block: 'start' });
  return turn;
}

// Study numbers use the monospaced font, where 0 and O cannot be confused.
const withStudyNumbers = (text) => text.split(/((?<=\bStud(?:y|ies) )\d{3,})/).map((part, i) => (i % 2 === 1 ? el('span', { className: 'study' }, part) : part));

// Turns [3] into a link to passage 3. Cited passages are renumbered in the
// order they appear, and numbers that match no passage are dropped.
function renderAnswer(turn, text, known) {
  const cited = [];
  let statement = '';
  const parts = text.replace(/\s?\[\d*$/, '').split(/(\s?\[\d+\])/).flatMap((part) => {
    const number = /^\s?\[(\d+)\]$/.exec(part)?.[1];
    if (!number) {
      if (/\w/.test(part)) statement = part.trim().split('\n\n').at(-1);
      return withStudyNumbers(part);
    }
    const source = known.get(Number(number));
    if (!source) return [];
    const quote = statement;
    if (!cited.some((c) => c.source === source)) cited.push({ source, quote });
    const position = String(cited.findIndex((c) => c.source === source) + 1);
    return sourceLink(source, quote, { className: 'cite', title: source.path, ariaLabel: `Source ${position}: ${source.name}` }, `[${position}]`);
  });
  turn.body.replaceChildren(...parts);
  turn.sources.replaceChildren(...cited.map(({ source, quote }, i) => el('li', {},
    sourceLink(source, quote, { className: 'card' },
      el('span', { className: 'number' }, String(i + 1)),
      el('span', {}, el('strong', {}, source.name),
        el('span', { className: 'mono' }, [source.path.slice(0, -source.name.length - 1).replaceAll('/', ' / '), source.label].filter(Boolean).join(' · '))),
      icon('chevron_right')))));
  return cited;
}

async function writtenAnswer(question, turn, signal) {
  const res = await postJson('/api/chat', { messages: [...history, { role: 'user', content: question }] }, { signal });
  const known = new Map();
  let text = '';
  let problem = '';
  let cited = [];
  for await (const event of readEvents(res)) {
    if (event.type === 'searching') setStatus(turn, `Searching for ${event.query}`, 'searching');
    if (event.type === 'sources') event.sources.forEach((source) => known.set(source.number, source));
    if (event.type === 'text') {
      text += event.text;
      setStatus(turn, '');
      cited = renderAnswer(turn, text, known);
    }
    if (event.type === 'error') problem = event.message;
  }
  if (problem) throw new Error(problem);
  if (!text.trim()) throw new Error('No answer came back.');
  // Passage numbers only mean something within one answer.
  const plain = text.replace(/\s?\[\d+\]/g, '').trim() || text;
  history = [...history, { role: 'user', content: question }, { role: 'assistant', content: plain }].slice(-40);
  if (cited.length === 0) setStatus(turn, 'This answer cites no document. Check it before using it.', 'info');
  if (cited.length > 0 && sideBySide.matches) openSource(cited[0].source, cited[0].quote);
}

async function passages(question, turn, signal, problem) {
  const { results } = await (await postJson('/api/search', { query: question.slice(0, 500) }, { signal })).json();
  if (results.length === 0) setStatus(turn, 'Nothing in the library matches. Try other words, such as a study number.', 'info');
  else if (problem) setStatus(turn, `${problem} Showing the best matching passages from your library instead.`, 'info');
  else setStatus(turn, 'Best matching passages');
  const open = (event, hit) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    openSource(hit, question);
  };
  turn.sources.replaceWith(el('ul', { className: 'hits' }, ...results.slice(0, 6).map((hit) => resultRow(hit, question, open))));
}

// If the model fails before writing anything, the matching passages still help.
async function answerOrPassages(question, turn, signal) {
  try {
    await writtenAnswer(question, turn, signal);
  } catch (error) {
    if (signal.aborted || turn.body.textContent) throw error;
    await passages(question, turn, signal, error.message);
  }
}

function setRunning(controller) {
  running = controller;
  $('ask-send').replaceChildren(controller ? 'Stop' : 'Ask', icon(controller ? 'stop' : 'arrow_forward'));
}

const retryButton = (question, turn) => el('button', { type: 'button', onclick: () => {
  if (running) return;
  turn.article.remove();
  ask(question);
} }, 'Try again');

async function ask(question) {
  const turn = addTurn(question);
  const controller = new AbortController();
  setRunning(controller);
  try {
    if (settings.enabled) await answerOrPassages(question, turn, controller.signal);
    else await passages(question, turn, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) setStatus(turn, 'Stopped.');
    else setStatus(turn, error.message, 'problem', retryButton(question, turn));
  } finally {
    if (running === controller) setRunning(null);
  }
}

const showMode = (text) => $('ask-mode').replaceChildren(icon(settings.enabled ? 'lock' : 'info'), el('span', {}, text));

function modeText() {
  if (!settings.enabled) return 'For written answers, an OpenAI key has to be added to the app’s settings.';
  if (settings.isLocal) return `Written by ${settings.model} on ${settings.canSignOut ? 'the server that runs Repoans' : 'this computer'}.`;
  return `Your question and matching passages are sent to ${settings.host === 'api.openai.com' ? 'OpenAI' : settings.host}.`;
}

async function loadSettings() {
  settings = await getJson('/api/settings');
  $('sign-out').hidden = !settings.canSignOut;
  showMode(modeText());
}

function fillQuestion(text) {
  $('ask-input').value = text;
  $('ask-input').focus();
}

async function welcome() {
  const { documents } = await getJson('/api/documents').catch(() => ({ documents: null }));
  if ($('ask').classList.contains('started')) return;
  const isEmpty = documents?.length === 0;
  $('ask').classList.toggle('no-files', isEmpty);
  $('ask-log').replaceChildren(el('div', { className: isEmpty ? 'welcome card empty' : 'welcome' },
    tile(isEmpty ? 'folder_open' : 'menu_book'),
    el('h1', {}, 'What are you looking for?'),
    isEmpty && el('p', {}, 'Your library is empty. Add study files first, then ask about them here.'),
    isEmpty && el('a', { className: 'button primary', href: '#/upload' }, icon('upload_file'), 'Add files')));
  if (sideBySide.matches && !isEmpty && !$('ask').hidden) $('ask-input').focus();
}

function reset() {
  running?.abort();
  history = [];
  closeSource();
  setStarted(false);
  setRunning(null);
  welcome();
}

// The library may have changed while another page was open.
export function showAsk() {
  if (!$('ask').classList.contains('started')) welcome();
}

export function startAsk() {
  const input = $('ask-input');
  $('ask-examples').replaceChildren(el('p', { className: 'label' }, 'Try an example question'),
    el('ul', {}, ...EXAMPLES.map(([name, text]) => el('li', {}, el('button', { type: 'button', className: 'card', onclick: () => fillQuestion(text) }, icon(name), text)))));
  $('ask-new').addEventListener('click', () => { reset(); input.focus(); });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!running) $('ask-form').requestSubmit();
  });
  $('ask-source').addEventListener('keydown', (event) => { if (event.key === 'Escape') closeSource(); });
  $('ask-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (running) return running.abort();
    const question = input.value.trim();
    if (!question) return;
    input.value = '';
    ask(question);
  });
  setStarted(false);
  loadSettings().catch((error) => { showMode(error.message); });
  setRunning(null);
}

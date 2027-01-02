import { $, postJson, request } from './shared.js';

const PROBLEMS = {
  failed: 'The sign-in did not work. Try again.',
  'no-access': 'Your account does not have access to Repoans. Ask your IT team to add you.',
};
let signInUrl = null; // Set when people sign in with Microsoft instead of a code.

function showSignIn(event) {
  if (document.body.classList.contains('signed-out')) return;
  document.body.classList.add('signed-out');
  $('sign-in').hidden = false;
  signInUrl = event.detail ?? null;
  if (!signInUrl) return $('access-code').focus();
  document.querySelector('label[for="access-code"]').hidden = true;
  $('access-code').hidden = true;
  $('access-code').required = false;
  const button = $('sign-in-form').querySelector('button');
  button.textContent = 'Sign in with Microsoft';
  button.focus();
  $('sign-in-error').textContent = PROBLEMS[new URLSearchParams(location.search).get('signin')] ?? '';
}

async function signIn(event) {
  event.preventDefault();
  if (signInUrl) return location.assign(signInUrl);
  const button = $('sign-in-form').querySelector('button');
  button.disabled = true;
  $('sign-in-error').textContent = '';
  try {
    await postJson('/api/session', { code: $('access-code').value });
    location.reload();
  } catch (error) {
    $('sign-in-error').textContent = error.message;
    $('access-code').select();
    button.disabled = false;
  }
}

async function signOut() {
  await request('/api/session', { method: 'DELETE' });
  location.reload();
}

// The server asks for a sign-in only when the app is hosted.
export function startSession() {
  window.addEventListener('signed-out', showSignIn);
  $('sign-in-form').addEventListener('submit', signIn);
  $('sign-out').addEventListener('click', () => signOut().catch((error) => window.alert(error.message)));
}

import { $, postJson, request } from './shared.js';

function showSignIn() {
  if (document.body.classList.contains('signed-out')) return;
  document.body.classList.add('signed-out');
  $('sign-in').hidden = false;
  $('access-code').focus();
}

async function signIn(event) {
  event.preventDefault();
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

import { getSession, googleReady, googleSignInUrl, safeNext, signIn, signUp } from '../auth.js';
import { getParam, showMessage, validateForm } from '../utils.js';

const form = document.getElementById('signin-form');
const message = document.getElementById('signin-message');
const next = safeNext(getParam('next'));
let creating = false;

const ERRORS = {
  'google-off': "Google sign-in isn't set up yet. Use your email for now.",
  'google-failed': "Google sign-in didn't work. Please try again.",
};

function setMode(create) {
  creating = create;
  document.getElementById('signin-title').textContent = create ? 'Create an account' : 'Sign in';
  document.getElementById('name-field').hidden = !create;
  document.getElementById('password-hint').hidden = !create;
  document.getElementById('submit').textContent = create ? 'Create account' : 'Sign in';
  document.getElementById('switch-mode').textContent = create ? 'I already have an account' : 'Create an account';
  form.elements.password.autocomplete = create ? 'new-password' : 'current-password';
  form.elements.password.minLength = create ? 8 : 0;
  message.hidden = true;
}

const passwordToggle = document.getElementById('password-toggle');

function showPassword(show) {
  form.elements.password.type = show ? 'text' : 'password';
  passwordToggle.setAttribute('aria-pressed', String(show));
  passwordToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
}

async function init() {
  passwordToggle.addEventListener('click', () => showPassword(form.elements.password.type === 'password'));

  if (await getSession()) {
    location.replace('settings.html');
    return;
  }
  if (ERRORS[getParam('error')]) showMessage(message, ERRORS[getParam('error')], 'warning');

  document.getElementById('switch-mode').addEventListener('click', () => setMode(!creating));

  document.getElementById('google-button').addEventListener('click', async () => {
    if (await googleReady()) location.href = googleSignInUrl(next);
    else showMessage(message, ERRORS['google-off'], 'warning');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(form)) return;
    const { name, email, password } = form.elements;
    showPassword(false);
    try {
      if (creating) await signUp(name.value, email.value, password.value);
      else await signIn(email.value, password.value);
      location.replace(next);
    } catch (err) {
      showMessage(message, err.message, 'danger');
    }
  });
}

init();

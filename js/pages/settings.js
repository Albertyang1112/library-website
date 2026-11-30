import { changePassword, getSession, signOut } from '../auth.js';
import { updateNotificationSettings } from '../api.js';
import { showMessage, validateForm } from '../utils.js';

const form = document.getElementById('settings-form');
const boxes = [...form.querySelectorAll('input[type="checkbox"]')];
const passwordForm = document.getElementById('password-form');

function onSubmit(el, action) {
  const message = el.querySelector('.form-message');
  el.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(el)) return;
    try {
      showMessage(message, await action(), 'success');
    } catch (err) {
      showMessage(message, err.message, 'danger');
    }
  });
}

async function init() {
  const user = await getSession();
  document.getElementById('signed-out').hidden = Boolean(user);
  document.getElementById('account').hidden = !user;
  if (!user) return;

  document.getElementById('account-name').textContent = user.name;
  document.getElementById('account-email').textContent = user.email;
  document.getElementById('account-number').textContent = user.accountNumber;
  document.getElementById('librarian-link').hidden = user.role !== 'librarian';
  document.getElementById('sign-out').addEventListener('click', async () => {
    await signOut();
    location.href = 'index.html';
  });

  for (const box of boxes) box.checked = user.notifications[box.name];
  onSubmit(form, async () => {
    await updateNotificationSettings(Object.fromEntries(boxes.map((box) => [box.name, box.checked])));
    return 'Settings saved.';
  });

  document.getElementById('current-field').hidden = !user.hasPassword;
  passwordForm.elements.current.required = user.hasPassword;
  passwordForm.elements.username.value = user.email;
  onSubmit(passwordForm, async () => {
    await changePassword(passwordForm.elements.current.value, passwordForm.elements.next.value);
    passwordForm.elements.current.value = passwordForm.elements.next.value = '';
    document.getElementById('current-field').hidden = false;
    passwordForm.elements.current.required = true;
    return 'Password changed. Other devices were signed out.';
  });
}

init();

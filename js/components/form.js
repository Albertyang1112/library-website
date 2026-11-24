import { validateForm, formToObject, showMessage } from '../utils.js';

export function handleForm(form, onSubmit, successText = 'Sent!') {
  const message = form.querySelector('.form-message');
  const button = form.querySelector('[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(form)) {
      form.querySelector('[aria-invalid]')?.focus();
      return;
    }
    button.disabled = true;
    try {
      await onSubmit(formToObject(form));
      form.reset();
      showMessage(message, successText, 'success');
    } catch (err) {
      showMessage(message, err.message, 'danger');
    } finally {
      button.disabled = false;
    }
  });
}

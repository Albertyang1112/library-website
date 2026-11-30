export function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISO() {
  return toISO(new Date());
}

export function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, days) {
  const date = parseISO(iso);
  date.setDate(date.getDate() + days);
  return toISO(date);
}

export function daysUntil(iso) {
  return Math.round((parseISO(iso) - parseISO(todayISO())) / 86_400_000);
}

export const DUE_SOON_DAYS = 3;

export function dueStatus(dueISO) {
  const days = daysUntil(dueISO);
  if (days < 0) return 'overdue';
  if (days <= DUE_SOON_DAYS) return 'due-soon';
  return 'ok';
}

export function formatDate(iso, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return parseISO(iso).toLocaleDateString(undefined, options);
}

export function formatTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatMoney(amount) {
  return amount.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
}

export function getParam(name) {
  return new URLSearchParams(location.search).get(name);
}

export function escapeHTML(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (c) => map[c]);
}

export function showMessage(el, text, type = 'info', html = false) {
  if (html) el.innerHTML = text;
  else el.textContent = text;
  el.classList.remove('notice--info', 'notice--success', 'notice--warning', 'notice--danger');
  el.classList.add('notice', `notice--${type}`);
  el.hidden = false;
}

export function validateForm(form) {
  let valid = true;
  for (const field of form.querySelectorAll('input, select, textarea')) {
    if (!field.name) continue;
    const error = form.querySelector(`[data-error-for="${field.name}"]`);
    const ok = field.checkValidity();
    if (!ok) valid = false;
    if (error) error.textContent = ok ? '' : field.validationMessage;
    if (ok) field.removeAttribute('aria-invalid');
    else field.setAttribute('aria-invalid', 'true');
  }
  return valid;
}

export function formToObject(form) {
  return Object.fromEntries(new FormData(form));
}

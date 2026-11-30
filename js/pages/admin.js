import * as api from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { escapeHTML, formatDate, formToObject, showMessage, validateForm } from '../utils.js';

const message = document.getElementById('admin-message');
const bookForm = document.getElementById('book-form');
const userForm = document.getElementById('user-form');
const resetForm = document.getElementById('reset-form');
let books = [];
let users = [];


async function run(action, done) {
  try {
    await action();
    await refresh();
    showMessage(message, done, 'success');
    return true;
  } catch (err) {
    showMessage(message, err.message, 'danger');
    return false;
  } finally {
    message.scrollIntoView({ block: 'nearest' });
  }
}

function table(el, headings, rows, empty) {
  el.innerHTML = rows.length
    ? `<table class="table"><thead><tr>${headings.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
    : `<p class="empty">${empty}</p>`;
}

const WAITING_PER_COPY = 3;
const needsCopies = (b) => b.holdCount > 0 && b.holdCount >= WAITING_PER_COPY * Math.max(b.totalCopies, 1);

const button = (action, id, label, about, kind = 'secondary') =>
  `<button class="btn btn--small btn--${kind}" type="button" data-action="${action}" data-id="${escapeHTML(id)}" aria-label="${escapeHTML(`${label}: ${about}`)}">${label}</button>`;

async function refresh() {
  let loans;
  [books, users, loans] = await Promise.all([api.getBooks(), api.getUsers(), api.getOpenLoans()]);

  const short = books.filter(needsCopies).length;
  const copiesCount = document.getElementById('copies-count');
  copiesCount.hidden = !short;
  copiesCount.textContent = `${short} ${short === 1 ? 'book needs' : 'books need'} more copies`;

  table(document.getElementById('books'), ['Title', 'Author', 'On the shelf', 'Waitlist', ''], books.map((b) =>
    `<tr data-book-id="${escapeHTML(b.id)}"><td>${escapeHTML(b.title)}</td><td>${escapeHTML(b.author)}</td>
      <td class="table__nowrap">${b.copiesAvailable} of ${b.totalCopies} ${b.totalCopies === 1 ? 'copy' : 'copies'}</td>
      <td class="table__nowrap">${b.holdCount
        ? `<button class="btn btn--link" type="button" data-action="show-waitlist" data-id="${escapeHTML(b.id)}" aria-expanded="false">${b.holdCount} ${b.holdCount === 1 ? 'person' : 'people'}</button>${needsCopies(b) ? ' <span class="badge badge--warning">Needs more copies</span>' : ''}`
        : 'No one'}</td>
      <td class="table__actions">${button('edit-book', b.id, 'Edit details', b.title)} ${button('delete-book', b.id, 'Delete', b.title)}</td></tr>`),
  'No books have been added yet.');

  table(document.getElementById('users'), ['Email', 'Name', 'Account number', 'Role', ''], users.map((u) =>
    `<tr><td>${escapeHTML(u.email)}</td><td>${escapeHTML(u.name)}</td><td>${escapeHTML(u.accountNumber)}</td><td>${escapeHTML(u.role)}</td>
      <td class="table__actions">${u.role === 'member' ? button('promote', u.id, 'Make librarian', u.email) : button('demote', u.id, 'Make member', u.email)}</td></tr>`),
  'Nobody has an account yet.');

  const returning = loans.filter((l) => l.returnRequestedOn).length;
  const returnsCount = document.getElementById('returns-count');
  returnsCount.hidden = !returning;
  returnsCount.textContent = `${returning} ${returning === 1 ? 'return' : 'returns'} to confirm`;

  table(document.getElementById('loans'), ['Book', 'Borrower', 'Due', 'Extension', 'Return'], loans.map((l) => {
    const extension = l.extensionStatus === 'pending' && !l.returnRequestedOn
      ? `${escapeHTML(l.extensionReason)} ${button('approve', l.id, 'Approve', l.title)} ${button('deny', l.id, 'Deny', l.title)}`
      : escapeHTML(l.extensionStatus ?? '');
    const returnCell = l.returnRequestedOn
      ? `<span class="badge badge--warning">Returned ${formatDate(l.returnRequestedOn)}</span> ${button('return', l.id, 'Confirm return', l.title, 'primary')} ${button('not-received', l.id, 'Not received', l.title)}`
      : button('return', l.id, 'Check in', l.title);
    return `<tr${l.returnRequestedOn ? ' class="table__row--attention"' : ''}><td>${escapeHTML(l.title)}</td><td>${escapeHTML(l.email)}</td><td>${formatDate(l.dueDate)}</td>
      <td>${extension}</td><td class="table__actions">${returnCell}</td></tr>`;
  }),
  'Nothing is checked out.');
}

function closeEditors() {
  for (const row of document.querySelectorAll('#books .edit-row')) row.remove();
  for (const el of document.querySelectorAll('#books [aria-expanded]')) el.setAttribute('aria-expanded', 'false');
}

function editForm(book) {
  const form = bookForm.cloneNode(true);
  const prefix = `edit-${book.id}-`;
  form.removeAttribute('id');
  form.classList.remove('card');
  for (const el of form.querySelectorAll('[id]')) el.id = prefix + el.id;
  for (const label of form.querySelectorAll('label[for]')) label.htmlFor = prefix + label.htmlFor;
  for (const field of form.elements) if (field.name) field.value = book[field.name] ?? '';
  form.lastElementChild.innerHTML = `
    <div class="form-message" role="status" hidden></div>
    <button class="btn btn--primary" type="submit">Save changes</button>
    <button class="btn btn--secondary" type="button" data-action="close-edit">Cancel</button>`;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(form)) return;
    const status = form.querySelector('.form-message');
    try {
      await api.editBook(book.id, formToObject(form));
      await refresh();
      const row = document.querySelector(`#books tr[data-book-id="${CSS.escape(book.id)}"]`);
      row?.classList.add('table__row--saved');
      row?.scrollIntoView({ block: 'nearest' });
      showMessage(message, `Saved "${books.find((b) => b.id === book.id)?.title ?? book.title}".`, 'success');
    } catch (err) {
      showMessage(status, err.message, 'danger');
    }
  });
  return form;
}

function detailRow(trigger, content) {
  const row = trigger.closest('tr');
  const extra = document.createElement('tr');
  extra.className = 'edit-row';
  const cell = document.createElement('td');
  cell.colSpan = row.children.length;
  cell.append(...(typeof content === 'string' ? [document.createRange().createContextualFragment(content)] : [content]));
  extra.append(cell);
  row.after(extra);
  trigger.setAttribute('aria-expanded', 'true');
  return extra;
}

async function openWaitlist(id, trigger) {
  const open = trigger.getAttribute('aria-expanded') === 'true';
  closeEditors();
  if (open) return;
  const book = books.find((b) => b.id === id);
  try {
    const [people, branches] = await Promise.all([api.getWaitlist(id), api.getBranches()]);
    const branchName = (branchId) => branches.find((b) => b.id === branchId)?.name;
    detailRow(trigger, `
      <h4 class="edit-row__title">Waitlist for "${escapeHTML(book.title)}"</h4>
      <p class="field-hint">First in line gets the next copy that comes back.</p>
      <ol class="waitlist">${people.map((p) => `
        <li>
          <strong>${escapeHTML(p.name || p.email)}</strong>${p.name ? ` <span class="waitlist__email">${escapeHTML(p.email)}</span>` : ''}
          <span class="waitlist__meta">Waiting since ${formatDate(p.placedOn)}${branchName(p.branchId) ? ` · Pick up at ${escapeHTML(branchName(p.branchId))}` : ''}</span>
          ${p.readyForPickup ? `<span class="badge badge--success">Copy set aside, pick up by ${formatDate(p.pickupBy)}</span>` : ''}
        </li>`).join('')}</ol>
      <button class="btn btn--small btn--secondary" type="button" data-action="close-edit">Close</button>`);
  } catch (err) {
    showMessage(message, err.message, 'danger');
  }
}

function openEditor(id, trigger) {
  const open = trigger.getAttribute('aria-expanded') === 'true';
  closeEditors();
  if (open) return;
  const book = books.find((b) => b.id === id);
  const row = trigger.closest('tr');
  const editRow = document.createElement('tr');
  editRow.className = 'edit-row';
  editRow.innerHTML = `<td colspan="${row.children.length}"><h4 class="edit-row__title">Editing "${escapeHTML(book.title)}"</h4></td>`;
  editRow.firstElementChild.append(editForm(book));
  row.after(editRow);
  trigger.setAttribute('aria-expanded', 'true');
  editRow.querySelector('input').focus();
}

const ACTIONS = {
  'edit-book': (id, el) => openEditor(id, el),
  'close-edit': () => closeEditors(),
  'show-waitlist': (id, el) => openWaitlist(id, el),
  'delete-book': (id) => {
    if (!confirm(`Delete "${books.find((b) => b.id === id)?.title}" from the catalog? This can't be undone.`)) return;
    run(() => api.deleteBook(id), 'Book deleted.');
  },
  promote: (id) => {
    if (confirm(`Let ${users.find((u) => u.id === id)?.email} add and edit books and people?`)) run(() => api.editUser(id, { role: 'librarian' }), 'Role changed.');
  },
  demote: (id) => run(() => api.editUser(id, { role: 'member' }), 'Role changed.'),
  return: (id) => run(() => api.returnLoan(id), 'Return confirmed. The book is back on the shelf, or set aside for the next person waiting.'),
  'not-received': (id) => {
    if (confirm("Mark this return as not received? The book goes back to being checked out to the member.")) {
      run(() => api.rejectReturn(id), 'Marked as not received. It is checked out to the member again.');
    }
  },
  approve: (id) => run(() => api.decideExtension(id, true), 'Extension approved.'),
  deny: (id) => run(() => api.decideExtension(id, false), 'Extension denied.'),
};

async function init() {
  const user = await getSession();
  if (user?.role !== 'librarian') {
    document.getElementById('no-access').innerHTML = user
      ? 'Only librarians can use this page.'
      : `<a href="${signInLink()}">Sign in</a> with a librarian account to use this page.`;
    return;
  }
  document.getElementById('admin').hidden = false;

  document.getElementById('admin').addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (el) ACTIONS[el.dataset.action](el.dataset.id, el);
  });

  bookForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(bookForm)) return;
    if (await run(() => api.addBook(formToObject(bookForm)), 'Book added.')) bookForm.reset();
  });
  userForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(userForm)) return;
    if (await run(() => api.addUser(formToObject(userForm)), 'Person added.')) userForm.reset();
  });
  resetForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(resetForm)) return;
    const { email, password } = formToObject(resetForm);
    const person = users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    const reset = () => {
      if (!person) throw new Error('No account has that email.');
      return api.editUser(person.id, { password });
    };
    if (await run(reset, 'Password reset. They were signed out everywhere.')) resetForm.reset();
  });

  await refresh();
}

init();

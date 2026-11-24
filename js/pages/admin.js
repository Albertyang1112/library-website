import * as api from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { escapeHTML, formatDate, formToObject, showMessage, validateForm } from '../utils.js';

const message = document.getElementById('admin-message');
const bookForm = document.getElementById('book-form');
const userForm = document.getElementById('user-form');
const resetForm = document.getElementById('reset-form');
let books = [];
let users = [];
let editing = null;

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

const button = (action, id, label, about) =>
  `<button class="btn btn--small btn--secondary" type="button" data-action="${action}" data-id="${escapeHTML(id)}" aria-label="${escapeHTML(`${label}: ${about}`)}">${label}</button>`;

async function refresh() {
  let loans;
  [books, users, loans] = await Promise.all([api.getBooks(), api.getUsers(), api.getOpenLoans()]);

  table(document.getElementById('books'), ['Title', 'Author', 'Available', 'Waiting', ''], books.map((b) =>
    `<tr><td>${escapeHTML(b.title)}</td><td>${escapeHTML(b.author)}</td><td>${b.copiesAvailable} of ${b.totalCopies}</td><td>${b.holdCount}</td>
      <td class="table__actions">${button('edit-book', b.id, 'Edit', b.title)} ${button('delete-book', b.id, 'Delete', b.title)}</td></tr>`),
  'No books have been added yet.');

  table(document.getElementById('users'), ['Email', 'Name', 'Role', ''], users.map((u) =>
    `<tr><td>${escapeHTML(u.email)}</td><td>${escapeHTML(u.name)}</td><td>${escapeHTML(u.role)}</td>
      <td class="table__actions">${u.role === 'member' ? button('promote', u.id, 'Make librarian', u.email) : button('demote', u.id, 'Make member', u.email)}</td></tr>`),
  'Nobody has an account yet.');

  table(document.getElementById('loans'), ['Book', 'Borrower', 'Due', 'Extension', ''], loans.map((l) =>
    `<tr><td>${escapeHTML(l.title)}</td><td>${escapeHTML(l.email)}</td><td>${formatDate(l.dueDate)}</td>
      <td>${l.extensionStatus === 'pending' ? `${escapeHTML(l.extensionReason)} ${button('approve', l.id, 'Approve', l.title)} ${button('deny', l.id, 'Deny', l.title)}` : escapeHTML(l.extensionStatus ?? '')}</td>
      <td class="table__actions">${button('return', l.id, 'Returned', l.title)}</td></tr>`),
  'Nothing is checked out.');
}

function editBook(book) {
  editing = book?.id ?? null;
  bookForm.reset();
  for (const field of bookForm.elements) if (book && field.name) field.value = book[field.name] ?? '';
  document.getElementById('book-form-title').textContent = book ? 'Edit book' : 'Add a book';
  document.getElementById('book-submit').textContent = book ? 'Save changes' : 'Add book';
  document.getElementById('book-cancel').hidden = !book;
  if (book) bookForm.scrollIntoView();
}

const ACTIONS = {
  'edit-book': (id) => editBook(books.find((b) => b.id === id)),
  'delete-book': (id) => {
    if (!confirm(`Delete "${books.find((b) => b.id === id)?.title}"?`)) return;
    if (editing === id) editBook(null);
    run(() => api.deleteBook(id), 'Book deleted.');
  },
  promote: (id) => {
    if (confirm(`Let ${users.find((u) => u.id === id)?.email} add and edit books and people?`)) run(() => api.editUser(id, { role: 'librarian' }), 'Role changed.');
  },
  demote: (id) => run(() => api.editUser(id, { role: 'member' }), 'Role changed.'),
  return: (id) => run(() => api.returnLoan(id), 'Marked as returned.'),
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
    if (el) ACTIONS[el.dataset.action](el.dataset.id);
  });
  document.getElementById('book-cancel').addEventListener('click', () => editBook(null));

  bookForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateForm(bookForm)) return;
    const data = formToObject(bookForm);
    const id = editing;
    if (await run(() => (id ? api.editBook(id, data) : api.addBook(data)), id ? 'Book saved.' : 'Book added.')) editBook(null);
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

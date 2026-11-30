import { getBook, getBooks, getBranches, getMyBooks, checkOut, placeHold } from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { renderBookGrid, renderCover } from '../components/bookCard.js';
import { getParam, escapeHTML, formatDate, showMessage } from '../utils.js';

const root = document.getElementById('book');
const message = document.getElementById('action-message');
const pageTitle = document.title;
const AGE_LABELS = { kids: 'Kids', teen: 'Teen', adult: 'Adult' };

const button = (action, label) => `<button class="btn btn--primary" type="button" data-action="${action}">${label}</button>`;

async function actionsHTML(book) {
  const canCheckOut = book.copiesAvailable > 0;
  if (!(await getSession())) {
    return `<a class="btn btn--primary" href="${signInLink()}">Sign in to ${canCheckOut ? 'check out' : 'reserve'}</a>`;
  }
  const { loans, holds } = await getMyBooks();
  const loan = loans.find((l) => l.bookId === book.id);
  if (loan?.returnRequestedOn) return '<p>You returned this book. A librarian will confirm it. <a href="my-books.html">See My Books</a></p>';
  if (loan) return `<p>You have this book. It's due ${formatDate(loan.dueDate)}. <a href="my-books.html">Manage in My Books</a></p>`;
  const hold = holds.find((h) => h.bookId === book.id);
  if (hold?.readyForPickup) return `<p>Your reserved copy is ready. Check it out by ${formatDate(hold.pickupBy)}, or it goes to the next person in line.</p>${button('checkout', 'Check out')}`;
  if (hold) return `<p>You're number ${hold.position} in line. <a href="my-books.html">Manage in My Books</a></p>`;
  if (canCheckOut) return button('checkout', 'Check out');

  const branches = await getBranches();
  const pickup = branches.length > 1
    ? `<label class="pickup">Pickup location <select id="branch">${branches.map((b) => `<option value="${escapeHTML(b.id)}">${escapeHTML(b.name)}</option>`).join('')}</select></label>`
    : '';
  return `${pickup}${button('reserve', 'Reserve')}`;
}

function availabilityText(book) {
  const copies = `${book.copiesAvailable} of ${book.totalCopies} ${book.totalCopies === 1 ? 'copy' : 'copies'} available`;
  if (!book.holdCount) return copies;
  return `${copies} · ${book.holdCount} ${book.holdCount === 1 ? 'person' : 'people'} waiting`;
}

function detailsHTML(book) {
  const rows = [
    ['Genre', book.genre && `<a href="catalog.html?genre=${encodeURIComponent(book.genre)}">${escapeHTML(book.genre)}</a>`],
    ['Published', book.pubYear && (book.pubYear < 0 ? `${-book.pubYear} BC` : String(book.pubYear))],
    ['Pages', book.pageCount],
    ['Format', book.format && book.format[0].toUpperCase() + book.format.slice(1)],
    ['Language', book.language && escapeHTML(book.language)],
    ['Age group', AGE_LABELS[book.ageGroup]],
    ['ISBN', book.isbn && escapeHTML(book.isbn)],
    ['Rating', book.rating && `${book.rating.toFixed(1)} out of 5`],
    ['Call number', book.callNumber && escapeHTML(book.callNumber)],
    ['Shelf location', book.section && escapeHTML(book.section)],
  ].filter(([, value]) => value);
  return `<dl class="book-facts">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

function summaryHTML(text) {
  return text
    .split(/\n{2,}|\n(?=[A-Z"“])/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${escapeHTML(part)}</p>`)
    .join('');
}

async function renderMoreByAuthor(book) {
  const section = document.getElementById('more-by-author');
  const main = book.author.split(',')[0].trim().toLowerCase();
  const others = (await getBooks()).filter((b) => b.id !== book.id && b.author.toLowerCase().split(',').some((a) => a.trim() === main));
  section.hidden = !others.length;
  if (others.length) {
    section.querySelector('h2').textContent = `More by ${book.author.split(',')[0].trim()}`;
    renderBookGrid(others.slice(0, 6), section.querySelector('.book-grid'));
  }
}

async function render() {
  const id = getParam('id');
  const book = id ? await getBook(id) : null;
  if (!book) {
    root.innerHTML = '<p class="empty">We couldn\'t find that book. <a href="catalog.html">Back to the catalog</a></p>';
    return;
  }
  document.title = `${book.title} · ${pageTitle}`;
  const author = book.author.split(',')[0].trim();

  root.innerHTML = `
    <p class="back-link"><a href="catalog.html">← Back to the catalog</a></p>
    <div class="book-detail">
      <div class="book-detail__cover">${renderCover(book, 'lg')}</div>
      <div class="book-detail__info">
        <h1>${escapeHTML(book.title)}</h1>
        ${book.author ? `<p class="book-detail__author">by <a href="catalog.html?q=${encodeURIComponent(author)}">${escapeHTML(book.author)}</a></p>` : ''}
        <div class="card book-detail__status">
          <p class="book-detail__availability"><span class="badge badge--${book.copiesAvailable > 0 ? 'success' : 'muted'}">${book.copiesAvailable > 0 ? 'Available' : 'Checked out'}</span> ${availabilityText(book)}</p>
          <div id="book-actions">${await actionsHTML(book)}</div>
        </div>
        ${book.summary ? `<section class="book-detail__summary"><h2>Summary</h2>${summaryHTML(book.summary)}</section>` : ''}
        <section><h2>Details</h2>${detailsHTML(book)}</section>
      </div>
    </div>`;

  const action = root.querySelector('[data-action]');
  action?.addEventListener('click', async () => {
    action.disabled = true;
    try {
      if (action.dataset.action === 'checkout') {
        const loan = await checkOut(book.id);
        showMessage(message, `Checked out. It's due ${formatDate(loan.dueDate)}.`, 'success');
      } else {
        const hold = await placeHold(book.id, root.querySelector('#branch')?.value);
        showMessage(message, `Reserved. You're number ${hold.position} in line.`, 'success');
      }
    } catch (err) {
      showMessage(message, err.message, 'danger');
    }
    render();
  });

  renderMoreByAuthor(book);
}

render();

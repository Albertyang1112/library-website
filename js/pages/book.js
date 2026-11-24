import { getBook, getBranches, getMyBooks, checkOut, placeHold } from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { renderCover } from '../components/bookCard.js';
import { getParam, escapeHTML, formatDate, showMessage } from '../utils.js';

const root = document.getElementById('book');
const message = document.getElementById('action-message');
const pageTitle = document.title;

async function actionsHTML(book) {
  const canCheckOut = book.copiesAvailable > 0;
  if (!(await getSession())) {
    return `<a class="btn btn--primary" href="${signInLink()}">Sign in to ${canCheckOut ? 'check out' : 'reserve'}</a>`;
  }
  const { loans, holds } = await getMyBooks();
  const loan = loans.find((l) => l.bookId === book.id);
  if (loan) return `<p>You have this book. It's due ${formatDate(loan.dueDate)}.</p>`;
  const hold = holds.find((h) => h.bookId === book.id);
  if (hold?.readyForPickup) return '<p>Your copy is ready.</p><button class="btn btn--primary" type="button" data-action="checkout">Check out</button>';
  if (hold) return `<p>You're number ${hold.position} in line.</p>`;
  if (canCheckOut) return '<button class="btn btn--primary" type="button" data-action="checkout">Check out</button>';

  const branches = await getBranches();
  const pickup = branches.length > 1
    ? `<label>Pickup location <select id="branch">${branches.map((b) => `<option value="${escapeHTML(b.id)}">${escapeHTML(b.name)}</option>`).join('')}</select></label>`
    : '';
  return `${pickup}<button class="btn btn--primary" type="button" data-action="reserve">Reserve</button>`;
}

async function render() {
  const id = getParam('id');
  const book = id ? await getBook(id) : null;
  if (!book) {
    root.innerHTML = '<p class="empty">We couldn\'t find that book. <a href="catalog.html">Back to the catalog</a></p>';
    return;
  }
  document.title = `${book.title} · ${pageTitle}`;

  root.innerHTML = `
    ${renderCover(book, 'lg')}
    <h1>${escapeHTML(book.title)}</h1>
    ${book.author ? `<p>by ${escapeHTML(book.author)}</p>` : ''}
    <p>${escapeHTML(book.summary)}</p>
    <p>${book.copiesAvailable} of ${book.totalCopies} available${book.holdCount ? `, ${book.holdCount} on hold` : ''}</p>
    <div id="book-actions">${await actionsHTML(book)}</div>`;

  const button = root.querySelector('[data-action]');
  button?.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (button.dataset.action === 'checkout') {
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
}

render();

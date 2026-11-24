import { getMyBooks, getRooms, renew, requestExtension, cancelHold, cancelBooking, RULES } from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { escapeHTML, formatDate, dueStatus, daysUntil, showMessage } from '../utils.js';

const message = document.getElementById('action-message');

function dueText(dueDate) {
  const days = daysUntil(dueDate);
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? '' : 's'}`;
  if (days === 0) return 'Due today';
  return `Due ${formatDate(dueDate)}`;
}

function renderLoans(loans) {
  const el = document.getElementById('loans');
  if (!loans.length) {
    el.innerHTML = '<p class="empty">You have no books checked out.</p>';
    return;
  }
  el.innerHTML = `<ul>${loans
    .map(
      (loan) => `
      <li>
        <a href="book.html?id=${loan.bookId}">${escapeHTML(loan.book?.title)}</a>:
        <span class="due due--${dueStatus(loan.dueDate)}">${dueText(loan.dueDate)}</span>
      </li>`
    )
    .join('')}</ul>`;
}

async function init() {
  if (!(await getSession())) {
    document.getElementById('signed-out').innerHTML = `<a href="${signInLink()}">Sign in</a> to see your books.`;
    return;
  }
  document.getElementById('my-books').hidden = false;

  const { loans, holds, fines, bookings, history } = await getMyBooks();
  renderLoans(loans);
}

init();

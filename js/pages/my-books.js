import { getMyBooks, getRooms, getBranches, renew, requestExtension, requestReturn, cancelReturn, cancelHold, cancelBooking, RULES } from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { renderCover } from '../components/bookCard.js';
import { escapeHTML, formatDate, formatMoney, formatTime, dueStatus, daysUntil, showMessage } from '../utils.js';

const message = document.getElementById('action-message');
const page = document.getElementById('my-books');
let rooms = [];
let branches = [];

function dueText(dueDate) {
  const days = daysUntil(dueDate);
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? '' : 's'}`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due ${formatDate(dueDate)}`;
}

function bookLine(item) {
  const book = item.book ?? { id: item.bookId, title: 'A book that was removed', author: '' };
  return `
    <a class="item__cover" href="book.html?id=${encodeURIComponent(book.id)}" tabindex="-1" aria-hidden="true">${renderCover(book, 'sm')}</a>
    <div class="item__body">
      <h3 class="item__title"><a href="book.html?id=${encodeURIComponent(book.id)}">${escapeHTML(book.title)}</a></h3>
      ${book.author ? `<p class="item__author">${escapeHTML(book.author)}</p>` : ''}`;
}

const action = (name, id, label, kind = 'secondary') =>
  `<button class="btn btn--small btn--${kind}" type="button" data-action="${name}" data-id="${escapeHTML(id)}">${label}</button>`;

function list(id, items, render, empty) {
  document.getElementById(id).innerHTML = items.length
    ? `<ul class="items">${items.map((item) => `<li class="item">${render(item)}</li>`).join('')}</ul>`
    : `<p class="empty">${empty}</p>`;
}

const pending = (loan) => Boolean(loan.returnRequestedOn);

function returnedHTML(loan) {
  return `${bookLine(loan)}
      <p class="item__returning">Returned ${formatDate(loan.returnRequestedOn)}</p>
      <p class="item__note">Waiting for a librarian to confirm it.</p>
    </div>
    <div class="item__actions">${action('undo-return', loan.bookId, 'Undo')}</div>`;
}

function loanHTML(loan) {
  if (pending(loan)) return returnedHTML(loan);
  const status = dueStatus(loan.dueDate);
  const waiting = loan.book?.holdCount > 0;
  const renewalsLeft = RULES.maxRenewals - loan.renewals;
  let note = renewalsLeft > 0 ? 'You can renew this once' : 'Already renewed. No more renewals this borrow';
  let buttons = '';
  if (loan.extensionStatus === 'pending') note = 'Extension requested. A librarian will review it.';
  else if (loan.extensionStatus === 'approved') note = 'Extension approved';
  else if (loan.extensionStatus === 'denied') note = 'Extension request denied';
  if (waiting && !loan.extensionStatus) note += `. ${loan.book.holdCount} ${loan.book.holdCount === 1 ? 'person is' : 'people are'} waiting for it`;
  if (renewalsLeft > 0) buttons += action('renew', loan.bookId, 'Renew', 'primary');
  if (loan.extensionStatus !== 'pending' && renewalsLeft <= 0) buttons += action('extend', loan.bookId, 'Request extension');
  buttons += action('return', loan.bookId, 'Return');
  return `${bookLine(loan)}
      <p class="due due--${status}">${dueText(loan.dueDate)}</p>
      <p class="item__note">${note}</p>
      <form class="extension-form" data-id="${escapeHTML(loan.bookId)}" hidden>
        <label for="reason-${escapeHTML(loan.bookId)}">Why do you need more time? (optional)</label>
        <textarea id="reason-${escapeHTML(loan.bookId)}" name="reason" maxlength="500"></textarea>
        <div class="item__actions">
          <button class="btn btn--small btn--primary" type="submit">Send request</button>
          <button class="btn btn--small btn--secondary" type="button" data-action="close-extend">Cancel</button>
        </div>
      </form>
    </div>
    <div class="item__actions">${buttons}</div>`;
}

function holdHTML(hold) {
  const branch = branches.find((b) => b.id === hold.branchId)?.name;
  const where = branch ? ` at ${escapeHTML(branch)}` : '';
  const status = hold.readyForPickup
    ? `<p class="item__ready">Ready for pickup${where}. Check it out by ${formatDate(hold.pickupBy)}</p>`
    : `<p>Number ${hold.position} in line${where ? ` · pick up${where}` : ''}</p>`;
  const buttons = (hold.readyForPickup ? `<a class="btn btn--small btn--primary" href="book.html?id=${encodeURIComponent(hold.bookId)}">Check out</a>` : '')
    + action('cancel-hold', hold.bookId, 'Cancel hold');
  return `${bookLine(hold)}
      ${status}
      <p class="item__note">Placed ${formatDate(hold.placedOn)}</p>
    </div>
    <div class="item__actions">${buttons}</div>`;
}

function bookingHTML(booking) {
  const room = rooms.find((r) => r.id === booking.roomId);
  return `
    <div class="item__body">
      <h3 class="item__title">${escapeHTML(room?.name ?? 'Study room')}</h3>
      <p>${formatDate(booking.date, { weekday: 'long', month: 'short', day: 'numeric' })} at ${formatTime(booking.slot)}</p>
    </div>
    <div class="item__actions">${action('cancel-booking', booking.id, 'Cancel booking')}</div>`;
}

function render({ loans, holds, fines, bookings, history, expiredHolds }) {
  const ready = holds.filter((h) => h.readyForPickup);
  const readyNotice = ready.length
    ? `<div class="notice notice--success">${ready.length === 1
      ? `<strong>${escapeHTML(ready[0].book?.title)}</strong> is ready for you. Check it out by ${formatDate(ready[0].pickupBy)}, or it goes to the next person in line.`
      : `${ready.length} reserved books are ready for you. Check each out by the date shown, or it goes to the next person in line.`}</div>`
    : '';
  const expiredNotice = expiredHolds.map((h) => `<div class="notice notice--warning">Your hold on <strong>${escapeHTML(h.book?.title)}</strong> ended on ${formatDate(h.expiredOn)} because it wasn't checked out within ${RULES.holdPickupDays} days. You can place a new hold.</div>`).join('');
  document.getElementById('pickup-notice').innerHTML = readyNotice + expiredNotice;

  const out = loans.filter((l) => !pending(l));
  const overdue = out.filter((l) => dueStatus(l.dueDate) === 'overdue').length;
  const soon = out.filter((l) => dueStatus(l.dueDate) === 'due-soon').length;
  document.getElementById('loans-summary').textContent = [
    overdue && `${overdue} overdue`,
    soon && `${soon} due soon`,
  ].filter(Boolean).join(' · ');

  const order = (a, b) => pending(a) - pending(b) || a.dueDate.localeCompare(b.dueDate);
  list('loans', [...loans].sort(order), loanHTML, 'You have no books checked out. <a href="catalog.html">Browse the catalog</a>');
  list('holds', holds, holdHTML, 'You have no holds.');

  const total = fines.reduce((sum, fine) => sum + fine.amount, 0);
  document.getElementById('fines').innerHTML = fines.length
    ? `<ul class="items">${fines.map((fine) => `<li class="item">${bookLine(fine)}<p>${escapeHTML(fine.reason)}</p></div><p class="item__amount">${formatMoney(fine.amount)}</p></li>`).join('')}</ul>
       <p class="fines-total">Total: <strong>${formatMoney(total)}</strong></p>`
    : '<p class="empty">You have no fines.</p>';

  list('bookings', bookings, bookingHTML, 'You have no upcoming room bookings. <a href="rooms.html">Book a study room</a>');
  list('history', history, (item) => `${bookLine(item)}<p class="item__note">Returned ${formatDate(item.returnedOn)}</p></div>`, 'Books you return will show up here.');
}

async function refresh() {
  render(await getMyBooks());
}

async function run(task, done) {
  try {
    const result = await task();
    showMessage(message, typeof done === 'function' ? done(result) : done, 'success');
  } catch (err) {
    showMessage(message, err.message, 'danger');
  }
  await refresh();
  message.scrollIntoView({ block: 'nearest' });
}

const ACTIONS = {
  renew: (id) => run(() => renew(id), (loan) => `Renewed. It's now due ${formatDate(loan.dueDate)}.`),
  extend: (id) => {
    const form = page.querySelector(`.extension-form[data-id="${CSS.escape(id)}"]`);
    form.hidden = false;
    form.querySelector('textarea').focus();
  },
  'close-extend': (id, el) => {
    el.closest('form').hidden = true;
  },
  return: (id) => {
    if (confirm('Mark this book as returned? A librarian will confirm it once they have it.')) {
      run(() => requestReturn(id), 'Marked as returned. A librarian will confirm it.');
    }
  },
  'undo-return': (id) => run(() => cancelReturn(id), 'Return undone. The book is still checked out to you.'),
  'cancel-hold': (id) => {
    if (confirm('Cancel this hold? You will lose your place in line.')) run(() => cancelHold(id), 'Hold cancelled.');
  },
  'cancel-booking': (id) => {
    if (confirm('Cancel this room booking?')) run(() => cancelBooking(id), 'Booking cancelled.');
  },
};

async function init() {
  if (!(await getSession())) {
    document.getElementById('signed-out').innerHTML = `<a href="${signInLink()}">Sign in</a> to see your books.`;
    return;
  }
  page.hidden = false;
  [rooms, branches] = await Promise.all([getRooms(), getBranches()]);

  page.addEventListener('click', (event) => {
    const el = event.target.closest('button[data-action]');
    if (el) ACTIONS[el.dataset.action](el.dataset.id, el);
  });
  page.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    run(() => requestExtension(form.dataset.id, form.elements.reason.value.trim()), 'Extension requested. A librarian will review it.');
  });

  await refresh();
}

init();

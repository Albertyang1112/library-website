import { getSession, signInLink } from '../auth.js';
import { escapeHTML, formatDate } from '../utils.js';

async function init() {
  const user = await getSession();
  const card = document.getElementById('library-card');
  if (!user) {
    card.innerHTML = `<p><a href="${signInLink()}">Sign in</a> to see your library card.</p>`;
    return;
  }

  card.innerHTML = `
    ${user.name ? `<h2>${escapeHTML(user.name)}</h2>` : ''}
    <p>Card number: <strong>${escapeHTML(user.cardNumber)}</strong></p>
    ${user.memberSince ? `<p>Member since ${formatDate(user.memberSince)}</p>` : ''}
    <svg id="barcode" role="img" aria-label="Barcode for card ${escapeHTML(user.cardNumber)}"></svg>`;
}

init();

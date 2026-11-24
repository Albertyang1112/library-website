import { getBranches } from '../api.js';
import { escapeHTML } from '../utils.js';

async function init() {
  const branches = await getBranches();

  if (!branches.length) {
    document.getElementById('branches').innerHTML = '<p class="empty">Hours and locations haven\'t been added yet.</p>';
    return;
  }

  document.getElementById('branches').innerHTML = branches
    .map(
      (branch) => `
      <section class="section card">
        <h2>${escapeHTML(branch.name)}</h2>
        <p>${escapeHTML(branch.address)} · ${escapeHTML(branch.phone)}</p>
        <ul>${Object.entries(branch.hours)
          .map(([day, hours]) => `<li>${day}: ${escapeHTML(hours)}</li>`)
          .join('')}</ul>
      </section>`
    )
    .join('');
}

init();

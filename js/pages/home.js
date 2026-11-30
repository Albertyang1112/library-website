import { getBooks } from '../api.js';
import { renderBookGrid, withBlanks } from '../components/bookCard.js';

async function init() {
  const newest = (await getBooks()).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded) || Number(b.id) - Number(a.id)).slice(0, 6);
  renderBookGrid(withBlanks(newest, 6), document.getElementById('new-arrivals'));
}

init();

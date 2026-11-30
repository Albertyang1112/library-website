import { getBooks } from '../api.js';
import { renderBookGrid, withBlanks } from '../components/bookCard.js';
import { escapeHTML } from '../utils.js';

const PAGE_SIZE = 24;
const AGE_LABELS = { kids: 'Kids', teen: 'Teen', adult: 'Adult' };
const FORMAT_LABELS = { print: 'Print', ebook: 'Ebook', audiobook: 'Audiobook' };
const LISTS = [
  { key: 'genre', field: 'genre', el: 'filter-genre' },
  { key: 'format', field: 'format', el: 'filter-format', labels: FORMAT_LABELS },
  { key: 'age', field: 'ageGroup', el: 'filter-age', labels: AGE_LABELS, order: ['kids', 'teen', 'adult'] },
  { key: 'language', field: 'language', el: 'filter-language' },
];

const form = document.getElementById('search-form');
const searchBox = document.getElementById('search');
const filtersPanel = document.querySelector('.filters');
let allBooks = [];
let state = readUrl();

function readUrl() {
  const params = new URLSearchParams(location.search);
  const year = (name) => (/^-?\d{1,4}$/.test(params.get(name) ?? '') ? Number(params.get(name)) : null);
  return {
    query: params.get('q') ?? '',
    sort: params.get('sort') ?? 'title',
    availability: ['available', 'checked-out'].includes(params.get('availability')) ? params.get('availability') : 'any',
    picked: Object.fromEntries(LISTS.map((list) => [list.key, new Set(params.getAll(list.key))])),
    yearFrom: year('from'),
    yearTo: year('to'),
    shown: PAGE_SIZE,
  };
}

function writeUrl() {
  const params = new URLSearchParams();
  if (state.query) params.set('q', state.query);
  if (state.sort !== 'title') params.set('sort', state.sort);
  if (state.availability !== 'any') params.set('availability', state.availability);
  for (const list of LISTS) for (const value of state.picked[list.key]) params.append(list.key, value);
  if (state.yearFrom !== null) params.set('from', state.yearFrom);
  if (state.yearTo !== null) params.set('to', state.yearTo);
  history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
}

const fold = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const digits = (text) => String(text ?? '').replace(/[^0-9xX]/g, '');

function matchesQuery(book, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const isbn = digits(query);
  if (isbn.length >= 10 && digits(book.isbn).includes(isbn)) return true;
  const text = fold(`${book.title} ${book.author} ${book.isbn}`);
  return words.every((word) => text.includes(word));
}

function matchesFilters(book) {
  if (state.availability === 'available' && book.copiesAvailable < 1) return false;
  if (state.availability === 'checked-out' && book.copiesAvailable > 0) return false;
  for (const list of LISTS) {
    const picked = state.picked[list.key];
    if (picked.size && !picked.has(book[list.field])) return false;
  }
  if (state.yearFrom !== null && !(book.pubYear >= state.yearFrom)) return false;
  if (state.yearTo !== null && !(book.pubYear <= state.yearTo)) return false;
  return true;
}

const byTitle = (a, b) => fold(a.title).replace(/^(the|a|an) /, '').localeCompare(fold(b.title).replace(/^(the|a|an) /, ''));
const lastName = (book) => fold(book.author.split(',')[0].trim().split(' ').pop());
const highFirst = (field) => (a, b) => (b[field] ?? -Infinity) - (a[field] ?? -Infinity) || byTitle(a, b);

const SORTS = {
  title: byTitle,
  author: (a, b) => lastName(a).localeCompare(lastName(b)) || byTitle(a, b),
  popularity: highFirst('timesCheckedOut'),
  newest: (a, b) => b.dateAdded.localeCompare(a.dateAdded) || Number(b.id) - Number(a.id),
  pubDate: highFirst('pubYear'),
  rating: highFirst('rating'),
};

function results() {
  return allBooks
    .filter((book) => matchesQuery(book, state.query) && matchesFilters(book))
    .sort(SORTS[state.sort] ?? SORTS.title);
}

function render() {
  const found = results();
  renderBookGrid(
    allBooks.length ? found.slice(0, state.shown) : withBlanks([], PAGE_SIZE),
    document.getElementById('results'),
    'No books match your search. Try different words or clear some filters.'
  );
  document.getElementById('result-count').textContent = `${found.length} book${found.length === 1 ? '' : 's'}`;
  document.getElementById('load-more').hidden = found.length <= state.shown;
  const active = state.availability !== 'any' || state.yearFrom !== null || state.yearTo !== null || LISTS.some((list) => state.picked[list.key].size);
  document.getElementById('clear-filters').hidden = !active;
  writeUrl();
}

function update() {
  state.shown = PAGE_SIZE;
  render();
}

function buildLists() {
  for (const list of LISTS) {
    const counts = new Map();
    for (const book of allBooks) if (book[list.field]) counts.set(book[list.field], (counts.get(book[list.field]) ?? 0) + 1);
    const values = list.order ? list.order.filter((v) => counts.has(v)) : [...counts.keys()].sort((a, b) => a.localeCompare(b));
    const box = document.getElementById(list.el);
    box.closest('fieldset').hidden = !values.length;
    box.innerHTML = values.map((value) => `
      <label class="checkbox"><input type="checkbox" name="${list.key}" value="${escapeHTML(value)}"${state.picked[list.key].has(value) ? ' checked' : ''}>
        ${escapeHTML(list.labels?.[value] ?? value)} <span class="filter-count">(${counts.get(value)})</span></label>`).join('');
  }
}

function suggest() {
  const typed = fold(searchBox.value.trim());
  const list = document.getElementById('search-suggestions');
  if (typed.length < 2) {
    list.innerHTML = '';
    return;
  }
  const seen = new Set();
  for (const book of allBooks) {
    for (const option of [book.title, book.author]) {
      if (fold(option).includes(typed)) seen.add(option);
    }
    if (seen.size >= 8) break;
  }
  list.innerHTML = [...seen].slice(0, 8).map((option) => `<option value="${escapeHTML(option)}"></option>`).join('');
}

function syncControls() {
  searchBox.value = state.query;
  document.getElementById('sort').value = SORTS[state.sort] ? state.sort : 'title';
  filtersPanel.querySelector(`input[name="availability"][value="${state.availability}"]`).checked = true;
  document.getElementById('year-from').value = state.yearFrom ?? '';
  document.getElementById('year-to').value = state.yearTo ?? '';
}

async function init() {
  allBooks = await getBooks();
  buildLists();
  syncControls();

  let typing;
  searchBox.addEventListener('input', () => {
    suggest();
    clearTimeout(typing);
    typing = setTimeout(() => {
      state.query = searchBox.value.trim();
      update();
    }, 200);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(typing);
    state.query = searchBox.value.trim();
    update();
  });

  filtersPanel.addEventListener('change', (event) => {
    const input = event.target;
    if (input.name === 'availability') state.availability = input.value;
    else if (input.type === 'checkbox') {
      const picked = state.picked[input.name];
      if (input.checked) picked.add(input.value);
      else picked.delete(input.value);
    } else if (input.id === 'year-from' || input.id === 'year-to') {
      const value = input.value === '' ? null : Math.trunc(Number(input.value));
      state[input.id === 'year-from' ? 'yearFrom' : 'yearTo'] = Number.isFinite(value) ? value : null;
    }
    update();
  });

  document.getElementById('clear-filters').addEventListener('click', () => {
    state = { ...state, availability: 'any', yearFrom: null, yearTo: null,
      picked: Object.fromEntries(LISTS.map((list) => [list.key, new Set()])) };
    buildLists();
    syncControls();
    update();
  });

  document.getElementById('filters-toggle').addEventListener('click', (event) => {
    const open = filtersPanel.classList.toggle('is-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
  });

  document.getElementById('sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    update();
  });

  document.getElementById('load-more').addEventListener('click', () => {
    state.shown += PAGE_SIZE;
    render();
  });

  render();
}

init();

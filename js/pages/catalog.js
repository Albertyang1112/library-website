import { getBooks } from '../api.js';
import { renderBookGrid, withBlanks } from '../components/bookCard.js';
import { getParam } from '../utils.js';

const PAGE_SIZE = 12;

const state = {
  query: getParam('q') ?? '',
  filters: {
    genres: [],
    availability: 'any',
    formats: [],
    ageGroups: [],
    languages: [],
    yearFrom: null,
    yearTo: null,
  },
  sort: getParam('sort') ?? 'title',
  shown: PAGE_SIZE,
};

let allBooks = [];

function matchesQuery(book, query) {
  return true;
}

function matchesFilters(book, filters) {
  return true;
}

const SORTS = {
  title: (a, b) => a.title.localeCompare(b.title),
};

function render() {
  const results = allBooks
    .filter((book) => matchesQuery(book, state.query) && matchesFilters(book, state.filters))
    .sort(SORTS[state.sort] ?? SORTS.title);

  renderBookGrid(
    allBooks.length ? results.slice(0, state.shown) : withBlanks([], PAGE_SIZE),
    document.getElementById('results'),
    'No books match your search. Try different words or clear some filters.'
  );
  document.getElementById('result-count').textContent = `${results.length} book${results.length === 1 ? '' : 's'}`;
  document.getElementById('load-more').hidden = results.length <= state.shown;
}

async function init() {
  allBooks = await getBooks();

  document.getElementById('search').value = state.query;
  document.getElementById('sort').value = state.sort;

  document.getElementById('sort').addEventListener('change', (event) => {
    state.sort = event.target.value;
    render();
  });

  document.getElementById('load-more').addEventListener('click', () => {
    state.shown += PAGE_SIZE;
    render();
  });

  render();
}

init();

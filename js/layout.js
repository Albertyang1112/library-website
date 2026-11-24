import { getSession, signInLink } from './auth.js';

const ANNOUNCEMENT = null;

const NAV_LINKS = [
  { href: 'index.html', label: 'Home' },
  { href: 'catalog.html', label: 'Catalog' },
  { href: 'rooms.html', label: 'Study rooms' },
  { href: 'hours.html', label: 'Hours & locations' },
  { href: 'my-books.html', label: 'My Books' },
];

const FOOTER_LINKS = [
  { href: 'about.html', label: 'About' },
  { href: 'faq.html', label: 'FAQ & library cards' },
  { href: 'contact.html', label: 'Contact us' },
  { href: 'donate.html', label: 'Donate a book' },
  { href: 'suggest.html', label: 'Suggest a purchase' },
  { href: 'card.html', label: 'My library card' },
  { href: 'settings.html', label: 'Account settings' },
];

function currentPage() {
  return location.pathname.split('/').pop() || 'index.html';
}

function linkList(links) {
  const page = currentPage();
  return links
    .map(({ href, label }) => `<li><a href="${href}"${href === page ? ' aria-current="page"' : ''}>${label}</a></li>`)
    .join('');
}

function headerHTML() {
  return `
    <a class="skip-link" href="#main">Skip to content</a>
    ${ANNOUNCEMENT ? `<div class="announcement" role="status">${ANNOUNCEMENT}</div>` : ''}
    <div class="site-header__bar container">
      <form class="header-search" action="catalog.html" role="search">
        <label class="visually-hidden" for="header-q">Search the catalog</label>
        <input id="header-q" name="q" type="search" placeholder="Title, author, or ISBN">
        <button class="btn btn--primary" type="submit">Search</button>
      </form>
      <div class="account-link" id="account-link"></div>
      <button class="nav-toggle btn btn--secondary" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    </div>
    <nav id="site-nav" class="site-nav" aria-label="Main">
      <ul class="container">${linkList(NAV_LINKS)}</ul>
    </nav>`;
}

async function renderAccountLink(slot) {
  const user = await getSession().catch(() => null);
  slot.innerHTML = user
    ? '<a class="btn btn--secondary" href="settings.html">Account settings</a>'
    : `<a class="btn btn--secondary" href="${signInLink()}">Sign in</a>`;
}

function footerHTML() {
  return `
    <div class="container site-footer__inner">
      <div>
        <p><a href="hours.html">Hours & locations</a></p>
      </div>
      <ul class="site-footer__links">${linkList(FOOTER_LINKS)}</ul>
    </div>`;
}

function showGlobalError(message) {
  const box = document.createElement('div');
  box.className = 'notice notice--danger global-error container';
  box.setAttribute('role', 'alert');
  box.textContent = message;
  document.querySelector('main')?.prepend(box);
}

function mount() {
  const header = document.getElementById('site-header');
  const footer = document.getElementById('site-footer');

  if (header) {
    header.classList.add('site-header');
    header.innerHTML = headerHTML();
    renderAccountLink(header.querySelector('#account-link'));
    const toggle = header.querySelector('.nav-toggle');
    const nav = header.querySelector('.site-nav');
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  if (footer) {
    footer.classList.add('site-footer');
    footer.innerHTML = footerHTML();
  }

  window.addEventListener('unhandledrejection', (event) => {
    showGlobalError(event.reason?.message ?? 'Something went wrong loading this page.');
  });
}

mount();

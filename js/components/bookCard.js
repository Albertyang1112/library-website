import { escapeHTML } from '../utils.js';

const SIZES = { sm: 'S', md: 'M', lg: 'L' };

function coverUrl(book, size) {
  return book.cover.replace(/^(https:\/\/covers\.openlibrary\.org\/b\/id\/\d+)-L\.jpg$/, `$1-${SIZES[size] ?? 'M'}.jpg`);
}

function placeholder(book, size) {
  if (!book.title) return `<div class="cover cover--${size} cover--blank" aria-hidden="true"></div>`;
  const hash = [...String(book.id)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 7);
  return `
    <div class="cover cover--${size} cover--placeholder" style="--cover-hue:${hash % 360}" aria-hidden="true">
      <span>${escapeHTML(book.title)}</span>
    </div>`;
}

export function renderCover(book, size = 'md') {
  if (!book.cover) return placeholder(book, size);
  const alt = size === 'lg' ? `Cover of ${book.title}` : '';
  return `<img class="cover cover--${size}" src="${escapeHTML(coverUrl(book, size))}" alt="${escapeHTML(alt)}" loading="lazy"
    data-id="${escapeHTML(book.id)}" data-title="${escapeHTML(book.title)}" data-size="${size}">`;
}

function replaceMissing(event) {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('cover')) return;
  if (event.type === 'load' && img.naturalWidth > 1) return;
  img.outerHTML = placeholder({ id: img.dataset.id, title: img.dataset.title }, img.dataset.size);
}

document.addEventListener('error', replaceMissing, true);
document.addEventListener('load', replaceMissing, true);

export function renderBookCard(book) {
  if (!book.title) {
    return `
    <article class="book-card" aria-hidden="true">
      ${renderCover(book)}
      <p class="book-card__title"></p>
      <p class="book-card__author"></p>
    </article>`;
  }
  const available = book.copiesAvailable > 0;
  return `
    <article class="book-card">
      <a class="book-card__link" href="book.html?id=${encodeURIComponent(book.id)}">
        ${renderCover(book)}
        <h3 class="book-card__title">${escapeHTML(book.title)}</h3>
      </a>
      <p class="book-card__author">${escapeHTML(book.author)}</p>
      <p class="book-card__meta">
        <span class="badge badge--${available ? 'success' : 'muted'}">${available ? 'Available' : 'Checked out'}</span>
        <span class="badge">${escapeHTML(book.format.charAt(0).toUpperCase() + book.format.slice(1))}</span>
      </p>
    </article>`;
}

export function withBlanks(books, count) {
  const missing = Math.max(0, count - books.length);
  return [...books, ...Array.from({ length: missing }, () => ({ id: '', title: '', author: '' }))];
}

export function renderBookGrid(books, container, emptyMessage = 'No books to show.') {
  container.innerHTML = books.length
    ? books.map(renderBookCard).join('')
    : `<p class="empty">${escapeHTML(emptyMessage)}</p>`;
}

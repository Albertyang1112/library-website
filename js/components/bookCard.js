import { escapeHTML } from '../utils.js';

export function renderCover(book, size = 'md') {
  if (book.cover) {
    return `<img class="cover cover--${size}" src="${escapeHTML(book.cover)}" alt="Cover of ${escapeHTML(book.title)}" loading="lazy">`;
  }
  if (!book.title) return `<div class="cover cover--${size} cover--blank" aria-hidden="true"></div>`;
  const hash = [...book.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 7);
  const hue = hash % 360;
  return `
    <div class="cover cover--${size} cover--placeholder" style="--cover-hue:${hue}" aria-hidden="true">
      <span>${escapeHTML(book.title)}</span>
    </div>`;
}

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
        <span class="badge">${escapeHTML(book.format)}</span>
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

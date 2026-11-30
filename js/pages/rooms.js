import { getRooms, getRoomSlots, bookRoom, getBranches } from '../api.js';
import { getSession, signInLink } from '../auth.js';
import { addDays, escapeHTML, formatDate, formatTime, showMessage, todayISO, toISO } from '../utils.js';

const message = document.getElementById('action-message');
const dateInput = document.getElementById('date');
const slotsBox = document.getElementById('slots');
const confirmBox = document.getElementById('confirm');

const state = { rooms: [], branches: [], roomId: null, date: todayISO(), slot: null, slots: [], user: null };
let request = 0;

const endTime = (slot) => {
  const [h, m] = slot.split(':').map(Number);
  return `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};
const now = () => {
  const d = new Date();
  return `${toISO(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const started = (date, slot) => `${date} ${slot}` < now();
const room = () => state.rooms.find((r) => r.id === state.roomId);
const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

function renderRooms() {
  document.getElementById('rooms').innerHTML = state.rooms.map((r) => {
    const branch = state.branches.find((b) => b.id === r.branchId)?.name;
    return `
      <label class="room-card">
        <input type="radio" name="room" value="${escapeHTML(r.id)}"${r.id === state.roomId ? ' checked' : ''}>
        <span class="room-card__name">${escapeHTML(r.name)}</span>
        <span class="room-card__meta">Up to ${people(r.capacity)}${branch && state.branches.length > 1 ? ` · ${escapeHTML(branch)}` : ''}</span>
        ${r.features?.length ? `<span class="room-card__features">${r.features.map((f) => `<span class="badge">${escapeHTML(f)}</span>`).join(' ')}</span>` : ''}
      </label>`;
  }).join('');
}

function renderSlots() {
  if (!state.roomId) {
    slotsBox.innerHTML = '<p class="empty">Choose a room to see open times.</p>';
    return;
  }
  slotsBox.innerHTML = state.slots.map(({ time, status }) => {
    const past = status === 'open' && started(state.date, time);
    const label = status === 'mine' ? 'Yours' : status === 'booked' ? 'Booked' : past ? 'Past' : 'Open';
    const kind = past ? 'past' : status;
    return `<button class="slot slot--${kind}${time === state.slot ? ' is-selected' : ''}" type="button" data-time="${time}"
      ${kind === 'open' ? `aria-pressed="${time === state.slot}"` : 'disabled'} aria-label="${formatTime(time)}, ${label}">
      <span class="slot__time">${formatTime(time)}</span><span class="slot__status">${label}</span></button>`;
  }).join('');
  if (state.slots.length && !state.slots.some((s) => s.status === 'open' && !started(state.date, s.time))) {
    slotsBox.insertAdjacentHTML('beforeend', '<p class="empty slot-grid__note">No open times left on this day. Try another date.</p>');
  }
}

function renderConfirm() {
  if (!state.roomId || !state.slot) {
    confirmBox.innerHTML = `<p class="empty">${state.roomId ? 'Choose an open time.' : 'Choose a room and an open time.'}</p>`;
    return;
  }
  const summary = `<p class="confirm-card__what"><strong>${escapeHTML(room().name)}</strong></p>
    <p>${formatDate(state.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
    <p>${formatTime(state.slot)} – ${formatTime(endTime(state.slot))}</p>`;
  confirmBox.innerHTML = state.user
    ? `${summary}<button class="btn btn--primary" type="button" id="book-button">Book this room</button>`
    : `${summary}<a class="btn btn--primary" href="${signInLink()}">Sign in to book</a>`;
  document.getElementById('book-button')?.addEventListener('click', book);
}

async function loadSlots() {
  const mine = ++request;
  state.slot = null;
  slotsBox.setAttribute('aria-busy', 'true');
  try {
    const slots = state.roomId ? await getRoomSlots(state.roomId, state.date) : [];
    if (mine !== request) return;
    state.slots = slots;
  } catch (err) {
    if (mine !== request) return;
    state.slots = [];
    showMessage(message, err.message, 'danger');
  }
  slotsBox.removeAttribute('aria-busy');
  renderSlots();
  renderConfirm();
}

async function book(event) {
  const button = event.currentTarget;
  button.disabled = true;
  const { roomId, date, slot } = state;
  try {
    await bookRoom(roomId, date, slot);
    const when = `${formatDate(date, { weekday: 'long', month: 'short', day: 'numeric' })} at ${formatTime(slot)}`;
    showMessage(message, `Booked ${escapeHTML(room().name)} for ${escapeHTML(when)}. <a href="my-books.html">See it in My Books</a>`, 'success', true);
  } catch (err) {
    showMessage(message, err.message, 'danger');
  }
  await loadSlots();
  message.scrollIntoView({ block: 'nearest' });
}

function setDate(value) {
  const day = value && value >= todayISO() ? value : todayISO();
  state.date = day;
  dateInput.value = day;
  document.getElementById('prev-day').disabled = day <= todayISO();
  document.getElementById('date-label').textContent = day === todayISO() ? 'Today' : day === addDays(todayISO(), 1) ? 'Tomorrow' : formatDate(day, { weekday: 'long' });
  loadSlots();
}

async function init() {
  [state.rooms, state.branches, state.user] = await Promise.all([getRooms(), getBranches(), getSession().catch(() => null)]);
  document.getElementById('booking-steps').hidden = !state.rooms.length;
  if (!state.rooms.length) {
    document.getElementById('rooms').innerHTML = '<p class="empty">No study rooms have been added yet.</p>';
    return;
  }
  if (state.rooms.length === 1) state.roomId = state.rooms[0].id;
  renderRooms();

  document.getElementById('rooms').addEventListener('change', (event) => {
    state.roomId = event.target.value;
    loadSlots();
  });
  slotsBox.addEventListener('click', (event) => {
    const button = event.target.closest('.slot--open');
    if (!button) return;
    state.slot = button.dataset.time;
    renderSlots();
    renderConfirm();
  });
  dateInput.min = todayISO();
  dateInput.addEventListener('change', () => setDate(dateInput.value));
  document.getElementById('prev-day').addEventListener('click', () => setDate(addDays(state.date, -1)));
  document.getElementById('next-day').addEventListener('click', () => setDate(addDays(state.date, 1)));
  setDate(todayISO());
}

init();

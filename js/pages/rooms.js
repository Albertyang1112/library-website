import { getRooms, getRoomSlots, bookRoom, getBranches } from '../api.js';
import { escapeHTML, todayISO, formatTime, showMessage } from '../utils.js';

const message = document.getElementById('action-message');

async function init() {
  const rooms = await getRooms();

  document.getElementById('booking-steps').hidden = !rooms.length;
  if (!rooms.length) {
    document.getElementById('rooms').innerHTML = '<p class="empty">No study rooms have been added yet.</p>';
    return;
  }

  document.getElementById('rooms').innerHTML = `<ul>${rooms
    .map(
      (room) =>
        `<li>${escapeHTML(room.name)}: up to ${room.capacity} ${room.capacity === 1 ? 'person' : 'people'}` +
        `${room.features.length ? ` (${room.features.map(escapeHTML).join(', ')})` : ''}</li>`
    )
    .join('')}</ul>`;

  const dateInput = document.getElementById('date');
  dateInput.min = todayISO();
  dateInput.value = todayISO();
}

init();

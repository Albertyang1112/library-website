export const RULES = {
  loanDays: 21,
  renewDays: 14,
  maxRenewals: 1,
  holdPickupDays: 3,
};

const NO_SERVER = "The library server isn't running. Start it with: python run.py";

export async function call(method, path, body) {
  let res;
  let data;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    data = await res.json();
  } catch {
    throw new Error(NO_SERVER);
  }
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong.'), { status: res.status });
  return data;
}

async function loadJSON(name) {
  const res = await fetch(`data/${name}.json`).catch(() => null);
  if (!res?.ok) throw new Error(NO_SERVER);
  return res.json();
}

const id = encodeURIComponent;

export const getBooks = () => call('GET', '/books');

export async function getBook(bookId) {
  try {
    return await call('GET', `/books/${id(bookId)}`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

export const getMyBooks = () => call('GET', '/me/books');

export const updateNotificationSettings = (changes) => call('PATCH', '/me/notifications', changes);

export const checkOut = (bookId) => call('POST', '/loans', { bookId });

export const placeHold = (bookId, branchId = null) => call('POST', '/holds', { bookId, branchId });

export const cancelHold = (bookId) => call('DELETE', `/holds/${id(bookId)}`);

export const renew = (bookId) => call('POST', `/loans/${id(bookId)}/renew`);

export const requestExtension = (bookId, reason = '') => call('POST', `/loans/${id(bookId)}/extension`, { reason });

export const getRooms = async () => (await loadJSON('rooms')).rooms;

export const getRoomSlots = (roomId, date) => call('GET', `/rooms/${id(roomId)}/slots?date=${id(date)}`);

export const bookRoom = (roomId, date, slot) => call('POST', '/bookings', { roomId, date, slot });

export const cancelBooking = (bookingId) => call('DELETE', `/bookings/${id(bookingId)}`);

export const getBranches = () => loadJSON('branches');


export const addBook = (book) => call('POST', '/admin/books', book);
export const editBook = (bookId, book) => call('PUT', `/admin/books/${id(bookId)}`, book);
export const deleteBook = (bookId) => call('DELETE', `/admin/books/${id(bookId)}`);
export const getUsers = () => call('GET', '/admin/users');
export const addUser = (user) => call('POST', '/admin/users', user);
export const editUser = (userId, changes) => call('PATCH', `/admin/users/${id(userId)}`, changes);
export const getOpenLoans = () => call('GET', '/admin/loans');
export const returnLoan = (loanId) => call('POST', `/admin/loans/${id(loanId)}/return`);
export const decideExtension = (loanId, approve) => call('POST', `/admin/loans/${id(loanId)}/extension`, { approve });
export const requestReturn = (bookId) => call('POST', `/loans/${id(bookId)}/return`);
export const cancelReturn = (bookId) => call('DELETE', `/loans/${id(bookId)}/return`);
export const rejectReturn = (loanId) => call('POST', `/admin/loans/${id(loanId)}/not-received`);
export const getWaitlist = (bookId) => call('GET', `/admin/books/${id(bookId)}/waitlist`);

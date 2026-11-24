import { call } from './api.js';

let session = null;

export function getSession() {
  session ??= call('GET', '/me').then((data) => data.user);
  return session;
}

export const signIn = (email, password) => call('POST', '/auth/signin', { email, password });
export const signUp = (name, email, password) => call('POST', '/auth/signup', { name, email, password });
export const signOut = () => call('POST', '/auth/signout');
export const changePassword = (current, next) => call('POST', '/me/password', { current, new: next });

export const googleReady = async () => (await call('GET', '/auth/options')).google;
export const googleSignInUrl = (next) => `/api/auth/google/start?next=${encodeURIComponent(next)}`;

export function safeNext(next) {
  const ok = /^[a-z-]+\.html(\?[^#\s]*)?$/.test(next ?? '') && !next.startsWith('signin.html');
  return ok ? next : 'index.html';
}

export function signInLink() {
  const page = location.pathname.split('/').pop() || 'index.html';
  return page === 'signin.html' ? 'signin.html' : `signin.html?next=${encodeURIComponent(page + location.search)}`;
}

// A fixture page signs in the way the web is after a real sign-in: storage holds only the
// mark that names the sign-in, and the access token sits in this page's memory. Nothing is
// sent anywhere, and no refresh token exists: the real one is an HttpOnly cookie.
import { setTokens } from '../../src/api/client.js';

export function signInFixture(userId, { access = null, minutes = 60 } = {}) {
  const expires = Math.floor(Date.now() / 1000) + minutes * 60;
  const token = access || `fixture.${btoa(JSON.stringify({ user_id: userId, exp: expires }))}.fixture`;
  setTokens(token, null, null, false, { expires_at: expires, idle_seconds: 0 });
  return token;
}

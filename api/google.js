import { OAuth2Client } from 'google-auth-library';
import { fail } from './store.js';

export function googleVerifier(audience) {
  const client = new OAuth2Client(audience);
  return async credential => {
    try {
      const ticket = await client.verifyIdToken({idToken: credential, audience});
      return ticket.getPayload();
    } catch {
      fail(401, 'Google 憑證無效');
    }
  };
}

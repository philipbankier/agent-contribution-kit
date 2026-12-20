import { login, num } from './errors.js';
import type { User } from './types.js';

/** Use public GitHub identity only; never the account's profile or primary email. */
export function noReplyIdentity(user: User): { name: string; email: string } {
  const name = login(user.login), id = num(user.id);
  return { name, email: `${id}+${name}@users.noreply.github.com` };
}

// @ts-nocheck
// The heads-up email an admin sends from their own address before Time Off invites go out (owner, 2026-12-28). The app
// never sends it: Copy emails and Communications > Settings show it with Copy buttons. The name and address come from the
// saved invite contact, so neither is written here.
export const HEADS_UP_SUBJECT = 'Watch for an email from Time Off';
export const MAX_HEADS_UP = 3000;
export function defaultHeadsUp({ name = '', email = '' } = {}) {
  return `Hi everyone,

Starting January 1, we're using a new system called Time Off to track planned vacations, and to manage and request PTO and holidays.

Between now and the next couple of days, look for an email from Time Off with the subject "Your Time Off sign-in link". It's real, so please open it and sign in. It's going to the email address on file for you in LifeLenz.

If you don't see it, check your spam or junk folder before reaching out. If you never receive it, ${email ? `contact me at ${email}` : 'reply to this email'}.

Thank you${name ? `,\n${name}` : '!'}`;
}

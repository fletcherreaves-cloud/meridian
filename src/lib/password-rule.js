// @ts-nocheck
// The one password rule (owner, 2026-12-30): at least 8 characters with at least one letter and one number, nothing else.
// Reusing a password is allowed. The sign-in service is set to the same rule (Supabase Auth: password_min_length 8,
// password_required_characters letters + digits, leaked-password check off), so change both together.
export const PASSWORD_RULE = 'Use at least 8 characters, with at least one letter and one number.';
export function passwordProblem(p) {
  const s = String(p || '');
  return s.length >= 8 && /[A-Za-z]/.test(s) && /[0-9]/.test(s) ? null : PASSWORD_RULE;
}

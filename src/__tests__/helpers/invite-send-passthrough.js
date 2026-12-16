// @ts-nocheck
// Test double for src/lib/invite-send.js: the existing invite-flow tests assert on the fake supabase client's own
// auth.signInWithOtp, so this delegates to it with the SAME arguments the pre-2026-12-16 call sites passed. The real
// sendInviteLink (server-side account creation, then a shouldCreateUser:false link) has its own test file.
export async function sendInviteLink(supabase, email, { redirectTo, name } = {}) {
  return supabase.auth.signInWithOtp({
    email, options: { emailRedirectTo: redirectTo, data: name ? { name } : undefined },
  });
}

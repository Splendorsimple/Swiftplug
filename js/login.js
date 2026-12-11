import { supabase } from './supabaseClient.js'
import { renderNavbar } from './nav.js'
renderNavbar()

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const errorEl = document.getElementById('login-error')
  const btn = document.getElementById('login-btn')
  errorEl.classList.add('hidden')
  btn.disabled = true; btn.textContent = 'Signing in...'

  const { error } = await supabase.auth.signInWithPassword({
    email: document.getElementById('email').value,
    password: document.getElementById('password').value
  })

  if (error) {
    errorEl.textContent = error.message
    errorEl.classList.remove('hidden')
    btn.disabled = false; btn.textContent = 'Sign in'
  } else {
    await applyPendingPin(document.getElementById('email').value)
    window.location.href = 'dashboard.html'
  }
})

// If they chose a wallet PIN at signup, it was only stashed in this browser
// (no session existed yet to save it). Apply it now that they're signed in,
// but only if they don't already have one set (e.g. from Profile).
async function applyPendingPin(typedEmail) {
  try {
    const raw = sessionStorage.getItem('sp-pending-pin')
    if (!raw) return
    sessionStorage.removeItem('sp-pending-pin')
    const pending = JSON.parse(raw)
    if (!pending?.email || !pending?.pin) return
    if (pending.email.trim().toLowerCase() !== typedEmail.trim().toLowerCase()) return
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    const { data: hasPin } = await supabase.rpc('has_wallet_pin', { uid: session.user.id })
    if (!hasPin) await supabase.rpc('set_wallet_pin', { uid: session.user.id, pin: pending.pin })
  } catch (_e) { /* best-effort only — they can still set it from Profile > Security */ }
}

document.getElementById('google-btn').addEventListener('click', async () => {
  await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/dashboard.html` }
  })
})

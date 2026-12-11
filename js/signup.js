import { supabase } from './supabaseClient.js'
import { renderNavbar } from './nav.js'
renderNavbar()

;['pin1', 'pin2'].forEach(id => document.getElementById(id).addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4)
}))

document.getElementById('signup-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const errorEl = document.getElementById('signup-error')
  const btn = document.getElementById('signup-btn')
  errorEl.classList.add('hidden')

  if (!document.getElementById('agree').checked) {
    errorEl.textContent = 'You must accept the Terms of Service to continue.'
    errorEl.classList.remove('hidden')
    return
  }

  const pin1 = document.getElementById('pin1').value
  const pin2 = document.getElementById('pin2').value
  if (!/^[0-9]{4}$/.test(pin1)) {
    errorEl.textContent = 'Choose a 4-digit wallet PIN.'
    errorEl.classList.remove('hidden')
    return
  }
  if (pin1 !== pin2) {
    errorEl.textContent = 'The two PINs do not match.'
    errorEl.classList.remove('hidden')
    return
  }

  btn.disabled = true; btn.textContent = 'Creating account...'
  const email = document.getElementById('email').value

  const { error } = await supabase.auth.signUp({
    email,
    password: document.getElementById('password').value
  })

  if (error) {
    errorEl.textContent = error.message
    errorEl.classList.remove('hidden')
    btn.disabled = false; btn.textContent = 'Create account'
  } else {
    // There's no signed-in session yet (email confirmation is required first),
    // so the PIN can't be saved to the database until they actually log in.
    // Stashed here just long enough for login.js to set it right after their
    // first sign-in, on this same device. If they confirm on another device,
    // they'll be prompted to set it from Profile > Security instead.
    try { sessionStorage.setItem('sp-pending-pin', JSON.stringify({ email, pin: pin1 })) } catch (_e) { /* ignore */ }
    document.getElementById('signup-form-wrap').classList.add('hidden')
    document.getElementById('signup-done').classList.remove('hidden')
    document.getElementById('sent-email').textContent = email
  }
})

document.getElementById('google-btn').addEventListener('click', async () => {
  await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/dashboard.html` }
  })
})

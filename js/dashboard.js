import { supabase } from './supabaseClient.js'
import { requireAuth } from './authGuards.js'
import { renderNavbar } from './nav.js'
import { fmt, CURRENCY_CODE } from './currency.js'
import { attachCountryAutocomplete } from './countryAutocomplete.js'
import { getApplicableDiscount, applyDiscount } from './discounts.js'
import { createNumberCard } from './numberCard.js'
import { SUPABASE_URL, PAYSTACK_PUBLIC_KEY } from './config.js'
import { sortServices, fillIcon } from './serviceMeta.js'

// Wallet page balance card (shares the hide-balance setting with the header and home page)
let walletBal = '\u20A6 \u2026'
const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'
const EYEOFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A9.5 9.5 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6C3.6 8.5 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4-.9"/></svg>'
let walletRows = []
let walletFilter = 'all'

const session = await requireAuth()
if (session) {
  renderNavbar()
  initSectionNav()
  initGetANumber()
  initMyNumbers()
  initWallet()
  loadSidebarBalance()
}

// ---------------- Section switching ----------------
function initSectionNav() {
  document.getElementById('dash-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-section]')
    if (!btn) return
    document.querySelectorAll('#dash-nav button').forEach(b => b.classList.toggle('active', b === btn))
    ;['get', 'mine', 'wallet'].forEach(s => document.getElementById(`section-${s}`).classList.toggle('hidden', s !== btn.dataset.section))
    document.getElementById('wallet-summary-card').style.display = 'block'
    if (btn.dataset.section === 'mine') loadMyNumbers()
    if (btn.dataset.section === 'wallet') loadHistory().then(() => { if (location.hash === '#history') document.getElementById('history')?.scrollIntoView() })
  })
  document.getElementById('add-funds-link').addEventListener('click', () => document.querySelector('[data-section="wallet"]').click())
}

async function loadSidebarBalance() {
  const { data: profile } = await supabase.from('profiles').select('wallet_balance').eq('id', session.user.id).single()
  document.getElementById('sidebar-balance').textContent = fmt(profile?.wallet_balance)
  walletBal = fmt(profile?.wallet_balance)
  paintWalletBal()
}

function paintWalletBal() {
  let hide = false
  try { hide = localStorage.getItem('sp-hide-bal') === '1' } catch (_e) { /* ignore */ }
  const a = document.getElementById('wl-balance'), e = document.getElementById('wl-eye')
  if (a) a.textContent = hide ? '\u20A6 \u2022 \u2022 \u2022 \u2022 \u2022' : walletBal
  if (e) e.innerHTML = hide ? EYEOFF : EYE
}

// ================================================================
// GET A NUMBER
// ================================================================
function initGetANumber() {
  let kind = 'disposable'
  document.getElementById('kind-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-kind]')
    if (!btn) return
    kind = btn.dataset.kind
    document.querySelectorAll('#kind-toggle button').forEach(b => b.classList.toggle('active', b === btn))
    document.getElementById('disposable-flow').classList.toggle('hidden', kind !== 'disposable')
    document.getElementById('real-flow').classList.toggle('hidden', kind !== 'real')
  })

  initDisposableFlow()
  initRealFlow()
}

// ---------------- Disposable: "Buy a number" ----------------
// 1 country -> 2 service -> 3 server (drops down once both are chosen) -> quantity -> Buy.
let svcById = new Map()
let dCatalog = []
let dCountries = []
let bnCountry = null
let bnService = null
let dPricing = null
let dQty = 1
let dOptions = []
let pendingService = null

// Lights up the 1-2-3 progress tracker above a buy card: steps before the
// current one get a "done" check, the current one gets the active ring.
function setBnTrack(trackId, step) {
  const track = document.getElementById(trackId)
  if (!track) return
  track.querySelectorAll('.bn-track-step').forEach((el) => {
    const n = Number(el.dataset.step)
    el.classList.toggle('done', n < step)
    el.classList.toggle('active', n === step)
  })
}
let orderCards = []
let pickers = {}

const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
const MAGNIFIER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>'
const hide = (id, yes = true) => document.getElementById(id)?.classList.toggle('hidden', yes)
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const VERIFIED_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
const verifiedBadgeHtml = (ref) => `<span class="sp-verified-badge">${VERIFIED_ICON}Verified${ref ? ` &middot; Ref ${escHtml(ref.slice(-8))}` : ''}</span>`

// A searchable drop-down that opens inline under its button.
function createPicker(root, cfg) {
  root.innerHTML = `
    <button type="button" class="bn-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="bn-t-ic"></span><span class="bn-t-label"></span><span class="bn-t-right mono"></span><span class="bn-chev">${CHEV}</span>
    </button>
    <div class="bn-panel hidden">
      ${cfg.search === false ? '' : `<div class="bn-search">${MAGNIFIER}<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${cfg.searchPlaceholder || 'Search...'}" /></div>`}
      <div class="bn-list" role="listbox"></div>
    </div>`
  const trigger = root.querySelector('.bn-trigger'), panel = root.querySelector('.bn-panel'), list = root.querySelector('.bn-list')
  const input = root.querySelector('.bn-search input')
  const tIc = root.querySelector('.bn-t-ic'), tLabel = root.querySelector('.bn-t-label'), tRight = root.querySelector('.bn-t-right')
  let items = [], selected = null

  const fillLead = (box, it) => {
    box.textContent = ''
    if (it.service) { const ic = document.createElement('span'); ic.className = 'service-icon'; fillIcon(ic, it.service); box.appendChild(ic) }
    else if (it.leadHtml) box.innerHTML = it.leadHtml
    else if (it.lead) box.textContent = it.lead
  }
  function paintTrigger() {
    trigger.classList.toggle('has-value', !!selected)
    if (selected) { fillLead(tIc, selected); tLabel.textContent = selected.label; tRight.textContent = selected.right || '' }
    else { tIc.textContent = ''; const ph = cfg.icon; if (ph) tIc.innerHTML = ph; tLabel.textContent = cfg.placeholder; tRight.textContent = '' }
  }
  function paintList() {
    const q = (input?.value || '').trim().toLowerCase()
    const shown = items.filter(it => !q || it.name.toLowerCase().includes(q))
    list.textContent = ''
    if (!shown.length) { const e = document.createElement('div'); e.className = 'bn-empty'; e.textContent = q ? 'Nothing matches that.' : (cfg.empty || 'Nothing available.'); list.appendChild(e); return }
    shown.forEach(it => {
      const row = document.createElement('button')
      row.type = 'button'; row.className = 'bn-row' + (selected && selected.id === it.id ? ' sel' : ''); row.setAttribute('role', 'option')
      const lead = document.createElement('span'); lead.className = 'bn-lead'; fillLead(lead, it)
      const main = document.createElement('span'); main.className = 'bn-main'
      const b = document.createElement('b'); b.textContent = it.label; main.appendChild(b)
      if (it.sub) { const sm = document.createElement('small'); sm.textContent = it.sub; main.appendChild(sm) }
      const right = document.createElement('span'); right.className = 'bn-right mono'; right.textContent = it.right || ''
      row.append(lead, main, right)
      row.addEventListener('click', () => { selected = it; paintTrigger(); close(); cfg.onPick(it) })
      list.appendChild(row)
    })
  }
  function open(focus) {
    if (trigger.disabled) return
    Object.values(pickers).forEach(p => p !== api && p.close())
    panel.classList.remove('hidden'); trigger.setAttribute('aria-expanded', 'true')
    if (input) input.value = ''
    paintList()
    if (focus && input) input.focus()
  }
  function close() { panel.classList.add('hidden'); trigger.setAttribute('aria-expanded', 'false') }
  trigger.addEventListener('click', () => (panel.classList.contains('hidden') ? open(true) : close()))
  input?.addEventListener('input', paintList)
  const api = {
    setItems(v) { items = v; if (selected && !items.find(i => i.id === selected.id)) selected = null; paintTrigger(); if (!panel.classList.contains('hidden')) paintList() },
    select(it) { selected = it; paintTrigger() },
    clear() { selected = null; paintTrigger(); close() },
    disable(v) { trigger.disabled = !!v; if (v) close() },
    open, close, get selected() { return selected }
  }
  paintTrigger()
  return api
}

function countryItems() {
  const has = new Set(), stockBy = {}
  dCatalog.forEach(r => {
    if (pendingService && r.service_id !== pendingService) return
    has.add(r.country_id)
    if (r.stock != null) { const m = (stockBy[r.country_id] ||= {}); m[r.service_id] = Math.max(m[r.service_id] ?? 0, r.stock) }
  })
  return dCountries.filter(c => has.has(c.id)).sort((a, b) => a.name.localeCompare(b.name)).map(c => {
    const m = stockBy[c.id], total = m ? Object.values(m).reduce((a, b) => a + b, 0) : null
    return { id: c.id, name: c.name, label: c.name, lead: c.flag_emoji || '', right: total != null ? total.toLocaleString('en-NG') : '', country: c }
  })
}

function serviceItems() {
  const per = new Map()
  dCatalog.filter(r => r.country_id === bnCountry.id).forEach(r => {
    const e = per.get(r.service_id) || { min: Infinity, n: 0, stock: null }
    e.min = Math.min(e.min, Number(r.sell_price)); e.n++
    if (r.stock != null) e.stock = Math.max(e.stock ?? 0, r.stock)
    per.set(r.service_id, e)
  })
  const list = []
  per.forEach((e, id) => {
    const s = svcById.get(id); if (!s) return
    list.push({ id, name: s.name, label: s.name, service: s, sub: e.stock != null ? `${e.stock.toLocaleString('en-NG')} available` : '', right: (e.n > 1 ? 'from ' : '') + fmt(e.min) })
  })
  return sortServices(list, () => 1)
}

function serverItems() {
  return dOptions.map(o => ({
    id: o.id, row: o, name: o.server_name || `Server ${o.tier || 1}`, label: o.server_name || `Server ${o.tier || 1}`,
    leadHtml: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></svg>', sub: o.stock != null ? `${o.stock.toLocaleString('en-NG')} in stock` : '', right: fmt(o.sell_price)
  }))
}

function resetServer() {
  dPricing = null; dOptions = []; dQty = 1
  document.getElementById('dqty-value').textContent = '1'
  pickers.server?.clear(); pickers.server?.setItems([])
  hide('bn-server-wrap'); hide('bn-none'); hide('dqty-wrap'); hide('bn-another'); hide('bn-price-callout')
  document.getElementById('derror')?.classList.add('hidden')
}
function resetService() {
  bnService = null
  pickers.service?.clear(); hide('bn-clear-service')
  resetServer()
  setBnTrack('bn-track', bnCountry ? 2 : 1)
}
function resetAll() {
  bnCountry = null
  pickers.country?.clear(); hide('bn-clear-country')
  pickers.service?.setItems([]); pickers.service?.disable(true)
  resetService()
  setBnTrack('bn-track', 1)
}
function updatePending() {
  const el = document.getElementById('bn-pending')
  if (!pendingService || !svcById.get(pendingService)) { pendingService = null; el.classList.add('hidden'); return }
  el.innerHTML = ''
  el.append(`Showing countries that have ${svcById.get(pendingService).name}. `)
  const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Show all'
  b.style.cssText = 'background:none;border:none;padding:0;font:inherit;font-weight:700'
  b.addEventListener('click', () => { pendingService = null; updatePending(); pickers.country.setItems(countryItems()) })
  el.appendChild(b); el.classList.remove('hidden')
}

async function onCountryPick(it) {
  bnCountry = { id: it.id, name: it.label, flag: it.lead }
  resetService(); hide('bn-clear-country', false)
  pickers.service.setItems(serviceItems()); pickers.service.disable(false)
  const pre = pendingService && pickers.service && serviceItems().find(s => s.id === pendingService)
  if (pre) { pickers.service.select(pre); await onServicePick(pre) }
  else pickers.service.open(false)
}

async function onServicePick(it) {
  bnService = { id: it.id, name: it.label }
  pendingService = null; updatePending()
  hide('bn-clear-service', false); resetServerOnly()
  // fresh prices and stock for this country + service
  const { data } = await supabase.from('catalog').select('*')
    .eq('service_id', bnService.id).eq('country_id', bnCountry.id).eq('number_type', 'disposable').order('tier')
  dOptions = (data || []).filter(o => o.stock == null || o.stock > 0)
  if (!dOptions.length) { hide('bn-none', false); return }
  hide('bn-server-wrap', false)
  pickers.server.setItems(serverItems())
  hide('bn-another', dOptions.length < 2)
  if (dOptions.length === 1) { const only = serverItems()[0]; pickers.server.select(only); await onServerPick(only) }
  else pickers.server.open(false)   // the servers drop down for the buyer to choose
}
function resetServerOnly() { dPricing = null; dOptions = []; pickers.server?.clear(); hide('bn-server-wrap'); hide('bn-none'); hide('dqty-wrap'); hide('bn-another'); hide('bn-price-callout') }

async function onServerPick(it) {
  dPricing = it.row
  dQty = 1; document.getElementById('dqty-value').textContent = '1'
  document.getElementById('dmax-note').textContent = `max ${maxQtyFor(dPricing)} per purchase`
  hide('dqty-wrap', false)
  document.getElementById('bn-price-service').textContent = bnService?.name || 'this service'
  document.getElementById('bn-price-amt').textContent = fmt(dPricing.sell_price)
  hide('bn-price-callout', false)
  setBnTrack('bn-track', 3)
  await updateDisposableTotals()
}

async function initDisposableFlow() {
  const { data } = await supabase.from('services').select('*').eq('is_active', true)
  const { data: catalogRows } = await supabase.from('catalog').select('*').eq('number_type', 'disposable')
  const { data: countryRows } = await supabase.from('countries').select('id,name,flag_emoji')
  // Rows the provider has run out of (stock 0) are hidden. Unknown stock (null) still shows.
  dCatalog = (catalogRows || []).filter(r => r.stock == null || r.stock > 0)
  dCountries = countryRows || []
  svcById = new Map((data || []).map(s => [s.id, s]))

  pickers.country = createPicker(document.getElementById('bn-country'), {
    placeholder: 'Choose a country', searchPlaceholder: 'Search countries...', empty: 'No countries available yet.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    onPick: onCountryPick
  })
  pickers.service = createPicker(document.getElementById('bn-service'), {
    placeholder: 'Select a service', searchPlaceholder: 'Search services...', empty: 'No services for this country yet.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
    onPick: onServicePick
  })
  pickers.server = createPicker(document.getElementById('bn-server'), {
    placeholder: 'Choose a server', search: false, empty: 'No servers available.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></svg>',
    onPick: onServerPick
  })
  pickers.country.setItems(countryItems())
  pickers.service.disable(true)

  const qp = new URLSearchParams(location.search)
  if (qp.get('kind') === 'real') document.querySelector('#kind-toggle button[data-kind="real"]')?.click()
  const sec = qp.get('section')
  if (sec) document.querySelector(`#dash-nav button[data-section="${CSS.escape(sec)}"]`)?.click()
  const want = qp.get('service')
  if (want && svcById.has(want)) { pendingService = want; updatePending(); pickers.country.setItems(countryItems()) }

  document.getElementById('bn-clear-country').addEventListener('click', resetAll)
  document.getElementById('bn-clear-service').addEventListener('click', () => { resetService(); pickers.service.open(false) })
  document.getElementById('bn-reset').addEventListener('click', () => { pendingService = null; updatePending(); resetAll(); pickers.country.setItems(countryItems()) })
  document.getElementById('bn-another').addEventListener('click', () => { pickers.server.open(false); document.getElementById('bn-server').scrollIntoView({ behavior: 'smooth', block: 'center' }) })
  document.getElementById('dqty-minus').addEventListener('click', () => setDQty(dQty - 1))
  document.getElementById('dqty-plus').addEventListener('click', () => setDQty(dQty + 1))
  document.getElementById('dbuy-btn').addEventListener('click', buyDisposable)
  document.getElementById('orders-refresh').addEventListener('click', loadOrders)
  document.getElementById('to-history').addEventListener('click', () => document.querySelector('[data-section="wallet"]').click())
  loadOrders()
}

// Active orders: your live one-time numbers, with timer, code, copy and cancel.
async function loadOrders() {
  orderCards.forEach(c => c._cleanup && c._cleanup()); orderCards = []
  const list = document.getElementById('orders-list')
  let { data, error } = await supabase.from('numbers').select('*, pricing(services(name), countries(name))')
    .eq('status', 'active').eq('number_type', 'disposable').order('created_at', { ascending: false })
  if (error) ({ data } = await supabase.from('numbers').select('*').eq('status', 'active').eq('number_type', 'disposable').order('created_at', { ascending: false }))
  list.textContent = ''
  hide('orders-empty', !!(data && data.length))
  ;(data || []).forEach(n => {
    const nm = n.pricing?.services?.name, cn = n.pricing?.countries?.name
    const label = [nm, cn, n.price_paid != null ? fmt(n.price_paid) : ''].filter(Boolean).join(' · ')
    const card = createNumberCard(n, () => setTimeout(() => { loadOrders(); loadSidebarBalance() }, 0), { label })
    orderCards.push(card); list.appendChild(card)
  })
}

function maxQtyFor(p) {
  const cap = p?.max_quantity_per_purchase || 10
  return p?.stock != null ? Math.max(1, Math.min(cap, p.stock)) : cap
}

function setDQty(v) {
  const max = maxQtyFor(dPricing)
  dQty = Math.min(max, Math.max(1, v))
  document.getElementById('dqty-value').textContent = dQty
  updateDisposableTotals()
}

async function updateDisposableTotals() {
  if (!dPricing) return
  const subtotal = dPricing.sell_price * dQty
  const discount = await getApplicableDiscount(dQty, 'disposable')
  const total = discount ? applyDiscount(subtotal, discount) : subtotal
  document.getElementById('dsubtotal').textContent = fmt(subtotal)
  document.getElementById('dtotal').textContent = fmt(total)
  const row = document.getElementById('ddiscount-row')
  if (discount) { row.classList.remove('hidden'); document.getElementById('ddiscount-amt').textContent = `-${fmt(subtotal - total)}` }
  else row.classList.add('hidden')
}

// Shows a purchase error. When the problem is a low balance, adds an "Add funds" button that jumps to the wallet.
function showBuyError(errorEl, err) {
  errorEl.textContent = err.message || 'Purchase failed'
  if (err.status === 402 || /insufficient/i.test(err.message || '')) {
    errorEl.append(' ')
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = 'Add funds'
    b.style.cssText = 'background:none;border:none;padding:0;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;color:inherit'
    b.addEventListener('click', () => document.querySelector('[data-section="wallet"]').click())
    errorEl.appendChild(b)
  }
  errorEl.classList.remove('hidden')
}

async function buyDisposable() {
  const errorEl = document.getElementById('derror')
  const btn = document.getElementById('dbuy-btn')
  errorEl.classList.add('hidden')
  if (!dPricing) { errorEl.textContent = 'Choose a server first.'; errorEl.classList.remove('hidden'); return }
  btn.disabled = true; btn.querySelector('.bn-buybtn-label').textContent = 'Reserving number...'
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`${SUPABASE_URL}/functions/v1/purchase-disposable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ pricing_id: dPricing.id, quantity: dQty })
    })
    const result = await res.json()
    if (!res.ok) { const e = new Error(result.error || 'Purchase failed'); e.status = res.status; throw e }

    await loadSidebarBalance()
    // The new number(s) appear under "Active orders" with timer, code, copy and cancel.
    const list = document.getElementById('orders-list')
    const label = [bnService?.name, bnCountry?.name, fmt(dPricing.sell_price)].filter(Boolean).join(' · ')
    ;(result.numbers || []).forEach(n => {
      const card = createNumberCard(n, () => setTimeout(() => { loadOrders(); loadSidebarBalance() }, 0), { label })
      orderCards.push(card)
      list.prepend(card)
    })
    hide('orders-empty')
    document.getElementById('orders-card').scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch (err) {
    showBuyError(errorEl, err)
  } finally {
    btn.disabled = false; btn.querySelector('.bn-buybtn-label').textContent = 'Buy number'
  }
}

// ---------------- Real numbers ----------------
let rCountry = null
let rPlans = []
let rAll = []
let rSelectedPlan = null
let rQty = 1

async function initRealFlow() {
  const { data: rows } = await supabase.from('catalog').select('*').eq('number_type', 'real')
  const { data: cs } = await supabase.from('countries').select('id,name,flag_emoji')
  rAll = rows || []
  const has = new Set(rAll.map(r => r.country_id))
  const items = (cs || []).filter(c => has.has(c.id)).sort((a, b) => a.name.localeCompare(b.name))
    .map(c => ({ id: c.id, name: c.name, label: c.name, lead: c.flag_emoji || '', country: c }))
  pickers.rcountry = createPicker(document.getElementById('rn-country'), {
    placeholder: 'Choose a country', searchPlaceholder: 'Search countries...', empty: 'No countries available yet.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    onPick: (it) => { rCountry = it.country; loadRealPlans(); setBnTrack('bn-track-real', 2) }
  })
  pickers.rplan = createPicker(document.getElementById('rn-plan'), {
    placeholder: 'Choose a plan', search: false, empty: 'No plans available.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
    onPick: (it) => { rSelectedPlan = it.row; rQty = 1; document.getElementById('rqty-value').textContent = '1'; document.getElementById('rqty-wrap').classList.remove('hidden'); updateRealTotals(); setBnTrack('bn-track-real', 3) }
  })
  pickers.rcountry.setItems(items)
  document.getElementById('rqty-minus').addEventListener('click', () => setRQty(rQty - 1))
  document.getElementById('rqty-plus').addEventListener('click', () => setRQty(rQty + 1))
  document.getElementById('rbuy-btn').addEventListener('click', buyReal)
}

function loadRealPlans() {
  rPlans = rAll.filter(r => r.country_id === rCountry.id)
  rSelectedPlan = null
  document.getElementById('rqty-wrap').classList.add('hidden')
  pickers.rplan.clear()
  pickers.rplan.setItems(rPlans.map(p => ({ id: p.id, row: p, name: String(p.plan_duration), label: String(p.plan_duration), leadHtml: '<svg viewBox="0 0 24 24" aria-hidden="true" class="bn-ph"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>', right: fmt(p.sell_price) })))
  document.getElementById('rn-plan-wrap').classList.toggle('hidden', !rPlans.length)
  document.getElementById('rn-none').classList.toggle('hidden', !!rPlans.length)
  if (rPlans.length) pickers.rplan.open(false)
}

function setRQty(v) {
  const max = rSelectedPlan?.max_quantity_per_purchase || 10
  rQty = Math.min(max, Math.max(1, v))
  document.getElementById('rqty-value').textContent = rQty
  updateRealTotals()
}

async function updateRealTotals() {
  if (!rSelectedPlan) return
  const subtotal = rSelectedPlan.sell_price * rQty
  const discount = await getApplicableDiscount(rQty, 'real')
  const total = discount ? applyDiscount(subtotal, discount) : subtotal
  document.getElementById('rsubtotal').textContent = fmt(subtotal)
  document.getElementById('rtotal').textContent = fmt(total)
  const row = document.getElementById('rdiscount-row')
  if (discount) { row.classList.remove('hidden'); document.getElementById('rdiscount-amt').textContent = `-${fmt(subtotal - total)}` }
  else row.classList.add('hidden')
}

async function buyReal() {
  const errorEl = document.getElementById('rerror')
  const btn = document.getElementById('rbuy-btn')
  errorEl.classList.add('hidden')
  btn.disabled = true; btn.querySelector('.bn-buybtn-label').textContent = 'Provisioning...'
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`${SUPABASE_URL}/functions/v1/purchase-real`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ pricing_id: rSelectedPlan.id, quantity: rQty })
    })
    const result = await res.json()
    if (!res.ok) { const e = new Error(result.error || 'Purchase failed'); e.status = res.status; throw e }
    await loadSidebarBalance()
    document.querySelector('[data-section="mine"]').click()
  } catch (err) {
    showBuyError(errorEl, err)
  } finally {
    btn.disabled = false; btn.querySelector('.bn-buybtn-label').textContent = 'Buy'
  }
}

// ================================================================
// MY NUMBERS
// ================================================================
let activeCards = []
function initMyNumbers() {}

async function loadMyNumbers() {
  activeCards.forEach(el => el._cleanup && el._cleanup())
  activeCards = []
  const { data } = await supabase.from('numbers').select('*').eq('status', 'active').order('created_at', { ascending: false })
  const list = document.getElementById('my-numbers-list')
  const emptyMsg = document.getElementById('no-numbers-msg')
  list.innerHTML = ''
  if (!data || !data.length) { emptyMsg.classList.remove('hidden'); return }
  emptyMsg.classList.add('hidden')
  data.forEach(n => {
    const card = createNumberCard(n, loadMyNumbers)
    activeCards.push(card)
    list.appendChild(card)
  })
}

// ================================================================
// WALLET
// ================================================================
function initWallet() {
  const presets = [500, 1000, 5000, 10000]
  document.getElementById('amount-presets').innerHTML = presets.map(v => `<button class="btn-secondary" data-v="${v}">${fmt(v)}</button>`).join('')
  document.getElementById('amount-presets').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-v]')
    if (!btn) return
    document.getElementById('topup-amount').value = btn.dataset.v
    updatePayBtnLabel()
  })
  document.getElementById('topup-amount').addEventListener('input', updatePayBtnLabel)
  document.getElementById('pay-btn').addEventListener('click', startTopUp)
  document.getElementById('wl-scroll').addEventListener('click', () => {
    document.getElementById('wl-topup').scrollIntoView({ behavior: 'smooth', block: 'start' })
    document.getElementById('topup-amount').focus({ preventScroll: true })
  })
  document.getElementById('wl-eye').addEventListener('click', () => {
    let hide = false
    try { hide = localStorage.getItem('sp-hide-bal') === '1' } catch (_e) { /* ignore */ }
    try { localStorage.setItem('sp-hide-bal', hide ? '0' : '1') } catch (_e) { /* ignore */ }
    paintWalletBal(); window.dispatchEvent(new Event('sp-bal-change'))
  })
  window.addEventListener('sp-bal-change', paintWalletBal)
  document.getElementById('wl-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]'); if (!b) return
    walletFilter = b.dataset.f
    document.querySelectorAll('#wl-tabs button').forEach(x => x.classList.toggle('active', x === b))
    drawHistory()
  })
  paintWalletBal()
}

function updatePayBtnLabel() {
  const amt = Number(document.getElementById('topup-amount').value || 0)
  document.getElementById('pay-btn').textContent = `Pay ${fmt(amt)}`
}

// Requires the wallet PIN before a top-up is allowed to proceed.
// If no PIN has been set yet, sends them to Profile > Security to set one first.
async function startTopUp() {
  const msg = document.getElementById('topup-msg')
  msg.textContent = ''

  const { data: hasPin, error: hasPinErr } = await supabase.rpc('has_wallet_pin', { uid: session.user.id })
  if (hasPinErr) { msg.textContent = 'Could not check your wallet PIN. Try again.'; return }

  if (!hasPin) {
    const goToProfile = window.spUI
      ? await window.spUI.confirm(
          'Set a 4-digit wallet PIN in your profile before adding money. This keeps your wallet safe.',
          { title: 'Set a wallet PIN first', confirmText: 'Go to Profile', cancelText: 'Not now' }
        )
      : window.confirm('Set a wallet PIN in your profile before adding money. Go there now?')
    if (goToProfile) window.location.href = 'profile.html?tab=security'
    return
  }

  const verifyPin = async (pin) => {
    const { data, error } = await supabase.rpc('verify_wallet_pin', { uid: session.user.id, pin })
    if (error) return { ok: false, error: pinErrorMessage(error) }
    return data === true ? { ok: true } : { ok: false, error: 'Wrong PIN. Try again.' }
  }

  let verified = false
  if (window.spUI) {
    verified = await window.spUI.pin({
      title: 'Enter your wallet PIN',
      message: 'Confirm this top-up with your 4-digit PIN.',
      verify: verifyPin
    })
  } else {
    // Fallback if the popup system somehow hasn't loaded — still never skips the PIN check.
    for (let tries = 0; tries < 3 && !verified; tries++) {
      const pin = window.prompt('Enter your 4-digit wallet PIN to confirm this top-up:')
      if (pin === null) break
      const result = await verifyPin(pin)
      if (result.ok) verified = true
      else window.alert(result.error)
    }
  }
  if (verified) payWithPaystack()
}

function pinErrorMessage(error) {
  const m = String(error?.message || '')
  if (m.includes('locked')) return 'Too many wrong tries. Try again in a few minutes.'
  if (m.includes('no_pin_set')) return 'No PIN set yet. Go to Profile to set one.'
  return 'Could not check your PIN. Try again.'
}

function payWithPaystack() {
  const amount = Math.round(Number(document.getElementById('topup-amount').value || 0))
  const msg = document.getElementById('topup-msg')
  if (!Number.isFinite(amount) || amount < 100) { msg.textContent = 'Enter an amount of at least ' + fmt(100) + '.'; return }
  if (amount > 1000000) { msg.textContent = 'That amount is too large for one top-up.'; return }
  msg.textContent = ''
  if (!window.PaystackPop) { msg.textContent = 'Payment system still loading, try again in a moment.'; return }

  const handler = window.PaystackPop.setup({
    key: PAYSTACK_PUBLIC_KEY,
    email: session.user.email,
    amount: amount * 100,
    currency: CURRENCY_CODE,
    callback: (response) => verifyPayment(response.reference),
    onClose: () => {}
  })
  handler.openIframe()
}

async function verifyPayment(reference) {
  const msg = document.getElementById('topup-msg')
  msg.textContent = 'Verifying payment...'
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`${SUPABASE_URL}/functions/v1/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ reference })
    })
    const result = await res.json()
    if (!res.ok || !result.ok) throw new Error(result.error || 'Verification failed')
    await loadSidebarBalance()
    await loadHistory()
    msg.classList.add('sp-verified-wrap')
    msg.innerHTML = `<span>Wallet topped up with ${fmt(result.credited)}!</span>${verifiedBadgeHtml(reference)}`
  } catch (err) {
    msg.classList.remove('sp-verified-wrap')
    msg.textContent = (err.message || 'Verification failed') + ' If you were charged, your wallet will update shortly. If it does not, contact Support with your payment receipt.'
  }
}

async function loadHistory() {
  const { data } = await supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false }).limit(1000)
  walletRows = data || []
  const inSum = walletRows.filter(t => Number(t.amount) > 0 && t.type === 'topup').reduce((x, t) => x + Number(t.amount), 0)
  const outSum = walletRows.filter(t => t.type === 'purchase' || t.type === 'renewal').reduce((x, t) => x + Number(t.amount), 0)
  document.getElementById('wl-in').textContent = fmt(inSum)
  document.getElementById('wl-out').textContent = fmt(Math.abs(Math.min(0, outSum)))
  drawHistory()
}
function drawHistory() {
  const box = document.getElementById('wallet-history')
  const emptyMsg = document.getElementById('no-tx-msg')
  const data = walletRows.filter(t => walletFilter === 'all' || (walletFilter === 'in' ? Number(t.amount) >= 0 : Number(t.amount) < 0)).slice(0, 40)
  if (!data.length) {
    box.innerHTML = ''
    emptyMsg.textContent = walletRows.length ? 'Nothing here yet.' : 'No transactions yet.'
    emptyMsg.classList.remove('hidden'); return
  }
  emptyMsg.classList.add('hidden')
  const escH = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
  const IC = {
    in: '<path d="M12 4v12M6 11l6 6 6-6"/><path d="M5 20h14"/>',
    out: '<rect x="7" y="2" width="10" height="20" rx="3"/><path d="M11 18h2"/>',
    refund: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'
  }
  const kindOf = (t) => {
    const s = `${t.type || ''} ${t.note || ''}`.toLowerCase()
    if (/refund|cancel/.test(s)) return 'refund'
    return Number(t.amount) >= 0 ? 'in' : 'out'
  }
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const dayLabel = (d) => {
    const x = new Date(d); x.setHours(0, 0, 0, 0)
    const diff = Math.round((today - x) / 86400000)
    if (diff === 0) return 'Today'
    if (diff === 1) return 'Yesterday'
    return x.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: x.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
  }
  let lastDay = '', html = ''
  data.forEach(t => {
    const dl = dayLabel(t.created_at)
    if (dl !== lastDay) { html += `<div class="wh-day">${escH(dl)}</div>`; lastDay = dl }
    const k = kindOf(t), pos = Number(t.amount) >= 0
    const time = new Date(t.created_at).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })
    html += `<div class="wh-row"><span class="wh-ic ${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg></span>
      <div class="wh-main"><b>${escH(t.note || t.type || '')}</b><small>${escH(time)}</small>${t.type === 'topup' && t.reference ? verifiedBadgeHtml(t.reference).replace('sp-verified-badge', 'sp-verified-badge sp-verified-mini') : ''}</div>
      <span class="wh-amt mono ${pos ? 'in' : 'neg'}">${pos ? '+' : '\u2212'}${fmt(Math.abs(t.amount))}</span></div>`
  })
  box.innerHTML = html
}

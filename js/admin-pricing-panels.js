// ============================================================
// Drop-in pricing panels for Real Numbers, Social Boost, and Logs/Accounts.
// Each is self-contained: one profit box + one round-to box + a live table of
// cost -> sell for everything in that category. Saving just updates the one
// settings row — the database trigger recomputes every price automatically,
// so there is nothing else to call.
//
// Uses the same conventions as your other admin files:
//   import { supabase } from './supabaseClient.js'
//   const $ = (sel) => document.querySelector(sel)
//   const esc = (v) => escape untrusted text before innerHTML
// Wire each render function to its own tab/section in admin.html, same as
// renderOverview()/renderServers()/etc. are wired today.
// ============================================================
import { supabase } from './supabaseClient.js'

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fmt = (n) => '₦' + Number(n || 0).toLocaleString()

// ---------------------------------------------------------------
// Shared panel builder: one settings row (profit + round_to) + a live table.
// `load()` returns { settings, rows } where rows = [{ name, cost, sell }]
// `save(profit, round_to)` updates the settings row (trigger does the rest)
// ---------------------------------------------------------------
async function renderSimplePricingPanel(containerEl, { title, load, save }) {
  containerEl.innerHTML = `<div class="admin-head"><h2>${esc(title)}</h2></div><p class="muted">Loading...</p>`
  let data
  try { data = await load() } catch (e) {
    containerEl.innerHTML = `<div class="admin-head"><h2>${esc(title)}</h2></div><p class="error-text">Could not load: ${esc(e.message)}</p>`
    return
  }
  const { settings, rows } = data

  containerEl.innerHTML = `
    <div class="admin-head"><h2>${esc(title)}</h2></div>
    <div class="card" style="padding:16px;margin-bottom:16px">
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-end">
        <div>
          <label class="muted" style="font-size:.8rem">Your profit (₦, added to every cost below)</label><br>
          <input id="pp-profit" type="number" step="1" value="${esc(settings.profit)}" style="width:160px" class="input">
        </div>
        <div>
          <label class="muted" style="font-size:.8rem">Round sell price up to nearest (₦)</label><br>
          <input id="pp-round" type="number" step="1" min="1" value="${esc(settings.round_to)}" style="width:160px" class="input">
        </div>
        <button id="pp-save" type="button" class="btn-primary">Save &amp; reprice everything</button>
        <span id="pp-msg" class="muted"></span>
      </div>
    </div>
    <div class="card" style="padding:0">
      <table class="admin-table" style="width:100%">
        <thead><tr><th style="text-align:left;padding:10px">Item</th><th style="text-align:right;padding:10px">Provider cost</th><th style="text-align:right;padding:10px">Your sell price</th></tr></thead>
        <tbody id="pp-rows">
          ${rows.length
            ? rows.map(r => `<tr><td style="padding:8px 10px">${esc(r.name)}</td><td style="text-align:right;padding:8px 10px" class="mono">${fmt(r.cost)}</td><td style="text-align:right;padding:8px 10px" class="mono">${fmt(r.sell)}</td></tr>`).join('')
            : `<tr><td colspan="3" class="muted" style="padding:12px">Nothing imported yet.</td></tr>`}
        </tbody>
      </table>
    </div>
  `

  containerEl.querySelector('#pp-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget
    const profit = Number(containerEl.querySelector('#pp-profit').value)
    const round_to = Math.max(1, Math.floor(Number(containerEl.querySelector('#pp-round').value)))
    const msg = containerEl.querySelector('#pp-msg')
    if (!(round_to >= 1)) { msg.textContent = 'Round-to must be 1 or more.'; msg.className = 'error-text'; return }
    btn.disabled = true; btn.textContent = 'Saving...'
    try {
      await save(profit, round_to)
      msg.textContent = 'Saved — every price above updated.'; msg.className = 'muted'
      await renderSimplePricingPanel(containerEl, { title, load, save }) // refresh the table with new sell prices
    } catch (err) {
      msg.textContent = err.message; msg.className = 'error-text'
      btn.disabled = false; btn.textContent = 'Save & reprice everything'
    }
  })
}

// ---------------- REAL NUMBERS ----------------
export async function renderRealNumbersPricing(containerEl) {
  await renderSimplePricingPanel(containerEl, {
    title: 'Real numbers — pricing',
    load: async () => {
      const [{ data: settings }, { data: rows }] = await Promise.all([
        supabase.from('real_number_settings').select('*').eq('id', 1).single(),
        supabase.from('pricing').select('buy_cost, sell_price, countries(name), services(name)').eq('number_type', 'real').order('buy_cost')
      ])
      return {
        settings: settings || { profit: 0, round_to: 50 },
        rows: (rows || []).map(r => ({ name: `${r.countries?.name || '—'} / ${r.services?.name || '—'}`, cost: r.buy_cost, sell: r.sell_price }))
      }
    },
    save: async (profit, round_to) => {
      const { error } = await supabase.from('real_number_settings').update({ profit, round_to }).eq('id', 1)
      if (error) throw new Error(error.message)
    }
  })
}

// ---------------- SOCIAL BOOST (SMM) ----------------
export async function renderSocialBoostPricing(containerEl) {
  await renderSimplePricingPanel(containerEl, {
    title: 'Social Boost — pricing',
    load: async () => {
      const [{ data: settings }, { data: rows }] = await Promise.all([
        supabase.from('smm_settings').select('*').eq('id', 1).single(),
        supabase.from('smm_services').select('name, cost_per_1000, sell_per_1000').eq('is_active', true).order('cost_per_1000')
      ])
      return {
        settings: settings || { profit: 0, round_to: 10 },
        rows: (rows || []).map(r => ({ name: r.name, cost: r.cost_per_1000, sell: r.sell_per_1000 }))
      }
    },
    save: async (profit, round_to) => {
      const { error } = await supabase.from('smm_settings').update({ profit, round_to }).eq('id', 1)
      if (error) throw new Error(error.message)
    }
  })
}

// ---------------- LOGS / ACCOUNTS ----------------
export async function renderLogsPricing(containerEl) {
  await renderSimplePricingPanel(containerEl, {
    title: 'Accounts (logs) — pricing',
    load: async () => {
      const [{ data: settings }, { data: rows }] = await Promise.all([
        supabase.from('log_settings').select('markup_value, round_to').eq('id', 1).single(),
        supabase.from('log_products').select('name, cost, sell_price').eq('is_active', true).order('cost')
      ])
      return {
        settings: { profit: settings?.markup_value ?? 0, round_to: settings?.round_to ?? 10 },
        rows: (rows || []).map(r => ({ name: r.name, cost: r.cost, sell: r.sell_price }))
      }
    },
    save: async (profit, round_to) => {
      // markup_type is already fixed to flat-naira mode in the database.
      const { error } = await supabase.from('log_settings').update({ markup_value: profit, round_to }).eq('id', 1)
      if (error) throw new Error(error.message)
    }
  })
}

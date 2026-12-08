'use strict';
(() => {
  const boot = JSON.parse(document.querySelector('#parkway-data').textContent);
  const paths = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
    parking: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>',
    car: '<path d="m5 17-1 2m15-2 1 2M3 13l2.4-5.7A2 2 0 0 1 7.3 6h9.4a2 2 0 0 1 1.9 1.3L21 13M5 17h14a2 2 0 0 0 2-2v-2H3v2a2 2 0 0 0 2 2ZM7 15h.01M17 15h.01"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M16 3v4M8 3v4M3 10h18M8 15h2m4 0h2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    duration: '<path d="M10 3h4m-2 0v3m5.5 1.5 1.5-1.5"/><circle cx="12" cy="14" r="7.5"/><path d="M12 10.5V14l2 1.5"/>',
    wallet: '<path d="M20 8V5a2 2 0 0 0-2-2L5 6a3 3 0 0 0-2 3v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3"/><path d="M3 9h17a1 1 0 0 1 1 1v2m-5 0h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-5a2.5 2.5 0 0 1 0-5Zm0 2.5h.01"/>',
    book: '<path d="M12 6a8 8 0 0 0-8-2H3v15h2a9 9 0 0 1 7 2 9 9 0 0 1 7-2h2V4h-1a8 8 0 0 0-8 2Zm0 0v15"/>',
    phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.4"/><path d="M11 18h2"/>',
    bell: '<path d="M10 20a2.1 2.1 0 0 0 4 0M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    pin: '<path d="M20 10c0 5.5-8 10.5-8 10.5S4 15.5 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    zap: '<path d="m13.2 2.5-9 11H11l-.6 8 9.4-12h-7l.4-7Z"/>',
    shield: '<path d="M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
    arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    away: '<path d="M7 17 17 7M7 7h10v10"/>',
    back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.3"/><path d="m15 15 5 5"/>',
    campus: '<path d="M3 9h18L12 3 3 9Zm2 11h14m-2-9v7m-5-7v7m-5-7v7M3 20h18"/>',
    garage: '<path d="m3 10 9-6 9 6v10H3V10Z"/><path d="M7 20v-8h10v8M7 16h10"/>',
    flag: '<path d="M5 21V4m0 1c4-4 8 3 14 0v10c-5 3-9-4-14 0"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
    qr: '<path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5"/><path d="M7.8 8h.01m4.1 0h4.3m0 3.9h.01M8 12h4m0 4h4.2M8 16h.01"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    checked: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>',
    receipt: '<path d="M5 3v18l3-2 4 2 4-2 3 2V3l-3 2-4-2-4 2-3-2Z"/><path d="M9 10h6m-6 4h6"/>',
    download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    logout: '<path d="M10 17l5-5-5-5m5 5H3m10-8h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/>',
    person: '<circle cx="12" cy="8" r="3.3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.5V16m0-8h.01"/>',
    warning: '<path d="M10.3 4.6a2 2 0 0 1 3.4 0l7.4 13A1.6 1.6 0 0 1 19.7 20H4.3a1.6 1.6 0 0 1-1.4-2.4l7.4-13Z"/><path d="M12 9v4m0 3.5h.01"/>',
    accessibility: '<circle cx="11" cy="4" r="1.5"/><path d="M11 7v6h5l2 5h2M11 9h5m-8 1a5.5 5.5 0 1 0 6.5 8"/>',
    dots: '<path d="M5 12h.01m7 0h.01m7 0h.01" stroke-width="3"/>',
    camera: '<path d="M8 6 9.5 4h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3Z"/><circle cx="12" cy="12.5" r="3.2"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.4 6M20 5v6h-6"/>',
    pencil: '<path d="m13.5 6.5 4 4M4 20l1-5L16 4a2.8 2.8 0 0 1 4 4L9 19l-5 1Z"/>',
    filter: '<path d="M4 7h16M7 12h10m-7 5h4"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2.4"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',
    unlock: '<rect x="5" y="10" width="14" height="11" rx="2.4"/><path d="M8 10V7a4 4 0 0 1 7.5-2M12 14v3"/>',
    history: '<path d="M3 11a9 9 0 1 1 2.5 7.4M3 5v6h6m3-4v5l3 2"/>',
    clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6m-6 4h6"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  const ic = (name, size = 20) => `<svg class="icon i-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
  const h = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const $ = (selector, parent = document) => parent.querySelector(selector);
  const $$ = (selector, parent = document) => Array.from(parent.querySelectorAll(selector));
  const demo = boot.demo;
  const state = {user: boot.user, csrf: boot.csrf, path: '', page: 0, demo, installEvent: null, notes: null, popover: null};
  const money = (amount, currency = boot.currency) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency, maximumFractionDigits: (amount % 100) ? 2 : 0, minimumFractionDigits: (amount % 100) ? 2 : 0,
  }).format(amount / 100);
  const format = (value, formatOptions) => new Intl.DateTimeFormat('en-US', {timeZone: boot.timezone, ...formatOptions}).format(new Date(value));
  const shortDate = (value) => value ? format(value, {month:'short', day:'numeric'}) : '—';
  const longDate = (value) => value ? format(value, {weekday:'short', month:'short', day:'numeric'}) : '—';
  const time = (value) => value ? format(value, {hour:'numeric', minute:'2-digit', hour12:true}) : '—';
  const timeLabel = (value) => {
    const [hours, minutes] = value.split(':').map(Number);
    return `${hours % 12 || 12}:${String(minutes).padStart(2,'0')} ${hours >= 12 ? 'PM' : 'AM'}`;
  };
  const simpleDate = (value) => value ? new Intl.DateTimeFormat('en-US', {weekday:'short', month:'short', day:'numeric', timeZone:'UTC'}).format(new Date(value + 'T12:00:00Z')) : 'Choose a date';
  const dateTime = (value) => value ? `${shortDate(value)}, ${time(value)}` : '—';
  const windowText = (start, end) => `${longDate(start)} · ${time(start)} – ${shortDate(start) === shortDate(end) ? '' : shortDate(end) + ' '}${time(end)}`;
  const initials = (name) => name.trim().split(/\s+/).slice(0,2).map((part) => part[0]?.toUpperCase()).join('');
  const lotTheme = (value) => ['violet','sky','mint'].includes(value) ? value : 'violet';
  const lotIcon = (value, size = 24) => ic({violet: 'parking', sky: 'garage', mint: 'flag'}[lotTheme(value)], size);
  const lotMark = (value, size) => `<span class="lot-icon theme-${lotTheme(value)}">${lotIcon(value, size)}</span>`;
  const colorStates = {
    pending: ['amber','Payment pending'], confirmed: ['green','Confirmed'], checked_in: ['green','Checked in'],
    completed: ['neutral','Completed'], cancelled: ['neutral','Cancelled'], expired: ['neutral','Expired'],
    open: ['amber','Open'], resolved: ['green','Resolved'], paid: ['green','Paid'], void: ['neutral','Voided'],
    refunded: ['sky','Refunded'], refund_due: ['amber','Refund pending'], available:['green','Available'],
    limited:['amber','Filling fast'], full:['neutral','Full'], entry:['green','Entry'], exit:['sky','Exit'], closed:['neutral','Closed'],
  };
  const badge = (key, label) => {
    const [color, title] = colorStates[key] || colorStates.completed;
    return `<span class="badge badge-${color}"><span class="badge-dot"></span>${h(label || title)}</span>`;
  };
  const empty = (title, text, icon = 'parking', extra = '') => `<div class="empty"><span class="empty-icon">${ic(icon,26)}</span><h3>${h(title)}</h3><p>${h(text)}</p>${extra}</div>`;
  const loading = (text = 'Loading…') => `<div class="loader" role="status"><span class="spinner"></span>${h(text)}</div>`;
  const failure = (error, extra = '') => `<div class="callout callout-error" role="alert">${ic('warning',19)}<div><strong>Something didn’t load</strong><p>${h(error.message || error)}</p>${extra}</div></div>`;
  const action = (name, label, icon, classes = 'btn btn-secondary', attrs = '') => `<button type="button" class="${classes}" data-action="${name}" ${attrs}>${icon ? ic(icon,17) : ''}${label ? `<span>${h(label)}</span>` : ''}</button>`;
  const route = (href, label, icon, classes = 'btn btn-secondary') => `<a class="${classes}" data-route href="${href}">${icon ? ic(icon,17) : ''}<span>${h(label)}</span></a>`;
  const head = (title, sub, right = '') => `<div class="page-intro"><div><h1>${h(title)}</h1><p>${h(sub)}</p></div>${right ? `<div class="intro-right">${right}</div>` : ''}</div>`;
  const input = (label, name, type, attrs = '', value = '') => `<label class="form-field"><span>${h(label)}</span><input type="${type}" name="${name}" value="${h(value)}" ${attrs}></label>`;
  const option = (value, text, selected) => `<option value="${h(value)}"${String(value) === String(selected) ? ' selected' : ''}>${h(text)}</option>`;
  const selectField = (label, name, options, selected, attrs = '') => `<label class="form-field"><span>${h(label)}</span><div class="select-wrap"><select name="${name}" ${attrs}>${options.map((it) => Array.isArray(it) ? option(it[0],it[1],selected) : option(it,it,selected)).join('')}</select>${ic('down',16)}</div></label>`;
  const textarea = (label, name, placeholder) => `<label class="form-field"><span>${h(label)}</span><textarea name="${name}" maxlength="600" rows="3" placeholder="${h(placeholder)}"></textarea></label>`;
  const formButtons = (label, icon = 'arrow') => `<div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button><button class="btn btn-primary" type="submit"><span>${h(label)}</span>${ic(icon,17)}</button></div>`;
  const stat = (icon, value, title, theme = 'violet') => `<article class="stat-card"><span class="lot-icon theme-${lotTheme(theme)}">${ic(icon,21)}</span><div><strong>${h(value)}</strong><div>${h(title)}</div></div></article>`;

  async function api(path, options = {}) {
    const {method = 'GET', data, signal} = options;
    try {
      const response = await fetch(path, {method, signal, credentials:'same-origin', cache:'no-store', headers: {
        'Accept':'application/json', ...(method === 'GET' ? {} : {'X-CSRF-Token':state.csrf, 'Content-Type':'application/json'}),
      }, body: data === undefined ? undefined : JSON.stringify(data)});
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(result.error || `Request failed (${response.status}). Try again.`);
        error.code = result.code; error.status = response.status;
        throw error;
      }
      return result;
    } catch (error) {
      if (error.name === 'TypeError') throw new Error('Couldn’t connect to Parkway. Check your connection and try again.');
      throw error;
    }
  }

  const dialog = $('#modal');
  let modalKey = 0;
  function modal(title, content, options = {}) {
    ++modalKey;
    dialog.className = options.wide ? 'wide' : '';
    dialog.innerHTML = `<section class="dialog-inner"><div class="dialog-heading">${options.mark || ''}<div><h2 id="modal-title">${h(title)}</h2>${options.sub ? `<p>${h(options.sub)}</p>` : ''}</div><button class="icon-btn close-dialog" type="button" data-action="close-modal" aria-label="Close dialog">${ic('x',20)}</button></div><div class="dialog-body">${content}</div></section>`;
    if (!dialog.open) dialog.showModal();
    return modalKey;
  }
  function modalIs(key) { return dialog.open && modalKey === key; }
  function closeModal() { if (dialog.open) dialog.close(); }
  function errorBox(form, message) {
    let box = $('.form-error', form);
    if (!box) { box = document.createElement('div'); box.className = 'form-error'; box.setAttribute('role','alert'); form.prepend(box); }
    box.textContent = message;
    box.hidden = !message;
  }
  function bindForm(selector, fn, root = document) {
    const form = $(selector, root);
    if (!form) return;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (form.dataset.busy === '1') return;
      const submit = event.submitter || $('button[type=submit]', form);
      const original = submit?.innerHTML;
      const values = Object.fromEntries(new FormData(form));
      errorBox(form, '');
      form.dataset.busy = '1';
      if (submit) { submit.disabled = true; submit.innerHTML = '<span class="spinner"></span><span>Working…</span>'; }
      try { await fn(values, form); }
      catch (error) { if (form.isConnected) errorBox(form, error.message || 'Something went wrong. Please try again.'); }
      finally { form.dataset.busy = '0'; if (submit?.isConnected) { submit.disabled = false; submit.innerHTML = original; } }
    });
  }
  let toastTimer;
  function toast(title, desc = '', type = 'success') {
    const area = $('#toast-region');
    area.innerHTML = `<div class="toast toast-${type}"><span class="toast-icon">${ic(type === 'error' ? 'warning' : 'checked',22)}</span><div><strong>${h(title)}</strong>${desc ? `<p>${h(desc)}</p>` : ''}</div><button type="button" class="icon-btn" aria-label="Dismiss notification" data-action="dismiss-toast">${ic('x',17)}</button></div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { area.innerHTML = ''; }, type === 'error' ? 7800 : 5300);
  }
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); }
    catch (_) {
      const target = document.createElement('textarea');
      target.value = value; target.style.cssText = 'position:fixed;left:-1000px;top:0;opacity:0';
      (dialog.open ? dialog : document.body).append(target); target.select();
      const ok = document.execCommand('copy'); target.remove();
      if (!ok) throw new Error('Clipboard access is blocked. Select the pass code to copy it manually.');
    }
  }
  function busy(button, fn) {
    if (button.disabled) return Promise.resolve();
    button.disabled = true;
    return Promise.resolve().then(fn).finally(() => { if (button.isConnected) button.disabled = false; });
  }

  window.Parkway = {boot, state, $, $$, ic, h, money, format, shortDate, longDate, time, timeLabel, simpleDate, dateTime,
    windowText, initials, lotMark, lotTheme, badge, empty, loading, failure, action, route, head, input, option, selectField,
    textarea, formButtons, stat, api, modal, modalIs, closeModal, bindForm, errorBox, toast, copy, busy, dialog};
})();

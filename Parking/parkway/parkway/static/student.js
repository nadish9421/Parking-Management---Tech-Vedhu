'use strict';
(() => {
  const P = window.Parkway;
  const {boot,state,$,$$,ic,h,api,badge,empty,lotMark,money,head,route,action,modal,modalIs,bindForm,toast,shortDate,dateTime,windowText} = P;
  let filters = {...boot.defaults};
  let lots = boot.initialLots || [];
  let availabilityLoaded = boot.initialLots !== null;
  let currentController, source, poll, lastRevision;
  let tab = 'upcoming', list = [], payments = [], checkoutHint = null;
  let openPass = null;

  const lotCard = (lot) => {
    const percent = lot.total ? Math.round(lot.available / lot.total * 100) : 0;
    const status = percent <= 25 ? (lot.available ? 'limited' : 'full') : 'available';
    return `<article class="lot-card"><div class="lot-top">${lotMark(lot.theme)}${badge(status)}</div>
      <div class="lot-info"><h3>${h(lot.name)}</h3><p>${ic('pin',15)}<span>${h(lot.location)}</span></p></div>
      <div class="lot-availability"><div><span>Spaces available</span><strong data-availability="${lot.id}">${lot.available} <small>/ ${lot.total}</small></strong></div>
      <div class="meter meter-${status}" role="progressbar" aria-label="${h(lot.name)} spaces available" aria-valuemin="0" aria-valuemax="${Math.max(lot.total,1)}" aria-valuenow="${lot.available}"><span style="width:${percent}%"></span></div></div>
      <div class="lot-footer"><div class="lot-price">${lot.rate ? `${h(money(lot.rate))} <small>/ hr</small>` : 'Free'}</div>
      <button class="btn btn-primary btn-book" data-action="s-book" data-id="${lot.id}" type="button"${lot.available ? '' : ' disabled'}><span>${lot.available ? 'Book spot' : 'Full'}</span>${lot.available ? ic('arrow',16) : ''}</button></div></article>`;
  };

  function lotMarkup() {
    if (!availabilityLoaded) return `<div class="lots-grid" aria-label="Loading parking lots" aria-busy="true">${Array.from({length:3},() => '<div class="lot-card skeleton"><i></i><i></i><i></i><i></i></div>').join('')}</div>`;
    if (!lots.length) return empty('No parking lots yet', 'The parking office hasn’t opened any campus lots for booking.', 'parking');
    return `<div class="lots-grid">${lots.map(lotCard).join('')}</div>`;
  }

  function dashboard() {
    return `${head('Find parking', 'Check live availability and book a space before you arrive.', `<span class="campus-pill">${ic('pin',16)} Main campus</span>`)}
      <section class="parking-hero" aria-labelledby="hero-title">
        <div class="hero-copy"><span class="hero-kicker">${ic('zap',14)} PARKING MADE SIMPLE</span><h2 id="hero-title">Your spot awaits.</h2><p>Reserve ahead and scan your QR pass at the gate.</p>
          ${route('/guide','How it works','', 'btn hero-button').replace('</span></a>', `</span>${ic('arrow',16)}</a>`)}</div>
        <img class="hero-art" src="/static/parking-hero.svg" alt="" draggable="false">
      </section>
      <section class="filter-panel" aria-label="Parking search"><form id="availability-form" class="filters" autocomplete="off">
        <label class="filter-field"><span>Parking date</span><div class="filter-control date-control">${ic('calendar',18)}<span id="selected-date">${h(P.simpleDate(filters.date))}</span>${ic('down',15)}<input type="date" aria-label="Parking date" name="date" min="${h(filters.minDate)}" max="${h(filters.maxDate)}" value="${h(filters.date)}" required></div></label>
        <label class="filter-field"><span>Arrival time</span><div class="filter-control select-wrap">${ic('clock',18)}<select name="time" aria-label="Arrival time" required>${arrivalOptions()}</select>${ic('down',15)}</div></label>
        <label class="filter-field"><span>Duration</span><div class="filter-control select-wrap">${ic('duration',18)}<select name="minutes" aria-label="Duration" required>${boot.durations.map((m) => P.option(m, `${m/60} ${m === 60 ? 'hour' : 'hours'}`, filters.minutes)).join('')}</select>${ic('down',15)}</div></label>
        <button class="btn btn-primary filter-submit" type="submit">${ic('search',18)}<span>Check availability</span></button>
      </form></section>
      <section class="parking-list" aria-labelledby="lot-heading"><div class="list-heading"><div><h2 id="lot-heading" tabindex="-1">Parking lots</h2><p id="lot-count" aria-live="polite">${availabilityLoaded ? `${lots.length} ${lots.length === 1 ? 'lot' : 'lots'} on campus` : 'Getting campus availability…'}</p></div>
      <span class="live-badge" id="live-badge" title="Availability refreshes automatically"><span class="live-dot"></span><span>Live availability</span></span></div>
      <div id="lot-results">${lotMarkup()}</div></section>
      <div class="page-footer"><span>${ic('shield',15)} Bookings are tied to your vehicle and a unique QR pass.</span>${route('/guide','Parking guide','', 'text-button').replace('</span></a>',`</span>${ic('chevron',14)}</a>`)}</div>`;
  }

  function arrivalOptions() {
    const options = Array.from({length:96}, (_,i) => `${String(Math.floor(i/4)).padStart(2,'0')}:${String((i%4)*15).padStart(2,'0')}`);
    if (!options.includes(filters.time)) options.push(filters.time);
    return options.sort().map(t => P.option(t, P.timeLabel(t), filters.time)).join('');
  }

  function query(f = filters, id = null) {
    return new URLSearchParams({date:f.date, time:f.time, minutes:String(f.minutes), ...(id ? {lot:String(id)} : {})}).toString();
  }
  function showLive(active) {
    const live = $('#live-badge');
    if (live) {
      live.classList.toggle('live-paused', !active);
      live.lastElementChild.textContent = active ? 'Live availability' : 'Reconnecting';
    }
  }
  async function refreshAvailability(silent = true) {
    if (state.path !== '/') return;
    currentController?.abort();
    const controller = new AbortController();
    currentController = controller;
    try {
      const data = await api(`/api/availability?${query()}`, {signal:controller.signal});
      if (state.path !== '/' || currentController !== controller) return;
      const changed = !availabilityLoaded || JSON.stringify(data.lots) !== JSON.stringify(lots);
      lots = data.lots;
      availabilityLoaded = true;
      filters.minDate = data.defaults.minDate; filters.maxDate = data.defaults.maxDate;
      const dateInput = $('#availability-form input[name=date]');
      if (dateInput) { dateInput.min = filters.minDate; dateInput.max = filters.maxDate; }
      if (changed) {
        const results = $('#lot-results');
        const focusId = results?.contains(document.activeElement) ? document.activeElement.dataset.id : null;
        if (results) results.innerHTML = lotMarkup();
        if (focusId) $(`[data-action="s-book"][data-id="${Number(focusId)}"]`, results)?.focus({preventScroll:true});
      }
      const count = $('#lot-count');
      const text = `${lots.length} ${lots.length === 1 ? 'lot' : 'lots'} on campus`;
      if (count && count.textContent !== text) count.textContent = text;
      showLive(true);
    } catch (error) {
      if (error.name === 'AbortError' || state.path !== '/') return;
      if (!availabilityLoaded) $('#lot-results').innerHTML = P.failure(error, action('s-refresh','Try again','refresh','text-button'));
      showLive(false);
      if (!silent) throw error;
    }
  }
  function startLive() {
    stopLive();
    if ('EventSource' in window) {
      source = new EventSource('/api/live');
      source.addEventListener('availability', (evt) => {
        if (document.hidden || $('#availability-form')?.dataset.busy === '1') return;
        if (evt.data !== lastRevision) { lastRevision = evt.data; refreshAvailability(); }
      });
      source.onerror = () => { if (state.path === '/' && !document.hidden && !availabilityLoaded) showLive(false); };
    }
    poll = setInterval(() => {
      if (document.hidden || $('#availability-form')?.dataset.busy === '1') return;
      if (!source || source.readyState !== 1) refreshAvailability();
    }, 5000);
  }
  function stopLive() {
    source?.close(); source = undefined; lastRevision = undefined;
    clearInterval(poll);
    currentController?.abort(); currentController = undefined;
  }
  function mountDashboard() {
    const dateInput = $('#availability-form input[name=date]');
    dateInput.addEventListener('change', () => { $('#selected-date').textContent = P.simpleDate(dateInput.value); });
    bindForm('#availability-form', async (values) => {
      filters = {...filters, date:values.date, time:values.time, minutes:Number(values.minutes)};
      await refreshAvailability(false);
      if (matchMedia('(max-width: 750px)').matches) {
        const heading = $('#lot-heading');
        heading?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
      }
    });
    if (!availabilityLoaded) refreshAvailability();
    startLive();
  }

  function fieldWindow(res) {
    return `<div class="booking-window">${ic('calendar',20)}<div><strong>${h(windowText(res.start,res.end))}</strong><small>Campus local time</small></div></div>`;
  }
  const vehicle = (r) => `<div class="detail-pair"><span>Vehicle</span><strong>${h(r.plate)}</strong></div>`;
  async function openBooking(id) {
    const chosen = lots.find((item) => item.id === id);
    const actual = {...filters};
    const key = modal(chosen ? chosen.name : 'Book a space', P.loading('Finding open spaces…'), {sub: chosen?.location, mark:chosen ? lotMark(chosen.theme) : ''});
    try {
      const result = await api(`/api/availability?${query(actual,id)}`);
      if (!modalIs(key)) return;
      const lot = result.lots[0];
      if (!lot.available) {
        modal(lot.name, empty('This lot is full', 'Try another time or choose a different parking lot.', 'parking', action('close-modal','Back to parking','back')), {sub:lot.location, mark:lotMark(lot.theme)});
        refreshAvailability();
        return;
      }
      const defaultSlot = (lot.slots.find((s) => s.kind === 'Standard') || lot.slots[0]).id;
      const amount = lot.rate * actual.minutes / 60;
      modal(lot.name, `<form id="book-form" class="stack-form"><div class="form-error" role="alert" hidden></div>
        ${fieldWindow(result)}
        <fieldset class="space-fieldset"><legend>Choose a space <span>${lot.available} available</span></legend><div class="space-options">${lot.slots.map((slot) => `<label class="space-option" title="${h(slot.kind)}"><input type="radio" name="slotId" value="${slot.id}" aria-label="Space ${h(slot.code)}, ${h(slot.kind)}" ${slot.id === defaultSlot ? 'checked' : ''}><span>${slot.kind === 'Accessible' ? ic('accessibility',14) : slot.kind === 'EV charging' ? ic('zap',14) : ''}${h(slot.code)}</span></label>`).join('')}</div></fieldset>
        ${P.input('Vehicle registration','plate','text','maxlength="18" placeholder="e.g. TN30AB1284" autocomplete="off" required',state.user.plate)}
        <div class="order-total"><div><strong>Total</strong><small>${h(money(lot.rate))} per hour · ${actual.minutes / 60} ${actual.minutes === 60 ? 'hour' : 'hours'}</small></div><strong>${h(money(amount))}</strong></div>
        <p class="form-note">${ic('info',16)} <span>${!amount ? 'You’ll get a QR pass as soon as you reserve.' : boot.paymentMode === 'demo' ? 'Demo checkout only. No money will be charged.' : boot.paymentMode === 'stripe' ? 'Stripe processes your payment. Confirmed bookings are non-refundable on cancellation.' : 'Paid checkout is not available at this campus yet.'}</span></p>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Back</button><button type="submit" class="btn btn-primary" ${amount && boot.paymentMode === 'disabled' ? 'disabled' : ''}><span>${amount ? 'Continue to payment' : 'Reserve space'}</span>${ic('arrow',17)}</button></div>
        </form>`, {sub:`${lot.location} · ${lot.kind}`, mark:lotMark(lot.theme)});
      bindForm('#book-form', async (values) => {
        try {
          const data = await api('/api/reservations',{method:'POST',data:{date:actual.date,time:actual.time,minutes:actual.minutes,lotId:id,slotId:Number(values.slotId),plate:values.plate}});
          state.user.plate = data.reservation.plate;
          refreshAvailability();
          P.refreshNotes?.();
          if (data.reservation.status === 'pending') checkoutModal(data.reservation);
          else { toast('Space reserved', `${data.reservation.lot} · ${data.reservation.slot}`); showPass(data.reservation.reference); }
        } catch (error) {
          if (error.code === 'space_taken') {
            refreshAvailability();
            const fresh = await api(`/api/availability?${query(actual,id)}`);
            const allowed = new Set(fresh.lots[0].slots.map((slot) => `${slot.id}`));
            $$('#book-form input[name=slotId]').forEach((r) => { if (!allowed.has(r.value)) { r.disabled = true; r.checked = false; } });
            const alternative = $('#book-form input[name=slotId]:not(:disabled)');
            if (alternative) alternative.checked = true;
            else $('#book-form button[type=submit]').disabled = true;
          }
          throw error;
        }
      });
    } catch (error) { if (modalIs(key)) modal('Book a space', P.failure(error, action('close-modal','Close','x','text-button'))); }
  }

  function checkoutModal(res) {
    const isDemo = res.payment?.provider === 'demo';
    modal('Complete payment', `<form id="checkout-form" class="stack-form"><div class="form-error" role="alert" hidden></div>
      <div class="callout ${isDemo ? 'callout-violet' : ''}">${ic(isDemo ? 'info' : 'lock',19)}<div><strong>${isDemo ? 'Demo checkout' : 'Secure Stripe Checkout'}</strong><p>${isDemo ? 'This is a simulated payment. No money or card details are collected.' : 'Pay on Stripe’s hosted checkout. Your pass appears after Stripe confirms payment.'}</p></div></div>
      <div class="checkout-details"><div class="detail-pair"><span>Parking space</span><strong>${h(res.lot)} · ${h(res.slot)}</strong></div>${vehicle(res)}<div class="detail-pair"><span>Hold expires</span><strong>${h(dateTime(res.expiresAt))}</strong></div></div>
      <div class="order-total"><strong>Amount due</strong><strong>${h(money(res.payment.amount,res.payment.currency))}</strong></div>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Pay later</button><button type="submit" class="btn btn-primary">${ic('card',18)}<span>${isDemo ? 'Confirm demo payment' : 'Continue to Stripe'}</span></button></div></form>`, {sub:'Reservation ' + res.reference, mark:'<span class="lot-icon theme-violet">'+ic('card',23)+'</span>'});
    bindForm('#checkout-form', async () => {
      const data = await api(`/api/reservations/${encodeURIComponent(res.reference)}/checkout`,{method:'POST',data:{}});
      if (data.checkoutUrl) { location.assign(data.checkoutUrl); return; }
      toast('Booking confirmed', 'Your QR pass is ready to use at the gate.');
      refreshAvailability();
      if (state.path === '/reservations') loadReservations();
      P.refreshNotes?.();
      showPass(res.reference);
    });
  }

  async function showPass(reference) {
    const key = modal('QR parking pass', P.loading('Getting your pass…'));
    try {
      const data = await api(`/api/reservations/${encodeURIComponent(reference)}/pass`);
      if (!modalIs(key)) return;
      openPass = data.token;
      const res = data.reservation;
      modal('QR parking pass', `<div class="pass-card"><div class="pass-heading"><span>${h(boot.campus)}</span>${badge(res.status)}</div><h3>${h(res.lot)} · ${h(res.slot)}</h3><div class="qr-frame"><img src="${h(data.qrUrl)}" alt="QR parking pass for ${h(res.reference)}" width="180" height="180"></div><div class="pass-reference">${h(res.reference)}</div></div>
        <div class="pass-meta">${fieldWindow(res)}${vehicle(res)}</div>
        <p class="form-note">${ic('info',16)} <span>Entry opens ${res.earlyEntryMinutes} minutes before arrival. Have your pass ready at the gate.</span></p>
        <div class="pass-actions">${action('s-copy-pass','Copy pass code','copy')}<a class="btn btn-secondary" href="${h(data.qrUrl)}?download=1" download>${ic('download',17)} <span>Download QR</span></a></div>
        <details class="compact-detail"><summary>Show manual pass code</summary><textarea readonly rows="3" aria-label="Manual gate pass code">${h(data.token)}</textarea></details>
        ${state.path === '/' ? `<div class="pass-link">${route('/reservations','Go to my reservations','arrow','text-button')}</div>` : ''}`, {sub:'Show this at the campus gate.'});
    } catch (error) { if (modalIs(key)) modal('QR parking pass',P.failure(error)); }
  }

  function reservationsPage() {
    return `${head('My reservations', 'View upcoming bookings and keep your QR parking passes handy.', route('/','Find parking','plus','btn btn-primary'))}
      <section class="data-panel reservation-panel"><div class="panel-top"><div><h2>Your bookings</h2><p>Trips to campus, all in one place.</p></div><span class="lot-icon theme-violet">${ic('calendar',22)}</span></div>
      <div class="tabs" aria-label="Reservation filters">${[['upcoming','Upcoming'],['history','History'],['all','All bookings']].map(([key,text])=>`<button type="button" data-action="s-tab" data-tab="${key}" class="tab${tab===key?' active':''}" aria-pressed="${tab===key}">${text}</button>`).join('')}</div>
      <div id="checkout-notice"></div><div id="reservation-list">${P.loading('Loading your bookings…')}</div></section>`;
  }
  const isUpcoming = (res) => ['confirmed','checked_in','pending'].includes(res.status);
  function reservationRows() {
    const node = $('#reservation-list'); if (!node) return;
    const rows = list.filter((r) => tab === 'all' || (tab === 'upcoming' ? isUpcoming(r) : !isUpcoming(r)));
    if (!rows.length) {
      node.innerHTML = empty(tab === 'history' ? 'No booking history' : 'No bookings here yet', tab === 'history' ? 'Completed and cancelled reservations will appear here.' : 'Find an available parking lot to reserve your first space.', 'calendar', tab === 'history' ? '' : route('/','Find a space','arrow','btn btn-primary'));
      return;
    }
    node.innerHTML = rows.map((r) => `<article class="reservation-row"><div class="date-tile"><span>${h(P.format(r.start,{month:'short'}))}</span><strong>${h(P.format(r.start,{day:'numeric'}))}</strong></div><div class="reservation-main"><div><h3>${h(r.lot)}</h3>${badge(r.status)}</div><p>${ic('calendar',15)} ${h(windowText(r.start,r.end))}</p><small>${h(`${r.slot} · ${r.plate} · ${r.reference}`)}</small></div><div class="reservation-actions">
      ${r.canPass ? action('s-pass','QR pass','qr','btn btn-primary',`data-ref="${h(r.reference)}"`) : r.status === 'pending' ? action('s-res-detail','Pay now','card','btn btn-primary',`data-ref="${h(r.reference)}"`) : action('s-res-detail','Details','', 'btn btn-secondary',`data-ref="${h(r.reference)}"`)}
      ${r.canCancel ? action('s-cancel','Cancel','','text-button muted-text',`data-ref="${h(r.reference)}"`) : ''}</div></article>`).join('');
  }
  async function loadReservations() {
    const serial = state.page;
    try {
      const data = await api('/api/reservations');
      if (state.page !== serial || state.path !== '/reservations') return;
      list = data.reservations;
      reservationRows();
      if (checkoutHint) {
        const row = list.find((r) => r.reference === checkoutHint.ref);
        const box = $('#checkout-notice');
        if (row && checkoutHint.mode === 'success') {
          if (row.canPass) { checkoutHint = null; showPass(row.reference); }
          else if (row.status === 'pending') {
            box.innerHTML = '<div class="callout callout-violet">'+ic('clock',19)+'<div><strong>Waiting for payment confirmation</strong><p>Stripe is confirming your payment. Your QR pass will appear here.</p></div></div>';
            const seconds = checkoutHint.attempts++;
            if (seconds < 12) setTimeout(() => { if (state.page === serial) loadReservations(); }, 2200);
          } else { checkoutHint = null; box.innerHTML = '<div class="callout">'+ic('info',19)+'<div>Check payment history for the status of this payment.</div></div>'; }
        } else if (checkoutHint.mode === 'back') {
          box.innerHTML = '<div class="callout">'+ic('info',19)+'<div>You left checkout. You can resume payment while your hold is active.</div></div>';
          checkoutHint = null;
        }
      }
    } catch(error) { if (state.page === serial && $('#reservation-list')) $('#reservation-list').innerHTML = P.failure(error,action('s-reload-bookings','Try again','refresh','text-button')); }
  }

  async function reservationDetail(reference) {
    const key = modal('Reservation details', P.loading());
    try {
      const data = await api(`/api/reservations/${encodeURIComponent(reference)}`);
      if (!modalIs(key)) return;
      const r = data.reservation;
      if (r.status === 'pending') { checkoutModal(r); return; }
      if (r.canPass) { showPass(reference); return; }
      modal(r.lot, `${fieldWindow(r)}<div class="checkout-details">${vehicle(r)}<div class="detail-pair"><span>Space</span><strong>${h(r.slot)}</strong></div><div class="detail-pair"><span>Status</span>${badge(r.status)}</div></div>${r.payment ? `<div class="order-total"><strong>Payment</strong><strong>${h(money(r.payment.amount,r.payment.currency))}</strong></div>` : ''}`, {sub:r.reference, mark:lotMark(r.theme)});
    } catch(error) { if (modalIs(key)) modal('Reservation details',P.failure(error)); }
  }
  function cancelModal(ref) {
    const entry = list.find(r => r.reference === ref);
    modal('Cancel this booking?', `<form id="cancel-form" class="stack-form"><div class="form-error" role="alert" hidden></div>
      <p class="body-copy">${entry?.status === 'pending' ? 'Your unpaid hold will be released.' : 'Your space will be released. Confirmed bookings are non-refundable when you cancel.'}</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-action="close-modal">Keep booking</button><button type="submit" class="btn btn-danger">Cancel booking</button></div></form>`,{sub:ref});
    bindForm('#cancel-form', async () => {
      await api(`/api/reservations/${encodeURIComponent(ref)}/cancel`,{method:'POST',data:{}});
      P.closeModal(); toast('Booking cancelled','The space has been released.');
      loadReservations(); P.refreshNotes?.();
    });
  }

  function paymentsPage() {
    return `${head('Payment history','Review parking payments and download your receipts.')}
      <div id="payment-stats" class="stats-grid" aria-label="Payment summary"></div>
      <section class="data-panel"><div class="panel-top"><div><h2>Transactions</h2><p>Payments for your campus parking reservations.</p></div><span class="lot-icon theme-violet">${ic('wallet',22)}</span></div>
      <div id="payment-list">${P.loading('Loading transactions…')}</div></section>`;
  }
  function providerName(name) { return {demo:'Demo payment', stripe:'Stripe Checkout', free:'Free reservation'}[name] || name; }
  async function loadPayments() {
    const serial = state.page;
    try {
      const data = await api('/api/payments');
      if (state.page !== serial || state.path !== '/payments') return;
      payments = data.payments;
      const paid = payments.filter((e) => e.status === 'paid');
      const totals = Object.entries(paid.reduce((all,p) => ({...all,[p.currency]:(all[p.currency]||0)+p.amount}),{}));
      $('#payment-stats').innerHTML = P.stat('wallet', totals.map(([curr,amount])=>money(amount,curr)).join(' · ') || money(0), boot.demo ? 'Total paid (demo)' : 'Total paid') + P.stat('receipt',payments.length,'Transactions','sky') + P.stat('clock',payments.filter((e)=>e.status==='pending').length,'Pending payments','mint');
      $('#payment-list').innerHTML = payments.length ? `<div class="table-wrap"><table><thead><tr><th>Reservation</th><th>Date</th><th>Amount</th><th>Status</th><th><span class="sr-only">Receipt</span></th></tr></thead><tbody>${payments.map((p)=>`<tr><td><strong>${h(p.lot)}</strong><small>${h(p.reference)} · ${h(providerName(p.provider))}</small></td><td>${h(dateTime(p.paidAt || p.createdAt))}</td><td class="nowrap"><strong>${h(money(p.amount,p.currency))}</strong></td><td>${badge(p.status)}</td><td class="align-right">${['paid','refunded','refund_due'].includes(p.status) ? action('s-receipt','Receipt','receipt','btn btn-secondary btn-small',`data-ref="${h(p.reference)}"`) : '<span class="muted-text">—</span>'}</td></tr>`).join('')}</tbody></table></div>` : empty('No payments yet','Payment records will appear after you make a parking reservation.','wallet',route('/','Find parking','arrow','btn btn-primary'));
    } catch(error) { if (state.page === serial && $('#payment-list')) $('#payment-list').innerHTML = P.failure(error,action('s-reload-payments','Try again','refresh','text-button')); }
  }
  function showReceipt(ref) {
    const row = payments.find(p => p.reference === ref); if (!row) return;
    modal('Payment receipt', `<div class="checkout-details"><div class="detail-pair"><span>Parking lot</span><strong>${h(row.lot)}</strong></div><div class="detail-pair"><span>Reservation</span><strong>${h(ref)}</strong></div><div class="detail-pair"><span>Method</span><strong>${h(providerName(row.provider))}</strong></div><div class="detail-pair"><span>Recorded</span><strong>${h(dateTime(row.paidAt || row.createdAt))}</strong></div><div class="detail-pair"><span>Status</span>${badge(row.status)}</div></div><div class="order-total"><strong>Amount</strong><strong>${h(money(row.amount,row.currency))}</strong></div><div class="modal-actions"><a class="btn btn-primary" href="/api/payments/${encodeURIComponent(ref)}/receipt" download>${ic('download',17)}<span>Download receipt</span></a></div>`, {sub: row.id,mark:'<span class="lot-icon theme-violet">'+ic('receipt',23)+'</span>'});
  }

  function guidePage() {
    const steps = [['search','Choose a lot','Pick a date, arrival time, and duration to see spaces you can reserve.'],['card','Reserve your space','Choose a space and enter your registration. Complete checkout if payment is due.'],['qr','Scan at the gate','Open My reservations and show your QR pass to parking staff when you arrive.']];
    const qs = [
      ['When can I enter the lot?', 'Your QR pass is valid for one entry from 15 minutes before the reservation starts until the end time. Staff record your exit when you leave.'],
      ['Can I cancel a booking?', 'You can release an unpaid hold or cancel a confirmed booking before its start time from My reservations. Voluntary cancellations of confirmed bookings are not refunded.'],
      ['What if the lot is full?', 'Choose another campus lot or try a different date or arrival time. Availability updates as other drivers reserve or release spaces.'],
      ['Where do I find my parking receipts?', 'Open Payment history. You can view and download a receipt for each recorded payment. Demo payments don’t charge money.'],
      ['What if I cannot display my QR pass?', 'Open the pass before you reach the gate. You can download the QR image in advance or use Show manual pass code so staff can validate it without a camera.'],
      ['Who do I contact about parking or a violation?', 'Contact the campus parking office or speak with the staff at the gate. Keep your reservation reference and vehicle registration handy.'],
    ];
    return `${head('Parking guide','Everything you need to know before heading to campus.',route('/','Find parking','arrow','btn btn-primary'))}
      <div class="guide-steps">${steps.map(([icon,title,copy],i)=>`<article class="guide-step"><div>${lotMark(['violet','sky','mint'][i])}<span>0${i+1}</span></div><h3>${h(title)}</h3><p>${h(copy)}</p><span class="guide-icon">${ic(icon,31)}</span></article>`).join('')}</div>
      <section class="data-panel guide-faq"><div class="panel-top"><div><h2>Frequently asked questions</h2><p>Booking, payments, and using your pass.</p></div></div>${qs.map(([q,a])=>`<details><summary><span>${h(q)}</span>${ic('down',18)}</summary><p>${h(a)}</p></details>`).join('')}</section>
      <div class="install-callout"><div class="lot-icon theme-violet">${ic('phone',23)}</div><div><h3>Take Parkway with you</h3><p>Install the student app on your phone’s home screen.</p></div>${action('install','Install app','download')}</div>`;
  }

  function render(path) {
    return path === '/reservations' ? reservationsPage() : path === '/payments' ? paymentsPage() : path === '/guide' ? guidePage() : dashboard();
  }
  function mount(path) {
    if (path === '/') mountDashboard();
    else if (path === '/reservations') {
      const params = new URLSearchParams(location.search);
      if (params.has('checkout')) {
        checkoutHint = {mode:params.get('checkout'),ref:params.get('ref'),attempts:0};
        history.replaceState(null,'','/reservations');
      }
      loadReservations();
    } else if (path === '/payments') loadPayments();
  }
  async function handle(name, el) {
    const ref = el.dataset.ref;
    if (name === 's-book') return openBooking(Number(el.dataset.id));
    if (name === 's-pass') return showPass(ref);
    if (name === 's-res-detail') return reservationDetail(ref);
    if (name === 's-cancel') return cancelModal(ref);
    if (name === 's-receipt') return showReceipt(ref);
    if (name === 's-reload-bookings') return loadReservations();
    if (name === 's-reload-payments') return loadPayments();
    if (name === 's-refresh') return refreshAvailability(false);
    if (name === 's-copy-pass' && openPass) { await P.copy(openPass); toast('Pass code copied'); }
    if (name === 's-tab') {
      tab = el.dataset.tab;
      $$('.tab').forEach((btn) => { btn.classList.toggle('active',btn === el); btn.setAttribute('aria-pressed',String(btn === el)); });
      reservationRows();
    }
  }
  P.student = {render,mount,unmount:stopLive,handle,reservationDetail,refreshAvailability};
})();

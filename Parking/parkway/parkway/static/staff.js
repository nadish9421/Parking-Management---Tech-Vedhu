'use strict';
(() => {
  const P = window.Parkway;
  const {boot,state,$,$$,ic,h,api,badge,empty,lotMark,head,action,route,modal,modalIs,bindForm,toast,dateTime,money} = P;
  let actionMode = 'entry', campusLots = [], selectedLot, reported = [], searchTimer;
  let cameraStream, cameraTimer, cameraSequence = 0, scannerLibrary, violationFilter = {q:'',status:'all'};

  const refresh = (name) => action(name,'Refresh','refresh','btn btn-secondary btn-small');
  function gatePage() {
    return `${head('Gate scanner','Validate student passes and track vehicles on campus.',refresh('f-gate-reload'))}
      <div id="gate-stats" class="stats-grid" aria-label="Gate activity summary"></div>
      <div class="staff-grid"><section class="data-panel gate-card"><div class="panel-top"><div><h2>Validate a QR pass</h2><p>Use the camera or paste a manual gate pass code.</p></div><span class="lot-icon theme-violet">${ic('qr',22)}</span></div>
      <div class="gate-body"><div class="segment" aria-label="Gate action"><button type="button" data-action="f-gate-mode" data-mode="entry" class="${actionMode==='entry'?'active':''}" aria-pressed="${actionMode==='entry'}">Entry</button><button type="button" data-action="f-gate-mode" data-mode="exit" class="${actionMode==='exit'?'active':''}" aria-pressed="${actionMode==='exit'}">Exit</button></div>
        <div class="scanner-stage"><div class="camera-prompt">${ic('qr',34)}${action('f-camera-start','Start camera','camera','btn btn-secondary')}<p>Point the camera at the student’s parking pass.</p></div><video class="camera-video" id="camera-video" muted playsinline hidden></video>${action('f-camera-stop','Stop camera','x','btn btn-secondary btn-small camera-stop','hidden')}</div>
        <form id="gate-form" class="stack-form"><div class="form-error" role="alert" hidden></div><div class="staff-input-row">${P.input('Manual pass code','token','text','maxlength="320" placeholder="PKWY:…" autocomplete="off" spellcheck="false" required')}<button class="btn btn-primary" type="submit" id="gate-submit">${ic('check',17)}<span>${actionMode === 'entry' ? 'Verify entry' : 'Record exit'}</span></button></div></form><div class="gate-result" id="gate-result" aria-live="polite"></div>
      </div></section><section class="data-panel"><div class="panel-top"><div><h2>Vehicles on campus</h2><p>Record an exit or report an overstay.</p></div>${route('/staff/violations','Violations','away','btn btn-secondary btn-small')}</div><div id="active-vehicles">${P.loading()}</div></section></div>
      <section class="data-panel"><div class="panel-top"><div><h2>Recent gate activity</h2><p>Confirmed entry and exit activity from staff scans.</p></div><span class="lot-icon theme-sky">${ic('history',21)}</span></div><div id="gate-events">${P.loading()}</div></section>`;
  }
  async function loadGate() {
    const serial = state.page;
    try {
      const data = await api('/api/staff/gate');
      if (state.path !== '/staff' || state.page !== serial) return;
      $('#gate-stats').innerHTML = P.stat('car',data.checkedIn,'Vehicles checked in') + P.stat('clock',data.overstays,'Overstaying','sky') + P.stat('flag',data.openViolations,'Open violations','mint');
      $('#active-vehicles').innerHTML = data.vehicles.length ? `<div class="vehicle-list">${data.vehicles.map((r)=>`<article class="vehicle-row"><div><strong>${h(r.plate)}</strong>${r.overstay ? badge('open','Overstay') : ''}<small>${h(r.lot)} · ${h(r.slot)} · Until ${h(P.time(r.end))}</small></div><div class="vehicle-actions">${r.overstay ? action('f-overstay','Report','flag','btn btn-secondary btn-small',`data-plate="${h(r.plate)}" data-lot="${h(r.lot)}" data-slot="${h(r.slot)}"`) : ''}${action('f-exit','Check out','logout','btn btn-secondary btn-small',`data-ref="${h(r.reference)}" data-plate="${h(r.plate)}"`)}</div></article>`).join('')}</div>` : empty('No active check-ins','Vehicles will appear here after a valid gate entry.','car');
      $('#gate-events').innerHTML = data.events.length ? `<div class="table-wrap"><table><thead><tr><th>Vehicle</th><th>Lot &amp; space</th><th>Time</th><th>Action</th></tr></thead><tbody>${data.events.map((e)=>`<tr><td><strong>${h(e.plate)}</strong><small>${h(e.reference)}</small></td><td>${h(e.lot)} · ${h(e.slot)}</td><td>${h(dateTime(e.time))}</td><td>${badge(e.action)}</td></tr>`).join('')}</tbody></table></div>` : empty('No scans recorded yet','Completed scans appear in the staff activity log.','qr');
    } catch (error) { if (state.page === serial && $('#active-vehicles')) $('#active-vehicles').innerHTML = P.failure(error,refresh('f-gate-reload')); }
  }
  async function verify(token, form) {
    const node = $('#gate-result');
    if (node) node.innerHTML = '';
    const result = await api('/api/staff/gate',{method:'POST',data:{token,action:actionMode}});
    const r = result.reservation;
    if (!form.isConnected) return;
    form.reset();
    if (node) node.innerHTML = `<div class="callout success-box">${ic('checked',20)}<div><strong>${result.action === 'entry' ? 'Entry approved' : 'Exit recorded'}</strong><p>${h(r.plate)} · ${h(r.lot)} · ${h(r.slot)}</p></div></div>`;
    loadGate();
  }
  function decodeLibrary() {
    if (window.jsQR) return Promise.resolve();
    if (!scannerLibrary) {
      scannerLibrary = new Promise((resolve,reject) => {
        const script = document.createElement('script'); script.src = '/static/vendor/jsQR.js';
        script.onload = resolve; script.onerror = () => { scannerLibrary=undefined; reject(new Error('The QR reader could not load.')); };
        document.head.append(script);
      });
    }
    return scannerLibrary;
  }
  function stopCamera() {
    ++cameraSequence;
    clearInterval(cameraTimer); cameraTimer = undefined;
    if (cameraStream) { cameraStream.getTracks().forEach((track)=>track.stop()); cameraStream = undefined; }
    const video = $('#camera-video'); if (video) { video.srcObject = null; video.hidden = true; }
    const prompt = $('.camera-prompt'); if (prompt) prompt.hidden = false;
    const stop = $('.camera-stop'); if (stop) stop.hidden = true;
  }
  async function startCamera() {
    stopCamera();
    const sequence = cameraSequence;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access needs a secure browser tab. You can also paste the manual pass code.');
    try {
      let detector;
      if ('BarcodeDetector' in window) {
        try { if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new BarcodeDetector({formats:['qr_code']}); } catch (_) {}
      }
      if (!detector) await decodeLibrary();
      const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:960}},audio:false});
      const video = $('#camera-video');
      if (!video || sequence !== cameraSequence) { stream.getTracks().forEach((track)=>track.stop()); return; }
      cameraStream = stream;
      $('.camera-prompt').hidden = true; $('.camera-stop').hidden = false; video.hidden = false;
      video.srcObject = stream; await video.play();
      let scanning = false;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      cameraTimer = setInterval(async () => {
        if (sequence !== cameraSequence || video.readyState < 2 || scanning) return;
        scanning = true;
        try {
          let token;
          if (detector) token = (await detector.detect(video)).find((item)=>item.rawValue?.startsWith('PKWY:'))?.rawValue;
          else {
            const scale = Math.min(1, 600 / Math.max(video.videoWidth,video.videoHeight));
            canvas.width = Math.max(1,Math.floor(video.videoWidth*scale)); canvas.height = Math.max(1,Math.floor(video.videoHeight*scale));
            ctx.drawImage(video,0,0,canvas.width,canvas.height);
            token = window.jsQR(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,{inversionAttempts:'attemptBoth'})?.data;
          }
          if (token?.startsWith('PKWY:') && sequence === cameraSequence) {
            stopCamera(); const form = $('#gate-form');
            if (form) { form.elements.token.value = token; form.requestSubmit(); }
          }
        } catch (_) { /* A frame may be unavailable while the video starts. */ }
        finally { scanning = false; }
      },175);
    } catch(error) {
      if (sequence !== cameraSequence) return;
      stopCamera();
      throw new Error(error.name === 'NotAllowedError' ? 'Camera permission was blocked. Open the site in its own browser tab or paste a pass code.' : 'A camera could not start. Paste the pass code to validate it.');
    }
  }
  function confirmExit(ref, plate) {
    modal('Record vehicle exit',`<form id="exit-form" class="stack-form"><div class="form-error" role="alert" hidden></div><p class="body-copy">Confirm that ${h(plate)} has left the lot. This frees the space for later arrivals.</p>${P.formButtons('Record exit','check')}</form>`,{sub:ref});
    bindForm('#exit-form',async()=>{ await api(`/api/staff/gate/${encodeURIComponent(ref)}/exit`,{method:'POST',data:{}}); P.closeModal(); toast('Exit recorded',plate); loadGate(); });
  }

  function lotsPage() {
    return `${head('Lot inventory','Manage campus lots, hourly rates, and individual parking spaces.',action('f-lot-add','Add parking lot','plus','btn btn-primary'))}<div class="inventory-grid" id="inventory-content"><div class="data-panel">${P.loading('Loading inventory…')}</div></div>`;
  }
  async function loadInventory() {
    const serial = state.page;
    try {
      const result = await api('/api/staff/lots');
      if (state.page !== serial || state.path !== '/staff/lots') return;
      campusLots = result.lots;
      renderInventory();
    } catch(error) { if (state.page === serial && $('#inventory-content')) $('#inventory-content').innerHTML = P.failure(error,refresh('f-lots-reload')); }
  }
  function renderInventory() {
    const node = $('#inventory-content'); if (!node) return;
    if (!campusLots.length) { node.innerHTML = `<section class="data-panel">${empty('No parking lots','Create a parking lot and add spaces to open student booking.','parking',action('f-lot-add','Add a lot','plus','btn btn-primary'))}</section>`; return; }
    const active = campusLots.find((l)=>l.id===selectedLot) || campusLots[0];
    selectedLot = active.id;
    node.innerHTML = `<nav class="data-panel inventory-lots" aria-label="Parking lots">${campusLots.map((lot)=>`<button type="button" class="inventory-lot ${lot.id===selectedLot?'active':''}" data-action="f-lot-select" data-id="${lot.id}" aria-pressed="${lot.id===selectedLot}">${lotMark(lot.theme,18)}<span><strong>${h(lot.name)}</strong><small>${lot.open} enabled / ${lot.total}</small></span></button>`).join('')}</nav>
      <section class="data-panel"><div class="panel-top"><div><h2>${h(active.name)}</h2><p>${h(active.location)} · ${h(active.kind)} · ${active.rate ? h(money(active.rate))+' / hr' : 'Free'}</p></div><div class="panel-controls">${action('f-lot-edit','Edit lot','pencil','btn btn-secondary btn-small',`data-id="${active.id}"`)}${action('f-slot-add','Add space','plus','btn btn-primary btn-small',`data-id="${active.id}"`)}</div></div>
      ${active.slots.length ? `<div class="inventory-space-grid">${active.slots.map(s=>`<button type="button" class="inventory-space${s.enabled?'':' is-closed'}" data-action="f-slot-toggle" data-id="${s.id}" aria-label="${s.enabled?'Close':'Reopen'} space ${h(s.code)}"><span><strong>${h(s.code)}</strong>${ic(s.enabled?'unlock':'lock',13)}</span><small>${s.enabled ? h(s.kind) : 'Closed'}</small></button>`).join('')}</div>` : empty('No spaces yet','Add individual spaces before making this lot available to students.','parking')}</section>`;
  }
  function lotForm(id) {
    const current = campusLots.find((l)=>l.id===id);
    modal(current ? 'Edit parking lot' : 'Add parking lot',`<form id="lot-editor" class="stack-form"><div class="form-error" role="alert" hidden></div>
      ${P.input('Lot name','name','text','maxlength="100" required',current?.name)}${P.input('Campus location','location','text','maxlength="160" required',current?.location)}
      <div class="two-col-form">${P.selectField('Lot type','kind',['Outdoor lot','Covered garage','Mixed use'],current?.kind || 'Outdoor lot')}${P.input(`Hourly rate (${boot.currency})`,'rate','number','min="0" max="1000000" step="0.01" required',current ? current.rate/100 : 0)}</div>
      ${P.selectField('Card color','theme',[['violet','Violet'],['sky','Sky blue'],['mint','Mint']],current?.theme || 'violet')}
      ${current ? '' : `<div class="two-col-form">${P.input('Initial spaces','count','number','min="0" max="250" required',12)}${P.input('Space prefix','prefix','text','pattern="[A-Za-z0-9]{1,6}" maxlength="6" required','P')}</div>`}
      <p class="form-note">${ic('info',16)}<span>Use a rate of 0 for free reservations. Rate changes apply to new reservations only.</span></p>${P.formButtons(current ? 'Save changes' : 'Add parking lot','check')}</form>`);
    bindForm('#lot-editor',async(values)=>{
      const result = await api(current ? `/api/staff/lots/${current.id}` : '/api/staff/lots', {method:current?'PATCH':'POST',data:{...values, rate:Math.round(Number(values.rate)*100),...(current ? {} : {count:Number(values.count)})}});
      P.closeModal(); selectedLot = result.lot.id; toast(current?'Lot updated':'Parking lot added',result.lot.name); loadInventory();
    });
  }
  function slotForm(id) {
    const lot = campusLots.find(l=>l.id===id); if (!lot) return;
    modal('Add parking space',`<form id="slot-editor" class="stack-form"><div class="form-error" role="alert" hidden></div>${P.input('Space code','code','text','maxlength="16" placeholder="e.g. P-13" required')}${P.selectField('Space type','kind',boot.slotTypes,'Standard')}${P.formButtons('Add space','plus')}</form>`,{sub:lot.name});
    bindForm('#slot-editor',async(values)=>{ const result = await api(`/api/staff/lots/${id}/slots`,{method:'POST',data:values}); P.closeModal(); toast('Space added',result.slot.code); loadInventory(); });
  }
  function toggleSlot(id) {
    const lot = campusLots.find((l)=>l.slots.some(s=>s.id===id)); if (!lot) return;
    const slot = lot.slots.find((s)=>s.id===id);
    modal(`${slot.enabled?'Close':'Reopen'} space ${slot.code}?`,`<form id="toggle-slot" class="stack-form"><div class="form-error" role="alert" hidden></div><p class="body-copy">${slot.enabled ? 'Students won’t be able to reserve this space while it is closed. A space with an active or future booking cannot be closed.' : 'This space will be available for new reservations again.'}</p>${P.formButtons(slot.enabled?'Close space':'Reopen space',slot.enabled?'lock':'unlock')}</form>`,{sub:lot.name});
    bindForm('#toggle-slot',async()=>{ await api(`/api/staff/slots/${id}`,{method:'PATCH',data:{enabled:!slot.enabled}}); P.closeModal(); toast(slot.enabled?'Space closed':'Space reopened',slot.code); loadInventory(); });
  }

  function violationsPage() {
    return `${head('Violations','Record incidents and follow up on campus parking violations.',action('f-report','Record violation','plus','btn btn-primary'))}
      <div class="stats-grid" id="violation-stats" aria-label="Violation summary"></div>
      <section class="data-panel"><div class="panel-top"><div><h2>Violation log</h2><p>Search by vehicle registration or violation type.</p></div><span class="lot-icon theme-violet">${ic('clipboard',22)}</span></div>
      <div class="staff-toolbar"><label class="search-field">${ic('search',16)}<input id="violation-search" aria-label="Search violation log" placeholder="Search violations…" maxlength="80" value="${h(violationFilter.q)}"></label><select id="violation-status" aria-label="Violation status">${[['all','All statuses'],['open','Open'],['resolved','Resolved']].map(([id,label])=>P.option(id,label,violationFilter.status)).join('')}</select>${refresh('f-violations-reload')}</div>
      <div id="violation-list">${P.loading('Loading violation reports…')}</div></section>`;
  }
  let violationSequence = 0;
  async function loadViolations() {
    const serial = state.page, sequence = ++violationSequence;
    try {
      const result = await api(`/api/staff/violations?${new URLSearchParams(violationFilter)}`);
      if (state.page !== serial || state.path !== '/staff/violations' || violationSequence !== sequence) return;
      reported = result.violations;
      $('#violation-stats').innerHTML = P.stat('flag',result.totals.open,'Open reports') + P.stat('checked',result.totals.resolved,'Resolved','mint') + P.stat('clipboard',result.totals.all,'Total reports','sky');
      $('#violation-list').innerHTML = reported.length ? `<div class="table-wrap"><table><thead><tr><th>Vehicle</th><th>Violation</th><th>Reported</th><th>Status</th><th><span class="sr-only">Follow up</span></th></tr></thead><tbody>${reported.map((v)=>`<tr><td><strong>${h(v.plate)}</strong><small>${h(v.lot)}${v.slot?' · '+h(v.slot):''}</small></td><td class="violation-note"><strong>${h(v.category)}</strong>${v.notes?'<small>'+h(v.notes)+'</small>':''}${v.resolution?'<small class="resolved-text">'+h(v.resolution)+'</small>':''}</td><td>${h(dateTime(v.createdAt))}</td><td>${badge(v.status)}</td><td class="align-right">${v.status==='open'?action('f-resolve','Resolve','check','btn btn-secondary btn-small',`data-id="${v.id}"`):'<span class="muted-text">—</span>'}</td></tr>`).join('')}</tbody></table></div>` : empty('No matching violations','Try another search or status, or record a new incident.','flag');
    } catch(error) { if (state.page === serial && violationSequence === sequence && $('#violation-list')) $('#violation-list').innerHTML=P.failure(error,refresh('f-violations-reload')); }
  }
  async function reportModal(defaults = {}) {
    const key = modal('Record violation',P.loading('Loading parking lots…'));
    try {
      const data = await api('/api/staff/lots'); if (!modalIs(key)) return;
      if (!data.lots.length) { modal('Record violation',empty('Add a lot first','A violation must be associated with a parking lot.','parking',route('/staff/lots','Manage lots','arrow'))); return; }
      const lot = data.lots.find(l=>l.name===defaults.lot) || data.lots[0];
      const slotOptions = (l) => [['','Not specified'],...(l?.slots || []).map((s)=>[s.id,s.code])];
      modal('Record violation',`<form id="report-form" class="stack-form"><div class="form-error" role="alert" hidden></div>${P.input('Vehicle registration','plate','text','maxlength="18" placeholder="e.g. TN30AB1284" required',defaults.plate)}${P.selectField('Violation type','category',boot.violationTypes,defaults.category || boot.violationTypes[0])}
        <div class="two-col-form">${P.selectField('Parking lot','lotId',data.lots.map((item)=>[item.id,item.name]),lot.id)}${P.selectField('Space (optional)','slotId',slotOptions(lot),lot.slots.find(s=>s.code===defaults.slot)?.id || '')}</div>
        ${P.textarea('Notes (optional)','notes','Describe what happened…')}${P.formButtons('Record violation','check')}</form>`,{sub:'This creates a record for parking staff to follow up.'});
      $('#report-form select[name=lotId]').addEventListener('change',(event)=>{
        const next = data.lots.find(l=>l.id===Number(event.target.value));
        $('#report-form select[name=slotId]').innerHTML=slotOptions(next).map(([key,label])=>P.option(key,label,'')).join('');
      });
      bindForm('#report-form',async(values)=>{
        await api('/api/staff/violations',{method:'POST',data:values}); P.closeModal(); toast('Violation recorded',values.plate.toUpperCase());
        if (state.path === '/staff') loadGate(); else loadViolations();
      });
    } catch(error) { if (modalIs(key)) modal('Record violation',P.failure(error)); }
  }
  function resolveModal(id) {
    const report = reported.find((v)=>v.id===id); if (!report) return;
    modal('Resolve violation',`<form id="resolve-form" class="stack-form"><div class="form-error" role="alert" hidden></div><p class="body-copy">Close the ${h(report.category.toLowerCase())} report for ${h(report.plate)}.</p>${P.textarea('Resolution notes (optional)','resolution','Describe how this was resolved…')}${P.formButtons('Mark resolved','check')}</form>`,{sub:`Report #${id} · ${report.lot}`});
    bindForm('#resolve-form',async(values)=>{await api(`/api/staff/violations/${id}/resolve`,{method:'PATCH',data:values}); P.closeModal(); toast('Violation resolved'); loadViolations();});
  }

  function mount(path) {
    if (path === '/staff') {
      bindForm('#gate-form',({token},form)=>verify(token,form));
      loadGate();
    } else if (path === '/staff/lots') loadInventory();
    else if (path === '/staff/violations') {
      $('#violation-search').addEventListener('input',(event)=>{ violationFilter.q=event.target.value.trim(); clearTimeout(searchTimer); searchTimer=setTimeout(loadViolations,245); });
      $('#violation-status').addEventListener('change',(event)=>{ violationFilter.status=event.target.value; loadViolations(); });
      loadViolations();
    }
  }
  function unmount() { stopCamera(); clearTimeout(searchTimer); }
  function render(path) { return path === '/staff/lots' ? lotsPage() : path === '/staff/violations' ? violationsPage() : gatePage(); }
  async function handle(name, el) {
    const id = Number(el.dataset.id);
    if (name === 'f-gate-reload') return loadGate();
    if (name === 'f-lots-reload') return loadInventory();
    if (name === 'f-violations-reload') return loadViolations();
    if (name === 'f-gate-mode') {
      if ($('#gate-form')?.dataset.busy === '1') return;
      actionMode = el.dataset.mode;
      $$('.segment button').forEach(btn=>{btn.classList.toggle('active',btn===el);btn.setAttribute('aria-pressed',String(btn===el));});
      $('#gate-submit span').textContent=actionMode === 'entry' ? 'Verify entry' : 'Record exit';
      $('#gate-result').innerHTML=''; P.errorBox($('#gate-form'),'');
    }
    if (name === 'f-camera-start') return P.busy(el,startCamera);
    if (name === 'f-camera-stop') stopCamera();
    if (name === 'f-exit') return confirmExit(el.dataset.ref,el.dataset.plate);
    if (name === 'f-lot-select') { selectedLot=id; renderInventory(); $(`[data-action=f-lot-select][data-id="${id}"]`)?.focus(); }
    if (name === 'f-lot-add') return lotForm();
    if (name === 'f-lot-edit') return lotForm(id);
    if (name === 'f-slot-add') return slotForm(id);
    if (name === 'f-slot-toggle') return toggleSlot(id);
    if (name === 'f-report') return reportModal();
    if (name === 'f-overstay') return reportModal({plate:el.dataset.plate,lot:el.dataset.lot,slot:el.dataset.slot,category:'Overstay'});
    if (name === 'f-resolve') return resolveModal(id);
  }
  P.staff = {render,mount,unmount,handle};
})();

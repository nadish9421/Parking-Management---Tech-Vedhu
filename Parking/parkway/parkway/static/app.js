'use strict';
(() => {
  const P = window.Parkway;
  const {boot,state,$,ic,h,api,action,modal,toast,route} = P;
  const studentNav = [['/','Find parking','parking'],['/reservations','My reservations','calendar','Bookings'],['/payments','Payment history','wallet','Payments']];
  const resources = [['/guide','Parking guide','book','Guide']];
  const staffNav = [['/staff','Gate scanner','qr','Gate'],['/staff/lots','Lot inventory','layers','Lots'],['/staff/violations','Violations','flag']];
  const roleLabel = () => state.user?.role === 'staff' ? 'Parking staff' : 'Student';
  const isStaff = () => state.user?.role === 'staff';
  const home = () => isStaff() ? '/staff' : '/';
  const brand = (href, mobile = false) => `<a href="${href}" data-route class="${mobile ? 'mobile-brand' : 'brand'}" aria-label="Parkway home"><img src="/static/logo.svg" alt="" width="40" height="40"><span><span class="${mobile ? '' : 'brand-name'}">Parkway</span>${mobile ? '' : '<small class="brand-sub">CAMPUS PARKING</small>'}</span></a>`;
  const navItem = ([path,label,icon,mobile], compact = false) => `<a href="${path}" data-route class="nav-link${path === state.path ? ' active' : ''}" ${path === state.path ? 'aria-current="page"' : ''}>${ic(icon,18)}<span>${h(compact && mobile ? mobile : label)}</span></a>`;
  function switchButton(style = 'nav-link staff-switch') {
    const staff = isStaff();
    return `<button type="button" class="${style}" data-action="demo-switch" data-role="${staff ? 'student' : 'staff'}">${ic(staff ? 'person' : 'shield',18)}<span>${staff ? 'Student view' : 'Staff console'}</span><span class="nav-end">${ic('away',14)}</span></button>`;
  }
  function shell() {
    const nav = isStaff() ? staffNav : studentNav;
    const current = [...nav,...resources].find((entry) => entry[0] === state.path)?.[1] || 'Home';
    const portal = isStaff() ? 'Staff console' : 'Student portal';
    const initials = h(P.initials(state.user.name));
    return `<aside class="sidebar" aria-label="Navigation">${brand(home())}<div class="sidebar-content"><nav aria-label="Primary navigation" class="nav-group"><p class="nav-label">${isStaff() ? 'Operations' : 'Workspace'}</p>${nav.map((it)=>navItem(it)).join('')}</nav>
      ${isStaff() ? '' : `<nav class="nav-group" aria-label="Resources"><p class="nav-label">Resources</p>${resources.map((it)=>navItem(it)).join('')}<button type="button" class="nav-link" data-action="install">${ic('phone',18)}<span>Install app</span></button></nav>`}</div>
      <div class="sidebar-bottom">${state.demo ? switchButton() : ''}<div class="campus-card"><div class="campus-icon">${ic('campus',19)}</div><div><strong>${h(boot.campus)}</strong><small>Main campus</small></div></div></div></aside>
      <div class="workspace"><header class="topbar">${brand(home(),true)}<div class="breadcrumbs">${ic(isStaff() ? 'shield' : 'grid',16)}<span>${portal}</span>${ic('chevron',12)}<strong>${h(current)}</strong></div>
      <div class="top-actions">${isStaff() ? '' : `<button class="icon-btn bell-btn" type="button" data-action="notes" aria-label="Notifications" aria-expanded="false" aria-controls="top-popover">${ic('bell',18)}<span class="bell-dot" hidden></span></button><span class="header-divider" aria-hidden="true"></span>`}
        <button class="account-trigger" type="button" data-action="account" aria-label="Account menu" aria-expanded="false" aria-controls="top-popover"><span class="avatar${isStaff() ? ' avatar-staff' : ''}">${initials}</span><span class="account-text"><span class="account-name">${h(state.user.name)}</span><span class="account-role">${roleLabel()}</span></span>${ic('down',14)}</button></div><div class="popover" id="top-popover" hidden></div></header>
      <main class="main" id="content" tabindex="-1">${isStaff() ? P.staff.render(state.path) : P.student.render(state.path)}</main></div>
      <nav class="mobile-nav" aria-label="Mobile navigation">${[...nav,...(isStaff() ? [] : resources)].map((it)=>navItem(it,true)).join('')}</nav>`;
  }
  function signInPage() {
    return `<main class="sign-layout" id="content" tabindex="-1"><section class="sign-card">${brand('/signin')}<h1>Sign in to Parkway</h1><p>Use the account provided by your campus parking office.</p>
      <form id="signin-form" class="stack-form"><div class="form-error" hidden role="alert"></div>${P.input('Campus email','email','email','maxlength="200" autocomplete="username" required')}${P.input('Password','password','password','maxlength="200" autocomplete="current-password" required')}<button class="btn btn-primary" type="submit"><span>Sign in</span>${ic('arrow',17)}</button></form>
      ${state.demo ? `<div class="sign-demo"><span>Try the sample campus without an account.</span>${action('demo-switch','Student demo','person','btn btn-secondary btn-small','data-role="student"')}${action('demo-switch','Staff demo','shield','btn btn-secondary btn-small','data-role="staff"')}</div>`:''}</section></main>`;
  }
  function canonical(path) {
    if (!state.user) return '/signin';
    const routes = isStaff() ? staffNav : [...studentNav,...resources];
    return routes.some((entry)=>entry[0] === path) ? path : home();
  }
  function render() {
    P.student.unmount(); P.staff.unmount();
    state.popover = null;
    ++state.page;
    $('#app').innerHTML = state.user ? shell() : signInPage();
    const title = [...studentNav,...resources,...staffNav].find((it)=>it[0]===state.path)?.[1] || 'Sign in';
    document.title = `${title} · Parkway`;
    if (state.user) {
      if (isStaff()) P.staff.mount(state.path);
      else { P.student.mount(state.path); refreshNotes(); }
    } else {
      P.bindForm('#signin-form', async (values) => {
        const result = await api('/api/auth/sign-in',{method:'POST',data:values});
        changeAccount(result);
      });
    }
  }
  function navigate(wanted, options = {}) {
    const path = canonical(wanted);
    const different = location.pathname !== path;
    if (different) history[options.replace ? 'replaceState' : 'pushState'](null,'',path);
    if (state.path !== path || options.force) {
      P.closeModal(); state.path = path;
      render();
      if (!options.noScroll) window.scrollTo(0,0);
    } else closePopover();
  }
  function changeAccount(result) {
    state.user = result.user; state.csrf = result.csrf; state.notes = null;
    navigate(result.user ? home() : '/signin',{replace:true,force:true});
  }
  function closePopover() {
    const pop = $('#top-popover');
    if (pop) pop.hidden = true;
    const old = $(`.topbar button[data-action="${state.popover || 'none'}"]`);
    old?.setAttribute('aria-expanded','false');
    state.popover = null;
  }
  function setPopover(tab, markup) {
    const pop = $('#top-popover'); if (!pop) return;
    if (state.popover && state.popover !== tab) closePopover();
    state.popover = tab;
    pop.hidden = false; pop.innerHTML = markup;
    $(`.topbar button[data-action="${tab}"]`)?.setAttribute('aria-expanded','true');
  }
  function account() {
    if (state.popover === 'account') { closePopover(); return; }
    setPopover('account',`<div class="popover-title"><strong>${h(state.user.name)}</strong><small>${state.demo ? `${roleLabel()} demo account` : h(state.user.email)}</small></div>
      ${isStaff() ? '' : action('profile','Vehicle profile','car','popover-btn')}${isStaff() ? '' : action('install','Install app','phone','popover-btn')}
      ${state.demo ? switchButton('popover-btn') : ''}${action('sign-out','Sign out','logout','popover-btn')}`);
  }
  function profile() {
    closePopover();
    modal('Vehicle profile',`<form id="profile-form" class="stack-form"><div class="form-error" role="alert" hidden></div>
      ${P.input('Campus email','email','email','readonly',state.user.email)}${P.input('Vehicle registration','plate','text','maxlength="18" placeholder="e.g. TN30AB1284" required',state.user.plate)}
      <p class="form-note">${ic('info',16)}<span>This is your default for new reservations. Existing passes keep their original registration.</span></p>${P.formButtons('Save vehicle','check')}</form>`,{sub:state.user.name});
    P.bindForm('#profile-form',async(values)=>{
      const result = await api('/api/profile',{method:'PATCH',data:{plate:values.plate}}); state.user = result.user;
      P.closeModal(); toast('Vehicle saved');
    });
  }
  const notesKey = () => `parkway-seen-${state.user?.id}`;
  const seenNotes = () => { try { return new Set(JSON.parse(localStorage.getItem(notesKey()) || '[]')); } catch (_) { return new Set(); } };
  function showDot() {
    const dot = $('.bell-dot'); if (!dot) return;
    const seen = seenNotes();
    dot.hidden = !state.notes?.some((item)=>!seen.has(item.id));
  }
  function noteMarkup() {
    return `<div class="popover-title"><strong>Notifications</strong><small>Updates about your campus parking.</small></div>${state.notes?.length ? state.notes.map((entry,i)=>`<button type="button" class="popover-btn" data-action="view-note" data-index="${i}"><span class="note-icon">${ic(entry.kind==='violation'?'flag':'calendar',17)}</span><span>${h(entry.title)}<small>${h(entry.text)} · ${h(P.shortDate(entry.date))}</small></span></button>`).join('') : '<p class="no-notes">No new parking updates.</p>'}`;
  }
  async function refreshNotes() {
    if (state.user?.role !== 'student') return;
    const uid = state.user.id;
    try {
      const result = await api('/api/student/notifications');
      if (state.user?.id !== uid) return;
      state.notes = result.notifications;
      showDot();
      if (state.popover === 'notes') markNotes();
    } catch (error) {
      if (state.popover === 'notes' && state.user?.id === uid) setPopover('notes',`<div class="popover-title"><strong>Notifications</strong></div><p class="no-notes">${h(error.message)}</p>`);
    }
  }
  function markNotes() {
    const seen = new Set([...seenNotes(),...(state.notes || []).map(item=>item.id)]);
    try { localStorage.setItem(notesKey(),JSON.stringify([...seen].slice(-120))); } catch (_) {}
    setPopover('notes',noteMarkup());
    showDot();
  }
  function notifications() {
    if (state.popover === 'notes') { closePopover(); return; }
    if (state.notes) markNotes(); else setPopover('notes',P.loading('Checking for updates…'));
    refreshNotes();
  }
  function viewNote(index) {
    const entry = state.notes?.[index]; if (!entry) return;
    closePopover();
    if (entry.kind === 'booking') P.student.reservationDetail(entry.reference);
    else {
      const v = entry.violation;
      modal('Parking violation',`<div class="checkout-details"><div class="detail-pair"><span>Category</span><strong>${h(v.category)}</strong></div><div class="detail-pair"><span>Lot</span><strong>${h(v.lot)}${v.slot ? ' · '+h(v.slot):''}</strong></div><div class="detail-pair"><span>Vehicle</span><strong>${h(v.plate)}</strong></div><div class="detail-pair"><span>Recorded</span><strong>${h(P.dateTime(v.createdAt))}</strong></div></div><p class="body-copy">${h(v.notes || 'Contact the campus parking office for details.')}</p>`,{sub:`Report #${v.id}`});
    }
  }
  async function install() {
    closePopover();
    if (state.installEvent) {
      const event = state.installEvent; state.installEvent = null;
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === 'accepted') toast('Parkway added', 'Open it from your home screen.');
      return;
    }
    if (matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
      modal('Parkway is installed','<p class="body-copy">You’re using the installed student app. An internet connection is needed to reserve spaces and load passes.</p>'); return;
    }
    modal('Install the student app',`<p class="body-copy">Open Parkway in your phone’s browser on the campus HTTPS site. Add it to your home screen without an app store.</p><div class="install-steps"><div><strong>iPhone or iPad</strong><p>In Safari, tap Share, then Add to Home Screen.</p></div><div><strong>Android</strong><p>In Chrome, open the menu and tap Install app or Add to Home screen.</p></div></div>`,{mark:'<span class="lot-icon theme-violet">'+ic('phone',24)+'</span>'});
  }
  async function globalAction(name, el) {
    if (name.startsWith('s-')) return P.student.handle(name,el);
    if (name.startsWith('f-')) return P.staff.handle(name,el);
    if (name === 'account') account();
    if (name === 'notes') notifications();
    if (name === 'view-note') viewNote(Number(el.dataset.index));
    if (name === 'profile') profile();
    if (name === 'install') return install();
    if (name === 'close-modal') P.closeModal();
    if (name === 'dismiss-toast') $('#toast-region').replaceChildren();
    if (name === 'demo-switch') return P.busy(el,async()=>{
      const result = await api('/api/demo/switch',{method:'POST',data:{role:el.dataset.role}});
      changeAccount(result);
      toast(`${result.user.role === 'staff' ? 'Staff' : 'Student'} demo`, `Signed in as ${result.user.name}.`);
    });
    if (name === 'sign-out') return P.busy(el,async()=>{
      const result = await api('/api/auth/sign-out',{method:'POST',data:{}}); changeAccount(result);
    });
  }
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-route]');
    if (link && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0) {
      event.preventDefault(); navigate(link.pathname);
      $('#content')?.focus({preventScroll:true});
      return;
    }
    const trigger = event.target.closest('[data-action]');
    if (trigger && !trigger.disabled) {
      globalAction(trigger.dataset.action,trigger).catch((error)=>toast('Couldn’t complete the action',error.message,'error'));
    }
    if (state.popover && !event.target.closest('.topbar')) closePopover();
  });
  document.addEventListener('keydown',(event)=>{ if (event.key === 'Escape' && state.popover) closePopover(); });
  P.dialog.addEventListener('click',(event)=>{
    if (event.target !== P.dialog) return;
    const r = P.dialog.getBoundingClientRect();
    if (event.clientX < r.x || event.clientX > r.right || event.clientY < r.y || event.clientY > r.bottom) P.closeModal();
  });
  window.addEventListener('popstate',()=>navigate(location.pathname,{replace:true}));
  window.addEventListener('beforeinstallprompt',(event)=>{event.preventDefault(); state.installEvent=event;});
  window.addEventListener('pagehide',()=>{ P.student.unmount(); P.staff.unmount(); });
  window.addEventListener('pageshow',(event)=>{ if (event.persisted) navigate(location.pathname,{replace:true,force:true,noScroll:true}); });
  window.addEventListener('online',()=>P.student.refreshAvailability());
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) P.student.refreshAvailability(); });
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(()=>{});
  P.navigate = navigate; P.refreshNotes = refreshNotes;
  navigate(location.pathname,{replace:true,noScroll:true});
})();

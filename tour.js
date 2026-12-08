/* First-visit guided tour: a spotlight, a short explanation, and Next / Back / Skip.
   Steps are plain data (TOUR_STEPS) so wording or targets can be changed without touching the logic.
   Seen-state lives in localStorage ('fchs-tour-seen'); the header "Take the tour" button replays it. */
(function () {
  const SEEN_KEY = 'fchs-tour-seen';
  const TOUR_STEPS = [
    { title: 'Welcome to the Course Planner', text: 'Take a one-minute tour of how to explore courses, build your schedule, and check your progress. Your plan is saved on this device only.' },
    { targets: ['.filter-row'], title: 'Find courses', text: 'Search by name, or open Filters for AP, dual credit, STEM, diploma requirements and more. The department list on the left narrows things down too.' },
    { firstOf: ['#catalog .course-row', '#catalog'], title: 'Open a course', text: 'Click any course to see its description, grade levels and prerequisites. Tap the heart to save it to your Favorites without adding it to a schedule.' },
    { targets: ['#yearTabs', '#scheduleTray'], title: 'Build your schedule', text: 'Each year has its own schedule. Use "Add to Schedule" on a course; it lands in Semester 1 or 2 (up to 7 per semester, extras go to Alternates). If a course has a prerequisite, the planner asks whether you have taken it or want to add it to an earlier year.' },
    { targets: ['nav.view-tabs'], title: 'Check your progress', text: 'Indiana Diploma Progress shows how your courses add up against graduation requirements and readiness seals. Indiana College Core Progress tracks dual credit and AP toward the 30-credit block. Click any requirement to see which courses count.' },
    { targets: ['#whoBtn'], title: 'Keep more than one plan', text: 'Click My Plan to add another schedule, such as one for a sibling or a "what if" version, and switch between them. Use the pencil to rename a plan. Plans are saved on this device, with no password.' },
    { targets: ['#printOpenBtn', '#shareOpenBtn'], title: 'Save and share', text: 'Print / Save makes a copy of your plan, and Share Link sends a read-only snapshot. This planner is for planning only; always confirm your final plan with your counselor.' }
  ];

  let idx = 0, root = null, spot = null, card = null, lastFocus = null, active = false;

  function visibleEl(sel) {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return (r.width > 0 && r.height > 0) ? el : null;
  }
  // step.targets: spotlight the union of all of these; step.firstOf: spotlight the first one that exists
  function targetRect(step) {
    let found = [];
    if (step.targets) step.targets.forEach(sel => { const e = visibleEl(sel); if (e) found.push(e); });
    else if (step.firstOf) { for (const sel of step.firstOf) { const e = visibleEl(sel); if (e) { found = [e]; break; } } }
    if (!found.length) return null;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    found.forEach(e => { const q = e.getBoundingClientRect(); l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); });
    return { left: l, top: t, width: r - l, height: b - t, el: found[0] };
  }

  function build() {
    root = document.createElement('div');
    root.className = 'tour-root';
    root.innerHTML = '<div class="tour-block"></div><div class="tour-spot" style="display:none"></div>' +
      '<div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText" tabindex="-1">' +
      '<p class="tour-step" id="tourStep"></p><h2 id="tourTitle"></h2><p id="tourText"></p>' +
      '<div class="tour-actions"><button type="button" class="tour-skip" id="tourSkip">Skip tour</button><span class="tour-spacer"></span>' +
      '<button type="button" class="tour-back" id="tourBack">Back</button><button type="button" class="tour-next" id="tourNext">Next</button></div></div>';
    document.body.appendChild(root);
    spot = root.querySelector('.tour-spot'); card = root.querySelector('.tour-card');
    root.querySelector('#tourSkip').addEventListener('click', () => end());
    root.querySelector('#tourBack').addEventListener('click', () => go(idx - 1));
    root.querySelector('#tourNext').addEventListener('click', () => (idx >= TOUR_STEPS.length - 1 ? end() : go(idx + 1)));
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
  }

  function onKey(e) {
    if (!active) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (idx < TOUR_STEPS.length - 1) go(idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); if (idx > 0) go(idx - 1); }
    else if (e.key === 'Tab') { // keep focus inside the tour card
      const f = card.querySelectorAll('button'); const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  function place() {
    if (!active) return;
    const step = TOUR_STEPS[idx], rect = targetRect(step);
    const vw = window.innerWidth, vh = window.innerHeight, pad = 8, gap = 14;
    if (!rect) { spot.style.display = 'none'; card.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);'; return; }
    spot.style.display = 'block';
    spot.style.left = (rect.left - pad) + 'px'; spot.style.top = (rect.top - pad) + 'px';
    spot.style.width = (rect.width + pad * 2) + 'px'; spot.style.height = (rect.height + pad * 2) + 'px';
    if (vw < 640) { card.style.cssText = 'left:12px;right:12px;bottom:12px;top:auto;transform:none;width:auto;'; return; }
    const cw = Math.min(380, vw - 24), ch = card.offsetHeight;
    const below = vh - (rect.top + rect.height + pad) - gap, above = rect.top - pad - gap;
    let top;
    if (below >= ch) top = rect.top + rect.height + pad + gap;
    else if (above >= ch) top = rect.top - pad - gap - ch;
    else top = Math.max(12, vh - ch - 12); // little room either way: dock at the bottom of the screen
    let left = Math.min(Math.max(12, rect.left), vw - cw - 12);
    card.style.cssText = `left:${left}px;top:${top}px;width:${cw}px;transform:none;`;
  }

  function go(n) {
    idx = Math.max(0, Math.min(TOUR_STEPS.length - 1, n));
    const step = TOUR_STEPS[idx];
    document.getElementById('tourStep').textContent = `Step ${idx + 1} of ${TOUR_STEPS.length}`;
    document.getElementById('tourTitle').textContent = step.title;
    document.getElementById('tourText').textContent = step.text;
    document.getElementById('tourBack').style.visibility = idx === 0 ? 'hidden' : 'visible';
    document.getElementById('tourNext').textContent = idx === TOUR_STEPS.length - 1 ? 'Done' : (idx === 0 ? 'Start tour' : 'Next');
    const rect = targetRect(step);
    if (rect && rect.el && window.innerWidth < 640) rect.el.scrollIntoView({ block: 'start', behavior: 'auto' });
    else if (rect && rect.el && (rect.top < 0 || rect.top + rect.height > window.innerHeight)) rect.el.scrollIntoView({ block: 'center', behavior: 'auto' });
    place();
    document.getElementById('tourNext').focus({ preventScroll: true });
  }

  function end() {
    active = false;
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) {}
    if (root) { root.remove(); root = null; }
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
  }

  function start() {
    if (active) return;
    // wait for the catalog to draw so the "course" step has something to point at
    let tries = 0;
    const kick = () => {
      if (!document.querySelector('#catalog .course-row') && tries++ < 40) return setTimeout(kick, 150);
      if (active) return;
      const setup = document.getElementById('setupOverlay');
      if (setup && setup.style.display !== 'none') return; // grade picker is open: finishSetup will call us again
      document.querySelectorAll('.detail-panel.open').forEach(p => p.classList.remove('open'));
      lastFocus = document.activeElement; active = true; build(); go(0);
    };
    kick();
  }

  function maybeStart() {
    let seen = false;
    try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch (e) {}
    if (!seen) start();
  }

  window.FCTour = { start, maybeStart, steps: TOUR_STEPS };
})();

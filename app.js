const REQUIREMENT_LABELS = {
  'english.english9': 'English 9 (required)',
  'english.communications_focused': 'Communications-Focused English',
  'english.additional_english': 'Additional English',
  'math.algebra1_required': 'Algebra I (required)',
  'math.personal_finance': 'Personal Finance (required)',
  'math.additional_credits': 'Additional Math',
  'stem.biology1_required': 'Biology I (required)',
  'stem.computer_science': 'Computer Science (required)',
  'stem.additional_science': 'Additional Science',
  'stem.stem_focused': 'STEM-Focused',
  'ss.us_history': 'U.S. History (required)',
  'ss.us_government': 'U.S. Government (required)',
  'ss.world_perspectives': 'World Perspectives',
  'pe.physical_education': 'Physical Education (required)',
  'pe.health_wellness': 'Health & Wellness (required)',
  'cc.preparing_for_college_careers': 'Preparing for College & Careers (required)',
  'personalized_electives': 'Personalized Elective'
};

let diplomaRules = null;
let iccRules = null;

let allCourses = []; // flattened, each tagged with department label
let coursesById = {};
let currentDetailId = null;

const GRADES = [9, 10, 11, 12];
let GRADE_POLICY = { allow_later_grades: true }; // overwritten from data/rules.json (grade_policy)
const JH_KEY = 'JH';
const ALL_YEAR_KEYS = [JH_KEY, 9, 10, 11, 12];
const GRADE_LABELS = { JH: 'Junior High', 9: '9th Grade', 10: '10th Grade', 11: '11th Grade', 12: '12th Grade' };

/* =========================================================
   PROFILES (parent/family support - named local profiles, no accounts/passwords)
   ========================================================= */
function getProfiles() {
  try { return JSON.parse(localStorage.getItem('fchs-profiles') || '[]'); } catch (e) { return []; }
}
function saveProfilesList(list) { try { localStorage.setItem('fchs-profiles', JSON.stringify(list)); } catch (e) {} }
function getActiveProfileId() { return localStorage.getItem('fchs-active-profile') || 'default'; }
function setActiveProfileIdRaw(id) { try { localStorage.setItem('fchs-active-profile', id); } catch (e) {} }
function profileKey(base) {
  const pid = getActiveProfileId();
  return pid === 'default' ? base : `fchs-profile-${pid}-${base}`;
}
function getDefaultProfileName() {
  return localStorage.getItem('fchs-default-profile-name') || 'My Plan';
}
function setDefaultProfileName(name) {
  try { localStorage.setItem('fchs-default-profile-name', name); } catch (e) {}
}
function activeProfileName() {
  const pid = getActiveProfileId();
  if (pid === 'default') return getDefaultProfileName();
  const p = getProfiles().find(p => p.id === pid);
  return p ? p.name : getDefaultProfileName();
}

let mode = localStorage.getItem(profileKey('fchs-mode')); // 'quick' | 'builder' | null (not yet chosen)
let currentGrade = Number(localStorage.getItem(profileKey('fchs-current-grade'))) || 9;
let favorites = loadFavorites(); // course ids the student saved with the heart (not part of any schedule)
let yearData = loadYearData(); // { JH: {...}, 9: {schedule, alternates, status}, 10: {...}, 11: {...}, 12: {...} }
let activeGrade = mode === 'builder' ? currentGrade : 9;

// `schedule` and `alternates` always point at the ACTIVE year's arrays. All the existing
// schedule-editing logic below reads/writes these two variables directly; switchYear() re-points them.
let schedule = yearData[activeGrade].schedule;
let alternates = yearData[activeGrade].alternates;

function loadFavorites() {
  try {
    const a = JSON.parse(localStorage.getItem(profileKey('fchs-favorites')) || '[]');
    return Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
  } catch (e) { return []; }
}
function saveFavorites() { try { localStorage.setItem(profileKey('fchs-favorites'), JSON.stringify(favorites)); } catch (e) {} }
function isFavorite(id) { return favorites.indexOf(id) !== -1; }
function toggleFavorite(id) {
  if (typeof readOnlyPayload !== 'undefined' && readOnlyPayload) return; // shared view is read-only
  favorites = isFavorite(id) ? favorites.filter(x => x !== id) : favorites.concat([id]);
  saveFavorites();
  if (typeof refreshFavoritesUI === 'function') refreshFavoritesUI();
}

function loadYearData() {
  try {
    const raw = localStorage.getItem(profileKey('fchs-yeardata'));
    if (raw) {
      const parsed = JSON.parse(raw);
      ALL_YEAR_KEYS.forEach(g => { if (!parsed[g]) parsed[g] = { schedule: [], alternates: [], status: g === JH_KEY ? 'completed' : 'planned' }; });
      return parsed;
    }
  } catch (e) { /* fall through to migration */ }

  const data = {};
  ALL_YEAR_KEYS.forEach(g => { data[g] = { schedule: [], alternates: [], status: g === JH_KEY ? 'completed' : 'planned' }; });

  // Migration: earlier versions of this site (before the profile system existed) stored one flat
  // schedule with no year concept. Only the default profile can ever have this old data - a newly
  // created child profile never existed before profiles did, so it has nothing to migrate.
  if (getActiveProfileId() === 'default') {
    let legacySchedule = [], legacyAlternates = [];
    try {
      const rawS = localStorage.getItem('fchs-schedule');
      if (rawS) {
        let p = JSON.parse(rawS);
        if (p.length && typeof p[0] === 'string') p = p.map(id => ({ id, semester: 1 }));
        legacySchedule = p;
      }
      const rawA = localStorage.getItem('fchs-alternates');
      if (rawA) legacyAlternates = JSON.parse(rawA);
    } catch (e) { /* ignore */ }
    if (legacySchedule.length || legacyAlternates.length) {
      data[9].schedule = legacySchedule;
      data[9].alternates = legacyAlternates;
    }
  }
  return data;
}
function persistYearData() {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status };
  try { localStorage.setItem(profileKey('fchs-yeardata'), JSON.stringify(yearData)); } catch (e) {}
}
function saveAll() {
  persistYearData();
  renderScheduleTray();
  updateAddBtn();
  refreshCatalogView();
}

function isFullYear(c) { return c.semesters === 2; }
function hasVariableDuration(c) {
  return typeof c.semesters === 'string' && /1/.test(c.semesters) && /2/.test(c.semesters);
}
function entryIsFullYear(entry, c) { return isFullYear(c) || !!entry.fullYearOverride; }
function inSchedule(id) { return schedule.some(e => e.id === id); }
function inAlternates(id) { return alternates.some(e => e.id === id); }

function semesterCount(sem) {
  return schedule.filter(e => {
    const c = coursesById[e.id];
    if (!c) return false;
    return entryIsFullYear(e, c) || e.semester === sem; // full-year courses occupy a period in both semesters
  }).length;
}
function semesterCap() {
  // Junior High is just a log of credits already earned, not a real 7-period schedule - no cap applies.
  return activeGrade === JH_KEY ? Infinity : 7;
}

// Grade-parameterized versions, for checking capacity in a year OTHER than the currently active one (used by moveToYear)
function semesterCountForYear(grade, sem) {
  return yearData[grade].schedule.filter(e => {
    const c = coursesById[e.id];
    return c && (entryIsFullYear(e, c) || e.semester === sem);
  }).length;
}
function semesterCapForYear(grade) {
  return grade === JH_KEY ? Infinity : 7;
}

function moveToYear(instanceId, targetGrade) {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits first
  const fromGrade = activeGrade;
  if (String(targetGrade) === String(fromGrade)) return;

  let entry = yearData[fromGrade].schedule.find(e => e.instanceId === instanceId);
  let fromAlternates = false;
  if (!entry) { entry = yearData[fromGrade].alternates.find(e => e.instanceId === instanceId); fromAlternates = true; }
  if (!entry) return;
  const c = coursesById[entry.id];

  if (!fromAlternates && !confirmRemoval(entry.id, 'Moving')) return;

  const gcMove = gradeCheck(entry.id, targetGrade);
  if (!gcMove.ok) { alert(gcMove.reason); return; }
  if (!confirmConditionalGrade(gcMove)) return;

  resolvePrereqs(entry.id, targetGrade, entry.assumed || [], newAssumed => {
    if (newAssumed.length) entry.assumed = (entry.assumed || []).concat(newAssumed);

    // Remove from source year
    if (fromAlternates) yearData[fromGrade].alternates = yearData[fromGrade].alternates.filter(e => e.instanceId !== instanceId);
    else yearData[fromGrade].schedule = yearData[fromGrade].schedule.filter(e => e.instanceId !== instanceId);

    // Place into target year: schedule if there's room, otherwise alternates
    const full = isFullYear(c);
    const cap = semesterCapForYear(targetGrade);
    if (full) {
      if (semesterCountForYear(targetGrade, 1) < cap && semesterCountForYear(targetGrade, 2) < cap) yearData[targetGrade].schedule.push(entry);
      else yearData[targetGrade].alternates.push(entry);
    } else {
      const tSched = yearData[targetGrade].schedule;
      if (semesterCountForYear(targetGrade, 1) < cap && semesterAllowed(tSched, entry.id, 1)) { entry.semester = 1; tSched.push(entry); }
      else if (semesterCountForYear(targetGrade, 2) < cap && semesterAllowed(tSched, entry.id, 2)) { entry.semester = 2; tSched.push(entry); }
      else yearData[targetGrade].alternates.push(entry);
    }

    schedule = yearData[activeGrade].schedule;
    alternates = yearData[activeGrade].alternates;
    saveAll();
  });
}

function nextInstanceId() {
  let counter = Number(localStorage.getItem(profileKey('fchs-instance-counter'))) || 1;
  localStorage.setItem(profileKey('fchs-instance-counter'), String(counter + 1));
  return counter;
}
function backfillInstanceIds() {
  let changed = false;
  ALL_YEAR_KEYS.forEach(g => {
    [...yearData[g].schedule, ...yearData[g].alternates].forEach(e => {
      if (!e.instanceId) { e.instanceId = nextInstanceId(); changed = true; }
    });
  });
  if (changed) try { localStorage.setItem(profileKey('fchs-yeardata'), JSON.stringify(yearData)); } catch (e) {}
}

const SHARED_POOLS = { pe_elective: { max_credits: 8, label: 'combined Elective PE courses' } };

function lifetimeCount(id) {
  return allYearsSchedules().filter(e => e.id === id).length;
}
function lifetimeCredits(id) {
  const c = coursesById[id];
  return lifetimeCount(id) * parseCredits(c);
}
function sharedPoolCredits(poolId) {
  return allYearsSchedules().reduce((sum, e) => {
    const c = coursesById[e.id];
    if (c && c.shared_pool === poolId) sum += parseCredits(c);
    return sum;
  }, 0);
}

const YEAR_ORDER = { JH: 0, 9: 1, 10: 2, 11: 3, 12: 4 };
function coursesTakenThroughYear(uptoGrade) {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits first
  const maxOrder = YEAR_ORDER[uptoGrade];
  const ids = new Set();
  ALL_YEAR_KEYS.forEach(g => {
    if (YEAR_ORDER[g] <= maxOrder) yearData[g].schedule.forEach(e => ids.add(e.id));
  });
  return ids;
}
// A prerequisite is identified by a key: the course id, or "any:id1|id2" for "one of these courses".
function prereqKey(p) { return typeof p === 'string' ? p : 'any:' + (p.courses || []).join('|'); }
function assumedHas(assumed, key) { return (assumed || []).some(a => a.key === key); }
// Course prerequisites not yet on the plan by targetGrade. `assumed` = prerequisites the student marked "I've already taken this".
function unmetPrereqItems(courseId, targetGrade, assumed) {
  const c = coursesById[courseId], out = [];
  if (!c || !c.prerequisites || !c.prerequisites.length) return out;
  const taken = coursesTakenThroughYear(targetGrade);
  const titleOf = pid => coursesById[pid] ? coursesById[pid].title : pid;
  c.prerequisites.forEach(p => {
    const key = prereqKey(p);
    if (assumedHas(assumed, key)) return;
    if (typeof p === 'string') {
      if (!taken.has(p)) out.push({ key, courses: [p], title: titleOf(p) });
    } else if (p.type === 'any_of') {
      const ids = p.courses || [];
      if (!ids.some(pid => taken.has(pid))) out.push({ key, courses: ids, title: ids.map(titleOf).join(' or ') });
    }
    // type 'requirement' (audition, teacher recommendation, application, etc.) can't be verified from course data - skipped, never blocks
  });
  return out;
}
function unmetPrerequisites(courseId, targetGrade, assumed) {
  return unmetPrereqItems(courseId, targetGrade, assumed).map(i => i.title);
}

// Retroactive check: which currently-scheduled courses would lose their only source of a prerequisite if courseId were removed?
function coursesThatWouldBreak(courseId) {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits first
  const broken = [];
  ALL_YEAR_KEYS.forEach(g => {
    const takenInYear = coursesTakenThroughYear(g); // includes courseId itself, since it hasn't been removed yet
    yearData[g].schedule.forEach(e => {
      if (e.id === courseId) return;
      const dep = coursesById[e.id];
      if (!dep || !dep.prerequisites) return;
      dep.prerequisites.forEach(p => {
        if (assumedHas(e.assumed, prereqKey(p))) return; // student said they already took it elsewhere
        if (typeof p === 'string' && p === courseId) {
          broken.push({ id: e.id, title: dep.title, year: g });
        } else if (p.type === 'any_of' && (p.courses || []).includes(courseId)) {
          const otherCourseSatisfies = p.courses.some(pid => pid !== courseId && takenInYear.has(pid));
          if (!otherCourseSatisfies) broken.push({ id: e.id, title: dep.title, year: g });
        }
      });
    });
  });
  return broken;
}
function confirmRemoval(courseId, actionWord) {
  actionWord = actionWord || 'Removing';
  const broken = coursesThatWouldBreak(courseId);
  if (!broken.length) return true;
  const c = coursesById[courseId];
  const list = broken.map(b => `${b.title} (${GRADE_LABELS[b.year]})`).join(', ');
  return confirm(`${actionWord} ${c.title} will leave these courses without their required prerequisite: ${list}. Continue anyway?`);
}

// Courses like Study Hall can be taken many times in total but only once per semester (repeatable.per_semester_max).
function semesterAllowed(schedArr, id, sem) {
  const c = coursesById[id];
  const lim = c && c.repeatable && c.repeatable.per_semester_max;
  if (!lim) return true;
  return schedArr.filter(e => e.id === id && (e.semester === 2 ? 2 : 1) === sem).length < lim;
}

// Grade-level eligibility (course guide "Grade Level(s)"). Junior High logs are never restricted.
// A grade written as an exception in the guide, e.g. "(10 with AP World History)", is allowed only after the student confirms the condition.
function gradeCheck(id, grade) {
  const c = coursesById[id];
  if (!c || grade === JH_KEY || !Array.isArray(c.grades) || !c.grades.length) return { ok: true };
  const g = Number(grade);
  const earliest = Math.min.apply(null, c.grades);
  const listed = c.grades.indexOf(g) !== -1;
  // Site rule (data/rules.json grade_policy): the guide's grade level is the earliest grade; later grades are allowed.
  const laterOk = GRADE_POLICY.allow_later_grades !== false && g > earliest;
  if (!listed && !laterOk) {
    return { ok: false, reason: `${c.title} is offered for grade level(s) ${c._grades_text || c.grades.join(', ')}, so it can't be added to a ${GRADE_LABELS[grade]} schedule${GRADE_POLICY.allow_later_grades !== false ? ' (courses can be taken in a later grade, but not an earlier one)' : ''}. Talk with your counselor if you think an exception applies.` };
  }
  const cond = (c.conditional_grades || []).find(x => x.grade === g);
  if (cond) return { ok: true, conditional: true, note: cond.note, title: c.title, grade: g };
  return { ok: true };
}
function confirmConditionalGrade(gc) {
  return !gc.conditional || confirm(`Per the course guide, ${gc.title} is open to ${GRADE_LABELS[gc.grade]} students only ${gc.note}. Does that apply to you? Click OK to add it anyway.`);
}

function canAddInstance(id) {
  const c = coursesById[id];
  const gc = gradeCheck(id, activeGrade);
  if (!gc.ok) return { allowed: false, reason: gc.reason };
  if (c.shared_pool && SHARED_POOLS[c.shared_pool]) {
    const pool = SHARED_POOLS[c.shared_pool];
    if (sharedPoolCredits(c.shared_pool) + parseCredits(c) > pool.max_credits) {
      return { allowed: false, reason: `Adding this would exceed the ${pool.max_credits}-credit cap across ${pool.label}.` };
    }
  }
  if (c.single_take_only && lifetimeCount(id) >= 1) {
    return { allowed: false, reason: 'This course can only be taken once during high school.' };
  }
  if (c.repeatable) {
    if (c.repeatable.max_times && lifetimeCount(id) >= c.repeatable.max_times) {
      return { allowed: false, reason: `Already taken the maximum ${c.repeatable.max_times} times.` };
    }
    if (c.repeatable.max_credits && lifetimeCredits(id) + parseCredits(c) > c.repeatable.max_credits) {
      return { allowed: false, reason: `Adding this would exceed the ${c.repeatable.max_credits}-credit cap for this course.` };
    }
    return { allowed: true };
  }
  // Default (no repeatable metadata): only one instance ever, across all years
  if (lifetimeCount(id) >= 1) return { allowed: false, reason: 'Already in your plan for another year.' };
  return { allowed: true };
}

function enforceSemesterCapsFor(schedArr, cap) {
  cap = cap === undefined ? 7 : cap;
  let count1 = 0, count2 = 0;
  const kept = [], overflow = [];
  schedArr.forEach(entry => {
    const c = coursesById[entry.id];
    if (!c) return;
    if (entryIsFullYear(entry, c)) {
      if (count1 < cap && count2 < cap) { kept.push(entry); count1++; count2++; }
      else overflow.push(entry);
    } else {
      const sem = entry.semester === 2 ? 2 : 1;
      if (sem === 1 && count1 < cap) { kept.push(entry); count1++; }
      else if (sem === 2 && count2 < cap) { kept.push(entry); count2++; }
      else overflow.push(entry);
    }
  });
  return { kept, overflow };
}
function enforceAllYearCaps() {
  ALL_YEAR_KEYS.forEach(g => {
    const cap = g === JH_KEY ? Infinity : 7;
    const { kept, overflow } = enforceSemesterCapsFor(yearData[g].schedule, cap);
    if (overflow.length) { yearData[g].schedule = kept; yearData[g].alternates = overflow.concat(yearData[g].alternates); }
  });
  schedule = yearData[activeGrade].schedule;
  alternates = yearData[activeGrade].alternates;
  persistYearData();
}

// Used only for the toggle-off case: clicking "In Schedule" / "In Alternates" again to remove it
function toggleCourse(id) {
  const c = coursesById[id];
  const repeatableCourse = !!(c.repeatable);
  if (repeatableCourse) return; // repeatable courses use addToSchedule/addToAlternates to add another; removal happens via each row's own remove button
  if (inSchedule(id)) {
    if (!confirmRemoval(id)) return;
    schedule = schedule.filter(e => e.id !== id); saveAll(); return;
  }
  if (inAlternates(id)) { alternates = alternates.filter(e => e.id !== id); saveAll(); return; }
}

// Explicitly add to the main schedule (this semester's 7-course limit applies)
// Where would a new instance of this course land in the active year's schedule?
function scheduleRoom(id) {
  const c = coursesById[id];
  const fullMsg = `Your schedule is full this semester. Remove a course first, or add ${c.title} as an alternate instead.`;
  if (isFullYear(c)) {
    return (semesterCount(1) < semesterCap() && semesterCount(2) < semesterCap()) ? { ok: true, sem: 1 } : { ok: false, msg: fullMsg };
  }
  if (semesterCount(1) < semesterCap() && semesterAllowed(schedule, id, 1)) return { ok: true, sem: 1 };
  if (semesterCount(2) < semesterCap() && semesterAllowed(schedule, id, 2)) return { ok: true, sem: 2 };
  if (c.repeatable && c.repeatable.per_semester_max && (!semesterAllowed(schedule, id, 1) || !semesterAllowed(schedule, id, 2))) {
    return { ok: false, msg: `${c.title} can only be taken once per semester, and it is already in the semesters of this year that have room.` };
  }
  return { ok: false, msg: fullMsg };
}

// `pre` is set only on the second pass, after the student answered the prerequisite pop-up.
function addToSchedule(id, pre) {
  if (!pre) {
    const check = canAddInstance(id);
    if (!check.allowed) { alert(check.reason); return; }
    const room0 = scheduleRoom(id);
    if (!room0.ok) { alert(room0.msg); return; }
    if (!confirmConditionalGrade(gradeCheck(id, activeGrade))) return;
    resolvePrereqs(id, activeGrade, [], assumed => addToSchedule(id, { assumed }));
    return;
  }
  const room = scheduleRoom(id);
  if (!room.ok) { alert(room.msg); return; }
  const entry = { id, semester: room.sem, instanceId: nextInstanceId() };
  if (pre.assumed && pre.assumed.length) entry.assumed = pre.assumed;
  schedule.push(entry);
  saveAll();
}

// Explicitly add to Alternates - no semester cap, works even if the schedule still has room
function addToAlternates(id, pre) {
  if (!pre) {
    const check = canAddInstance(id);
    if (!check.allowed) { alert(check.reason); return; }
    if (!confirmConditionalGrade(gradeCheck(id, activeGrade))) return;
    resolvePrereqs(id, activeGrade, [], assumed => addToAlternates(id, { assumed }));
    return;
  }
  const entry = { id, semester: 1, instanceId: nextInstanceId() };
  if (pre.assumed && pre.assumed.length) entry.assumed = pre.assumed;
  alternates.push(entry);
  saveAll();
}

/* ---------- Prerequisite pop-up ----------
   When a course's prerequisite isn't on the plan yet, the student chooses:
   (1) add the prerequisite to an earlier year too, (2) say they already took it (the course is then marked
   "prerequisite assumed" and that credit isn't counted in progress), or (3) cancel.
   A prerequisite already planned for a LATER year is still blocked, because that order can't work. */
function laterYearHolding(courseIds, grade) {
  for (const g of ALL_YEAR_KEYS) {
    if (YEAR_ORDER[g] <= YEAR_ORDER[grade]) continue;
    const hit = yearData[g].schedule.find(e => courseIds.indexOf(e.id) !== -1);
    if (hit) return { year: g, title: coursesById[hit.id].title };
  }
  return null;
}
function canFitInYear(g, c) {
  const cap = semesterCapForYear(g);
  return isFullYear(c) ? (semesterCountForYear(g, 1) < cap && semesterCountForYear(g, 2) < cap)
                       : (semesterCountForYear(g, 1) < cap || semesterCountForYear(g, 2) < cap);
}
// Where can this prerequisite go (a year before `beforeGrade`)? Earliest year it is offered where it fits and where its own
// prerequisites can still go in earlier years; Junior High only as a last resort (a middle schooler can take Algebra I, not Biology).
function prereqPlacementYear(courseId, beforeGrade, depth) {
  const c = coursesById[courseId];
  depth = depth || 0;
  if (!c || depth > 6) return null;
  const years = ALL_YEAR_KEYS.filter(g => YEAR_ORDER[g] < YEAR_ORDER[beforeGrade] && g !== JH_KEY).sort((a, b) => YEAR_ORDER[a] - YEAR_ORDER[b]);
  if (ALL_YEAR_KEYS.indexOf(JH_KEY) !== -1 && YEAR_ORDER[beforeGrade] > YEAR_ORDER[JH_KEY]) years.push(JH_KEY);
  const chainOk = g => unmetPrereqItems(courseId, g, []).every(item => item.courses.some(pid => prereqPlacementYear(pid, g, depth + 1) != null));
  const candidates = years.filter(g => {
    if (g === JH_KEY) return Array.isArray(c.grades) && c.grades.length && Math.min.apply(null, c.grades) <= 9;
    const gc = gradeCheck(courseId, g);
    return gc.ok && !gc.conditional && canFitInYear(g, c);
  });
  return candidates.find(chainOk) != null ? candidates.find(chainOk) : (candidates.length ? candidates[0] : null);
}
function addPrereqCourseToYear(id, year, depth) {
  const c = coursesById[id];
  const assumed = [];
  unmetPrereqItems(id, year, []).forEach(item => {   // its own prerequisites, one more step back
    let placed = false;
    if (depth < 6) {
      for (const pid of item.courses) {
        const y = prereqPlacementYear(pid, year);
        if (y != null) { addPrereqCourseToYear(pid, y, depth + 1); placed = true; break; }
      }
    }
    if (!placed) assumed.push({ key: item.key, label: item.title, courses: item.courses });
  });
  const entry = { id, semester: 1, instanceId: nextInstanceId() };
  if (assumed.length) entry.assumed = assumed;
  const cap = semesterCapForYear(year);
  if (!isFullYear(c) && semesterCountForYear(year, 1) >= cap) entry.semester = 2;
  yearData[year].schedule.push(entry);
}
function resolvePrereqs(courseId, grade, existingAssumed, next) {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits first
  const items = unmetPrereqItems(courseId, grade, existingAssumed);
  if (!items.length) { next([]); return; }
  const c = coursesById[courseId];
  for (const it of items) {
    const later = laterYearHolding(it.courses, grade);
    if (later) { alert(`${c.title} needs ${it.title}, but ${later.title} is on your ${GRADE_LABELS[later.year]} schedule, which comes after ${GRADE_LABELS[grade]}. Move it to an earlier year first, or remove it.`); return; }
  }
  openPrereqModal(c, grade, items, res => {
    if (res.mode === 'taken') {
      next(items.map((it, i) => ({ key: it.key, label: coursesById[res.picks[i]] ? coursesById[res.picks[i]].title : it.title, courses: it.courses })));
      return true;
    }
    const plans = items.map((it, i) => ({ it, pick: res.picks[i], year: prereqPlacementYear(res.picks[i], grade) }));
    const bad = plans.find(p => p.year == null);
    if (bad) {
      alert(`There isn't an earlier year with room where ${coursesById[bad.pick] ? coursesById[bad.pick].title : bad.it.title} can go. Choose "I've already taken it" instead, or make room in an earlier year.`);
      return false;
    }
    plans.forEach(p => addPrereqCourseToYear(p.pick, p.year, 0));
    next([]);
    return true;
  });
}
let prereqModalState = null;
function openPrereqModal(c, grade, items, onDone) {
  const ov = document.getElementById('prereqOverlay');
  const titleOf = pid => coursesById[pid] ? coursesById[pid].title : pid;
  const plural = items.length > 1;
  document.getElementById('prereqTitle').textContent = `Have you taken the prerequisite${plural ? 's' : ''}?`;
  document.getElementById('prereqIntro').textContent = `${c.title} requires:`;
  document.getElementById('prereqList').innerHTML = items.map((it, i) => it.courses.length > 1
    ? `<li><label>One of: <select data-prereq-pick="${i}">${it.courses.map(pid => `<option value="${gEscAttr(pid)}">${gEscHtml(titleOf(pid))}</option>`).join('')}</select></label></li>`
    : `<li><strong>${gEscHtml(it.title)}</strong></li>`).join('');
  document.getElementById('prereqAddBtn').innerHTML = `<strong>Yes &mdash; add ${plural ? 'them' : 'it'} to my plan too</strong><span>Puts ${plural ? 'them' : 'it'} in the earliest year ${plural ? 'they fit' : 'it fits'}, so your diploma and college core progress count ${plural ? 'them' : 'it'}. You can move ${plural ? 'them' : 'it'} afterward.</span>`;
  document.getElementById('prereqTakenBtn').innerHTML = `<strong>Yes &mdash; I&rsquo;ve already taken ${plural ? 'them' : 'it'}</strong><span>Nothing is added. ${gEscHtml(c.title)} gets a note, and that credit isn&rsquo;t counted in your progress.</span>`;
  document.getElementById('prereqCancelBtn').textContent = `No \u2014 don\u2019t add ${c.title}`;
  const picks = () => items.map((it, i) => { const sel = ov.querySelector(`[data-prereq-pick="${i}"]`); return sel ? sel.value : it.courses[0]; });
  const close = () => { ov.style.display = 'none'; document.removeEventListener('keydown', onKey); prereqModalState = null; };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const choose = mode => { const r = onDone({ mode, picks: picks() }); if (r !== false) close(); };
  document.getElementById('prereqAddBtn').onclick = () => choose('add');
  document.getElementById('prereqTakenBtn').onclick = () => choose('taken');
  document.getElementById('prereqCancelBtn').onclick = close;
  document.addEventListener('keydown', onKey);
  prereqModalState = { close };
  ov.style.display = 'flex';
  document.getElementById('prereqAddBtn').focus();
}
function gEscHtml(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function gEscAttr(t) { return gEscHtml(t).replace(/"/g, '&quot;'); }

function removeInstance(instanceId) {
  const entry = schedule.find(e => e.instanceId === instanceId);
  if (entry && !confirmRemoval(entry.id)) return; // only warn for real schedule entries - alternates aren't "taken" by anyone
  const before = schedule.length;
  schedule = schedule.filter(e => e.instanceId !== instanceId);
  if (schedule.length === before) alternates = alternates.filter(e => e.instanceId !== instanceId);
  saveAll();
}
function moveToSchedule(instanceId) {
  const idx = alternates.findIndex(e => e.instanceId === instanceId);
  if (idx === -1) return;
  const c = coursesById[alternates[idx].id];
  const full = entryIsFullYear(alternates[idx], c);
  let targetSem;
  if (full) {
    if (semesterCount(1) >= semesterCap() || semesterCount(2) >= semesterCap()) return;
    targetSem = 1;
  } else {
    if (semesterCount(1) < semesterCap() && semesterAllowed(schedule, alternates[idx].id, 1)) targetSem = 1;
    else if (semesterCount(2) < semesterCap() && semesterAllowed(schedule, alternates[idx].id, 2)) targetSem = 2;
    else return;
  }
  const [entry] = alternates.splice(idx, 1);
  entry.semester = targetSem;
  schedule.push(entry);
  saveAll();
}
function setSemester(instanceId, sem) {
  const entry = schedule.find(e => e.instanceId === instanceId) || alternates.find(e => e.instanceId === instanceId);
  if (!entry) return;
  if (schedule.includes(entry)) {
    if (entry.semester === sem) return;
    if (semesterCount(sem) >= semesterCap()) return;
    if (!semesterAllowed(schedule.filter(e => e !== entry), entry.id, sem)) return;
  }
  entry.semester = sem;
  saveAll();
}
function toggleFullYearOverride(instanceId) {
  const entry = schedule.find(e => e.instanceId === instanceId) || alternates.find(e => e.instanceId === instanceId);
  if (!entry) return;
  entry.fullYearOverride = !entry.fullYearOverride;
  saveAll();
}

/* =========================================================
   FOUR-YEAR BUILDER: mode/grade setup, year switching, aggregation
   ========================================================= */
function allYearsSchedules() {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits first
  return ALL_YEAR_KEYS.flatMap(g => yearData[g].schedule.map(e => ({ ...e, _year: g })));
}

function switchYear(g) {
  persistYearData();
  activeGrade = g;
  schedule = yearData[g].schedule;
  alternates = yearData[g].alternates;
  renderYearTabs();
  updateScheduleTitle();
  renderScheduleTray();
  refreshCatalogView();
  updateAddBtn();
  if (currentView === 'progress') renderProgressView();
  if (currentView === 'icc') renderICCView();
}

function renderYearTabs() {
  const nav = document.getElementById('yearTabs');
  if (mode !== 'builder') { nav.style.display = 'none'; return; }
  nav.style.display = 'flex';
  nav.innerHTML = ALL_YEAR_KEYS.map(g => {
    const status = yearData[g].status === 'completed' ? 'Completed' : 'Planning';
    return `<button class="year-tab ${g === activeGrade ? 'active' : ''}" data-grade="${g}">${GRADE_LABELS[g]} <span class="year-tab-status ${yearData[g].status}">${status}</span></button>`;
  }).join('');
  nav.querySelectorAll('.year-tab').forEach(btn => {
    btn.addEventListener('click', () => switchYear(btn.dataset.grade === JH_KEY ? JH_KEY : Number(btn.dataset.grade)));
  });
}

function updateScheduleTitle() {
  document.getElementById('scheduleTitle').textContent = mode === 'builder' ? `My Schedule | ${GRADE_LABELS[activeGrade]}` : 'My Schedule';
}

function initSetup() {
  const overlay = document.getElementById('setupOverlay');

  // Quick Build has been retired - migrate anyone who previously picked it into Builder mode
  if (mode === 'quick') {
    mode = 'builder';
    localStorage.setItem(profileKey('fchs-mode'), 'builder');
  }

  if (!mode) {
    overlay.style.display = 'flex';
  } else {
    overlay.style.display = 'none';
    showHelpPopup(); // returning visit - show the how-to-use reminder every time
  }

  document.querySelectorAll('#setupGradeStep [data-grade]').forEach(btn => {
    btn.addEventListener('click', () => {
      const g = Number(btn.dataset.grade);
      persistYearData(); // save whichever year was showing before the switch, so two years never end up sharing one schedule array
      mode = 'builder'; currentGrade = g; activeGrade = g;
      schedule = yearData[g].schedule; alternates = yearData[g].alternates;
      localStorage.setItem(profileKey('fchs-mode'), 'builder'); localStorage.setItem(profileKey('fchs-current-grade'), String(g));
      GRADES.forEach(yr => { yearData[yr].status = yr < g ? 'completed' : 'planned'; });
      persistYearData();
      finishSetup();
    });
  });
  document.getElementById('changePlanBtn').addEventListener('click', () => {
    overlay.style.display = 'flex';
  });
  document.getElementById('helpCloseBtn').addEventListener('click', () => {
    document.getElementById('helpOverlay').style.display = 'none';
  });
}
function showHelpPopup() {
  document.getElementById('helpOverlay').style.display = 'flex';
}
function finishSetup() {
  document.getElementById('setupOverlay').style.display = 'none';
  schedule = yearData[activeGrade].schedule;
  alternates = yearData[activeGrade].alternates;
  renderYearTabs();
  updateScheduleTitle();
  renderScheduleTray();
  refreshCatalogView();
  showHelpPopup(); // also show right after finishing first-time setup
}

/* =========================================================
   PROFILES (parent/family support)
   ========================================================= */
function updateWhoButtonLabel() {
  document.getElementById('whoBtnLabel').textContent = activeProfileName();
}

function loadActiveProfileState() {
  mode = localStorage.getItem(profileKey('fchs-mode'));
  currentGrade = Number(localStorage.getItem(profileKey('fchs-current-grade'))) || 9;
  yearData = loadYearData();
  favorites = loadFavorites();
  activeGrade = mode === 'builder' ? currentGrade : 9;
  schedule = yearData[activeGrade].schedule;
  alternates = yearData[activeGrade].alternates;
  manual = loadManual();

  backfillInstanceIds();
  enforceAllYearCaps();

  // Always reset to the Course Catalog tab when switching who's plan is showing
  currentView = 'catalog';
  document.querySelectorAll('.view-tab').forEach(t => t.classList.remove('active'));
  const catalogTab = document.querySelector('.view-tab[data-view="catalog"]');
  if (catalogTab) catalogTab.classList.add('active');
  document.getElementById('catalogView').style.display = '';
  document.getElementById('progressView').style.display = 'none';
  document.getElementById('iccView').style.display = 'none';

  updateWhoButtonLabel();
  closeProfilePanel();

  if (!mode) {
    document.getElementById('setupOverlay').style.display = 'flex'; // fresh profile - needs the grade picker
  } else {
    document.getElementById('setupOverlay').style.display = 'none';
  }
  renderYearTabs();
  updateScheduleTitle();
  renderScheduleTray();
  refreshCatalogView();
  updateScheduleCollapseUI();
}

function switchProfile(newId, skipPersistCurrent) {
  if (!skipPersistCurrent) { persistYearData(); saveManual(); }
  setActiveProfileIdRaw(newId);
  loadActiveProfileState();
}

function addChildProfile(name) {
  name = name.trim();
  if (!name) return;
  const id = 'p' + Date.now() + Math.floor(Math.random() * 1000);
  const profiles = getProfiles();
  profiles.push({ id, name, createdAt: new Date().toISOString() });
  saveProfilesList(profiles);
  document.getElementById('newChildName').value = '';
  switchProfile(id);
}

function renameProfile(id) {
  if (id === 'default') {
    const newName = window.prompt('Rename to:', getDefaultProfileName());
    if (!newName || !newName.trim()) return;
    setDefaultProfileName(newName.trim());
    if (getActiveProfileId() === 'default') updateWhoButtonLabel();
    renderProfilePanel();
    return;
  }
  const profiles = getProfiles();
  const p = profiles.find(p => p.id === id);
  if (!p) return;
  const newName = window.prompt('Rename to:', p.name);
  if (!newName || !newName.trim()) return;
  p.name = newName.trim();
  saveProfilesList(profiles);
  if (getActiveProfileId() === id) updateWhoButtonLabel();
  renderProfilePanel();
}

function deleteProfile(id) {
  const wasActive = getActiveProfileId() === id;

  if (id === 'default') {
    if (!confirm(`Delete "${getDefaultProfileName()}"? This clears all its schedule data and can't be undone.`)) return;
    ['fchs-mode', 'fchs-current-grade', 'fchs-yeardata', 'fchs-manual-inputs', 'fchs-instance-counter', 'fchs-favorites'].forEach(base => localStorage.removeItem(base));
    localStorage.removeItem('fchs-default-profile-name');
  } else {
    const profiles = getProfiles();
    const p = profiles.find(p => p.id === id);
    if (!p) return;
    if (!confirm(`Delete ${p.name}'s plan? This can't be undone.`)) return;
    saveProfilesList(profiles.filter(p => p.id !== id));
    ['fchs-mode', 'fchs-current-grade', 'fchs-yeardata', 'fchs-manual-inputs', 'fchs-instance-counter', 'fchs-favorites'].forEach(base => {
      localStorage.removeItem(`fchs-profile-${id}-${base}`);
    });
  }

  if (wasActive) {
    const remaining = getProfiles();
    // skipPersistCurrent=true: the profile we're leaving was just deleted on purpose - don't save its state back
    switchProfile(remaining.length ? remaining[0].id : 'default', true);
  } else {
    renderProfilePanel();
  }
}

function renderProfilePanel() {
  const list = document.getElementById('profileList');
  const activeId = getActiveProfileId();
  const profiles = getProfiles();
  const rows = [{ id: 'default', name: getDefaultProfileName() }, ...profiles];
  list.innerHTML = rows.map(p => `
    <div class="profile-row ${p.id === activeId ? 'active' : ''}">
      <button class="profile-row-name" data-switchto="${p.id}">${p.name}${p.id === activeId ? ' (current)' : ''}</button>
      <button class="profile-row-icon-btn" data-renameprofile="${p.id}" aria-label="Rename">&#9998;</button>
      <button class="profile-row-icon-btn danger" data-deleteprofile="${p.id}" aria-label="Delete">&#128465;</button>
    </div>`).join('');
  list.querySelectorAll('[data-switchto]').forEach(btn => {
    btn.addEventListener('click', () => { if (btn.dataset.switchto !== activeId) switchProfile(btn.dataset.switchto); });
  });
  list.querySelectorAll('[data-renameprofile]').forEach(btn => {
    btn.addEventListener('click', () => renameProfile(btn.dataset.renameprofile));
  });
  list.querySelectorAll('[data-deleteprofile]').forEach(btn => {
    btn.addEventListener('click', () => deleteProfile(btn.dataset.deleteprofile));
  });
}
function openProfilePanel() {
  renderProfilePanel();
  document.getElementById('profileOverlay').style.display = 'flex';
}
function closeProfilePanel() {
  document.getElementById('profileOverlay').style.display = 'none';
}
function initProfiles() {
  updateWhoButtonLabel();
  document.getElementById('whoBtn').addEventListener('click', openProfilePanel);
  document.getElementById('profilePanelCloseBtn').addEventListener('click', closeProfilePanel);
  document.getElementById('addChildBtn').addEventListener('click', () => {
    addChildProfile(document.getElementById('newChildName').value);
  });
  document.getElementById('newChildName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addChildProfile(document.getElementById('newChildName').value);
  });
}

// Courses are built from the department course guides (guides/*.md) every time the page loads.
// guides-parser.js reads the guides; guides-builder.js adds the IDOE code lists and data/rules.json.
async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' (' + r.status + ')');
  return r.json();
}
let guideStatus = { schoolYear: '', missing: [], parseIssues: [], report: null };

async function loadCourseData() {
  const cfg = await fetchJSON('data/guides.json');
  const [rules, base, cov] = await Promise.all([
    fetchJSON('data/rules.json').catch(() => ({})),
    fetchJSON('data/diploma-base-rules.json'),
    fetchJSON('data/cov.json').catch(() => ({ credentials: {} }))
  ]);
  const parsed = await Promise.all(cfg.departments.map(async d => {
    try {
      const r = await fetch('guides/' + d.file);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const md = await r.text();
      const out = GuidesParser.parseGuide(md, d.file);
      if (!out.courses.length) throw new Error('no courses found');
      if (!out.department.name) out.department.name = d.label || d.prefix;
      return Object.assign({ prefix: d.prefix }, out);
    } catch (e) {
      guideStatus.missing.push(d.label || d.file);
      return { prefix: d.prefix, department: { name: d.label || d.file, notes: [] }, courses: [], issues: [], failed: true };
    }
  }));
  GRADE_POLICY = Object.assign({ allow_later_grades: true }, (rules && rules.grade_policy) || {});
  const built = GuidesBuilder.build(parsed, { rules, base, cov });
  guideStatus.schoolYear = cfg.schoolYear || '';
  guideStatus.report = built.report;
  return { cfg, parsed, built, base };
}

function showGuideNotice() {
  const el = document.getElementById('guideNotice');
  if (!el) return;
  if (!guideStatus.missing.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = '<strong>Not shown yet</strong>These departments could not be loaded, so their courses are not listed: ' + guideStatus.missing.join(', ') + '.';
}

async function loadAll() {
  const { cfg, parsed, built, base } = await loadCourseData();
  diplomaRules = base;
  const results = parsed.map(d => ({ label: d.department.name, failed: !!d.failed }));
  built.courses.forEach(c => {
    allCourses.push(c);
    coursesById[c.id] = c;
  });
  showGuideNotice();
  const yl = document.getElementById('schoolYearLabel');
  if (yl && guideStatus.schoolYear) yl.textContent = guideStatus.schoolYear + ' course guides';

  backfillInstanceIds();
  enforceAllYearCaps();

  const isSharedLink = checkForSharedLink();
  if (!isSharedLink) {
    initSetup();
    renderYearTabs();
    updateScheduleTitle();
    renderScheduleTray();
  }

  iccRules = await fetch('data/icc-rules.json').then(r => r.json());
  const nlpsConfig = await fetchJSON('data/pathways.json').catch(() => null);
  initCatalog(results.sort((a, b) => a.label.localeCompare(b.label)).map(r => ({ name: r.label, failed: r.failed })), nlpsConfig);
  initViewTabs();
  initManualPanel();
  initScheduleCollapse();
  initFiltersToggle();
  initPrint();
  initProfiles();
  initShare();
  initSaveCopy();

  if (isSharedLink) enterReadOnlyView();
}

const SEAL_TAG_LABELS = {
  'seal.enrollment_honors_world_language': 'Enrollment Honors: World Language',
  'seal.enrollment_honors_ss_sixth_credit': 'Enrollment Honors: Social Studies',
  'seal.enrollment_honors_math_base': 'Enrollment Honors: Math',
  'seal.enrollment_honors_advanced_math': 'Enrollment Honors: Advanced Math',
  'seal.enrollment_honors_chemistry_required': 'Enrollment Honors: Chemistry',
  'seal.enrollment_honors_physics_option': 'Enrollment Honors: Physics',
  'seal.enrollment_honors_advanced_lab_science_option': 'Enrollment Honors: Advanced Lab Science',
  'seal.employment_honors_wbl_hours_source': 'Employment Honors: Work-Based Learning',
  'seal.enlistment_honors_public_service_requirement': 'Enlistment Honors: Public Service'
};

// CTE pathway information comes from the guide's "Pathway / Sequence" row (parsed in guides-builder.js).
function pathwayRole(p) {
  const d = (p && p.detail) || '';
  if (/first course/i.test(d)) return 'First course';
  if (/capstone/i.test(d)) return 'Capstone';
  const m = /follows\s+([^;(]+)/i.exec(d);
  return m ? 'Follows ' + m[1].trim() : '';
}
function pathwayBadges(c) {
  const p = c._pathway;
  if (!p) return [];
  if (p.work_based) return ['<span class="badge pathway">Work-Based Learning</span>'];
  const role = pathwayRole(p);
  return p.labels.map(l => `<span class="badge pathway">${l}${role ? ' \u00b7 ' + role : ''}</span>`);
}

function parseSemesters(c) {
  if (typeof c.semesters === 'number') return c.semesters;
  if (typeof c.semesters === 'string') {
    const m = c.semesters.match(/\d+/);
    return m ? m[0] : c.semesters;
  }
  return '';
}

function updateAddBtn() {
  const btn = document.getElementById('addBtn');
  const altBtn = document.getElementById('addAltBtn');
  const c = coursesById[currentDetailId];
  if (!c) return;
  btn.disabled = false; btn.title = '';

  if (c.repeatable) {
    const times = lifetimeCount(currentDetailId);
    const capText = c.repeatable.max_times ? `${times}/${c.repeatable.max_times} taken` : `${times} taken so far`;
    const check = canAddInstance(currentDetailId);
    btn.textContent = check.allowed ? `Add Another to Schedule | ${capText}` : `Can't add | ${check.reason}`;
    altBtn.textContent = `Add Another as Alternate | ${capText}`;
    altBtn.style.display = check.allowed ? '' : 'none';
    btn.classList.toggle('added', times > 0);
    btn.classList.remove('alternate');
    return;
  }

  if (inSchedule(currentDetailId)) {
    btn.textContent = 'In Schedule \u2713 (click to remove)';
    btn.classList.add('added'); btn.classList.remove('alternate');
    altBtn.style.display = 'none';
  } else if (inAlternates(currentDetailId)) {
    btn.textContent = 'In Alternates \u2713 (click to remove)';
    btn.classList.add('added', 'alternate');
    altBtn.style.display = 'none';
  } else {
    const gcBtn = gradeCheck(currentDetailId, activeGrade);
    if (!gcBtn.ok) {
      btn.textContent = `Not offered in ${GRADE_LABELS[activeGrade]} (${c._grades_text || c.grades.join(', ')})`;
      btn.disabled = true; btn.title = gcBtn.reason;
      btn.classList.remove('added', 'alternate');
      altBtn.style.display = 'none';
      return;
    }
    altBtn.style.display = '';
    const full = isFullYear(c);
    const noRoom = full ? (semesterCount(1) >= semesterCap() || semesterCount(2) >= semesterCap()) : (semesterCount(1) >= semesterCap() && semesterCount(2) >= semesterCap());
    btn.textContent = 'Add to Schedule';
    btn.disabled = noRoom;
    btn.title = noRoom ? 'No room in this semester' : '';
    btn.classList.remove('added', 'alternate');
    altBtn.textContent = 'Add as Alternate';
    altBtn.style.display = '';
  }
}

document.getElementById('addBtn').addEventListener('click', () => {
  if (!currentDetailId) return;
  const c = coursesById[currentDetailId];
  if (c.repeatable || (!inSchedule(currentDetailId) && !inAlternates(currentDetailId))) addToSchedule(currentDetailId);
  else toggleCourse(currentDetailId);
});
document.getElementById('addAltBtn').addEventListener('click', () => {
  if (!currentDetailId) return;
  addToAlternates(currentDetailId);
});

function keyDetails(c) {
  const bits = [];
  if (c.special_notes) {
    c.special_notes.forEach(n => {
      if (n.startsWith('CONFIRMED') || n.startsWith('RESOLVED') || n.startsWith('State code') || n.includes('FLAG')) return;
      bits.push(n);
    });
  }
  if (c.dual_credit) bits.push('Dual credit available' + (c.dual_credit.institution ? ' through ' + c.dual_credit.institution : ''));
  if (c.certifications) bits.push('Certifications: ' + c.certifications.map(x => x.name).join(', '));
  return bits;
}

function rowHTML(c, entry, opts) {
  if (!c) return '';
  const prereqText = (c.prerequisites && c.prerequisites.length)
    ? c.prerequisites.map(p => typeof p === 'string' ? (coursesById[p]?.title || p) : (p.note || (p.courses || []).map(x => coursesById[x]?.title || x).join(' or '))).join(', ')
    : 'None';
  const details = keyDetails(c);
  const tags = [c._dept, isAP(c) ? 'AP' : null, c.dual_credit ? 'Dual Credit' : null, opts.tagFull ? 'Full Year' : null].filter(Boolean).join(' \u00b7 ');
  const semToggle = opts.showSemToggle
    ? `<div class="sem-toggle">
         <button class="sem-btn ${entry.semester === 1 ? 'active' : ''}" data-semtoggle="${entry.instanceId}" data-sem="1" ${entry.semester !== 1 && semesterCount(1) >= semesterCap() ? 'disabled' : ''}>S1</button>
         <button class="sem-btn ${entry.semester === 2 ? 'active' : ''}" data-semtoggle="${entry.instanceId}" data-sem="2" ${entry.semester !== 2 && semesterCount(2) >= semesterCap() ? 'disabled' : ''}>S2</button>
       </div>`
    : '';
  const fullYearToggle = opts.showFullYearToggle
    ? `<div class="sem-toggle"><button class="sem-btn full-year-btn ${entry.fullYearOverride ? 'active' : ''}" data-fyoverride="${entry.instanceId}">${entry.fullYearOverride ? '\u2713 ' : ''}Span Both Semesters</button></div>`
    : '';
  const moveBtn = opts.showMove === true ? `<button class="move-btn" data-move="${entry.instanceId}">\u2192 Add to Schedule</button>`
    : opts.showMove === false ? `<span class="move-disabled">No room this semester | remove a class first</span>` : '';
  const gcRow = gradeCheck(entry.id, activeGrade);
  const warning = ((opts.unmetPrereqs && opts.unmetPrereqs.length)
    ? `<p class="schedule-row-warning">\u26a0 Missing prerequisite: ${opts.unmetPrereqs.join(', ')}</p>` : '')
    + (!gcRow.ok ? `<p class="schedule-row-warning">\u26a0 Not offered in ${GRADE_LABELS[activeGrade]}: this course is for ${c._grades_text || c.grades.join(', ')}.</p>`
      : gcRow.conditional ? `<p class="schedule-row-warning">\u26a0 Grade exception: ${gcRow.note}</p>` : '');
  const assumedNote = (entry.assumed && entry.assumed.length)
    ? `<p class="schedule-row-note">\u2139 Prerequisite marked as already taken: ${entry.assumed.map(a => gEscHtml(a.label)).join(', ')}</p>` : '';
  const moveYearSelect = `
    <select class="move-year-select" data-moveyear="${entry.instanceId}">
      <option value="">Move to year&hellip;</option>
      ${ALL_YEAR_KEYS.filter(g => String(g) !== String(activeGrade)).map(g => `<option value="${g}">${GRADE_LABELS[g]}</option>`).join('')}
    </select>`;
  return `
    <div class="schedule-row${warning ? ' has-warning' : ''}" data-id="${c.id}">
      <div class="schedule-row-top">
        <p class="schedule-row-title">${c.title}</p>
        ${moveYearSelect}
        <button class="schedule-chip-remove" data-remove="${entry.instanceId}" aria-label="Remove">&times;</button>
      </div>
      <div class="schedule-row-main">
        <p class="schedule-row-meta">${tags} &nbsp;|&nbsp; Prerequisites: ${prereqText}</p>
        ${warning}
        ${assumedNote}
        ${details.length ? `<p class="schedule-row-details">${details.join(' &middot; ')}</p>` : ''}
        ${semToggle}${fullYearToggle}${moveBtn}
      </div>
    </div>`;
}

function renderScheduleTray() {
  const sem1El = document.getElementById('sem1Items');
  const sem2El = document.getElementById('sem2Items');
  const altEl = document.getElementById('alternateItems');
  const countEl = document.getElementById('scheduleCount');
  const s1Count = semesterCount(1), s2Count = semesterCount(2);
  countEl.textContent = activeGrade === JH_KEY ? `${schedule.length} course${schedule.length === 1 ? '' : 's'} logged` : `Sem 1: ${s1Count}/7 \u00b7 Sem 2: ${s2Count}/7`;

  const sem1Rows = [], sem2Rows = [];
  schedule.forEach(entry => {
    const c = coursesById[entry.id];
    if (!c) return;
    const unmetPrereqs = unmetPrerequisites(entry.id, activeGrade, entry.assumed);
    if (entryIsFullYear(entry, c)) {
      sem1Rows.push(rowHTML(c, entry, { showSemToggle: false, showFullYearToggle: hasVariableDuration(c), tagFull: true, unmetPrereqs }));
      sem2Rows.push(rowHTML(c, entry, { showSemToggle: false, showFullYearToggle: hasVariableDuration(c), tagFull: true, unmetPrereqs }));
    } else if (entry.semester === 2) {
      sem2Rows.push(rowHTML(c, entry, { showSemToggle: true, showFullYearToggle: hasVariableDuration(c), unmetPrereqs }));
    } else {
      sem1Rows.push(rowHTML(c, entry, { showSemToggle: true, showFullYearToggle: hasVariableDuration(c), unmetPrereqs }));
    }
  });

  sem1El.innerHTML = sem1Rows.length ? sem1Rows.join('') : `<p class="schedule-empty">No courses yet.</p>`;
  sem2El.innerHTML = sem2Rows.length ? sem2Rows.join('') : `<p class="schedule-empty">No courses yet.</p>`;

  altEl.innerHTML = alternates.length
    ? alternates.map(entry => {
        const c = coursesById[entry.id];
        if (!c) return '';
        const full = entryIsFullYear(entry, c);
        const canMove = full ? (s1Count < semesterCap() && s2Count < semesterCap()) : (s1Count < semesterCap() || s2Count < semesterCap());
        return rowHTML(c, entry, { showMove: canMove, showFullYearToggle: hasVariableDuration(c) });
      }).join('')
    : `<p class="schedule-empty">None yet | courses beyond your 7-per-semester limit will land here.</p>`;

  wireScheduleRowButtons();
  updateScheduleCollapseUI();
}

function wireScheduleRowButtons() {
  document.querySelectorAll('[data-remove]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); removeInstance(Number(btn.dataset.remove)); });
  });
  document.querySelectorAll('[data-semtoggle]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); setSemester(Number(btn.dataset.semtoggle), Number(btn.dataset.sem)); });
  });
  document.querySelectorAll('[data-move]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); moveToSchedule(Number(btn.dataset.move)); });
  });
  document.querySelectorAll('[data-fyoverride]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleFullYearOverride(Number(btn.dataset.fyoverride)); });
  });
  document.querySelectorAll('[data-moveyear]').forEach(sel => {
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', (e) => {
      e.stopPropagation();
      const val = sel.value;
      if (!val) return;
      moveToYear(Number(sel.dataset.moveyear), val === 'JH' ? 'JH' : Number(val));
    });
  });
  document.querySelectorAll('.schedule-row').forEach(row => {
    row.addEventListener('click', () => openDetail(row.dataset.id));
  });
}

function coursesThatRequire(courseId) {
  return allCourses.filter(c => {
    if (!c.prerequisites) return false;
    return c.prerequisites.some(p => {
      if (typeof p === 'string') return p === courseId;
      if (p.type === 'any_of') return (p.courses || []).includes(courseId);
      return false;
    });
  });
}

function prereqLine(p) {
  if (typeof p === 'string') return `<li>${coursesById[p]?.title || p}</li>`;
  if (p.type === 'any_of') return `<li>${p.courses.map(id => coursesById[id]?.title || id).join(' OR ')}</li>`;
  if (p.type === 'requirement') return `<li>${p.note}</li>`;
  return '';
}

function eligibilityText(paths) {
  if (!paths) return '';
  return paths.map(p => {
    if (p.type === 'gpa_and_class') return `${p.min_grade_level}+ with ${p.min_gpa}+ unweighted GPA${p.and_also ? ', ' + p.and_also : ''}`;
    if (p.type === 'test_score') return 'OR ' + p.options.map(o => o.min_score ? `${o.test.replace(/_/g,' ')} ${o.min_score}+` : o.test.replace(/_/g,' ')).join(' / ');
    if (p.type === 'prior_course_grade') return `${p.min_grade}+ in ${p.course}`;
    if (p.type === 'requirement') return p.note;
    return '';
  }).join(' &nbsp;'); 
}

document.getElementById('detailClose').addEventListener('click', closeDetail);
document.getElementById('scrim').addEventListener('click', closeDetail);
loadAll().catch(err => {
  console.error(err);
  const el = document.getElementById('guideNotice');
  if (el) {
    el.hidden = false;
    el.innerHTML = '<strong>The course catalog could not be loaded</strong>' +
      (typeof GuidesParser === 'undefined' || typeof GuidesBuilder === 'undefined'
        ? 'Some site files are missing (guides-parser.js or guides-builder.js). Upload every file and folder from the zip, including the guides, data and assets folders.'
        : 'Details: ' + (err && err.message ? err.message : err));
  }
});

/* =========================================================
   VIEW SWITCHING
   ========================================================= */
let currentView = 'catalog';
function initViewTabs() {
  document.querySelectorAll('.view-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.view-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const view = tab.dataset.view;
      currentView = view;
      document.getElementById('catalogView').style.display = view === 'catalog' ? '' : 'none';
      document.getElementById('progressView').style.display = view === 'progress' ? '' : 'none';
      document.getElementById('iccView').style.display = view === 'icc' ? '' : 'none';
      if (view === 'progress') renderProgressView();
      if (view === 'icc') renderICCView();
      updateScheduleCollapseUI();
    });
  });
}

/* =========================================================
   SCHEDULE TRAY COLLAPSE
   ========================================================= */
let scheduleCollapsedOverride = null; // null = follow the automatic default; true/false = user manually toggled it
function computeDefaultCollapse() {
  const isEmpty = schedule.length === 0;
  return !(isEmpty || currentView === 'catalog'); // expanded when empty or on the Catalog tab, collapsed otherwise
}
function isScheduleCollapsed() {
  return scheduleCollapsedOverride !== null ? scheduleCollapsedOverride : computeDefaultCollapse();
}
function updateScheduleCollapseUI() {
  const tray = document.getElementById('scheduleTray');
  const btn = document.getElementById('scheduleCollapseBtn');
  const collapsed = isScheduleCollapsed();
  tray.classList.toggle('collapsed', collapsed);
  btn.classList.toggle('collapsed', collapsed);
  btn.setAttribute('aria-label', collapsed ? 'Expand schedule' : 'Collapse schedule');
}
function initScheduleCollapse() {
  document.getElementById('scheduleCollapseBtn').addEventListener('click', () => {
    scheduleCollapsedOverride = !isScheduleCollapsed();
    updateScheduleCollapseUI();
  });
}

/* =========================================================
   FILTERS TOGGLE
   ========================================================= */
function initFiltersToggle() {
  document.getElementById('filtersToggleBtn').addEventListener('click', () => {
    const bar = document.getElementById('filterBar');
    const btn = document.getElementById('filtersToggleBtn');
    const isOpen = bar.style.display !== 'none';
    bar.style.display = isOpen ? 'none' : 'flex';
    btn.classList.toggle('active', !isOpen);
  });
}

/* =========================================================
   MANUAL INPUT PANEL (things no course list can tell us)
   ========================================================= */
const MANUAL_DEFAULTS = {
  bAverage: false, allCGrades: false, rigorMet: false,
  wblHours: 0, employmentSkillDev: false, employmentAttendance: false, credentialOfValue: false,
  jrotc: false, asvabScore: '', careerExploration: false, enlistmentSkillDev: false, enlistmentAttendance: false,
  apScores: {}, iccGpaOk: false
};
function loadManual() {
  try {
    const raw = localStorage.getItem(profileKey('fchs-manual-inputs'));
    return raw ? { ...MANUAL_DEFAULTS, ...JSON.parse(raw) } : { ...MANUAL_DEFAULTS };
  } catch (e) { return { ...MANUAL_DEFAULTS }; }
}
function saveManual() {
  try { localStorage.setItem(profileKey('fchs-manual-inputs'), JSON.stringify(manual)); } catch (e) {}
}
let manual = loadManual();

function initManualPanel() {
  document.addEventListener('change', (e) => {
    if (e.target.dataset.apScore) {
      const courseId = e.target.dataset.apScore;
      const val = e.target.value === '' ? undefined : Number(e.target.value);
      if (val === undefined) delete manual.apScores[courseId]; else manual.apScores[courseId] = val;
      saveManual();
      renderICCView();
      return;
    }
    if (!e.target.dataset.manualKey) return;
    const key = e.target.dataset.manualKey;
    manual[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    saveManual();
    if (key === 'iccGpaOk') renderICCView(); else renderProgressView();
  });
}

/* =========================================================
   CREDIT MATH HELPERS
   ========================================================= */
function parseCredits(c) {
  if (typeof c.credits === 'number') return c.credits;
  if (typeof c.credits === 'string') {
    const m = c.credits.match(/\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : 0;
  }
  return 0;
}

function buildBuckets() {
  const buckets = {}; // id -> { credits_needed, category, required, label, earned, contributions }
  const cats = diplomaRules.base_diploma_requirements;
  Object.entries(cats).forEach(([catKey, cat]) => {
    if (cat.required) cat.required.forEach(r => {
      buckets[r.id] = { credits_needed: r.credits, category: catKey, required: true, label: REQUIREMENT_LABELS[r.id] || r.id, earned: 0, contributions: [] };
    });
    if (cat.flexible) cat.flexible.forEach(f => {
      buckets[f.id] = { credits_needed: f.credits, category: catKey, required: false, label: REQUIREMENT_LABELS[f.id] || f.id, earned: 0, contributions: [] };
    });
  });
  buckets['personalized_electives'] = { credits_needed: cats.personalized_electives.total_credits, category: 'personalized_electives', required: false, label: 'Personalized Electives', earned: 0, contributions: [] };
  return buckets;
}

function computeDiplomaProgress() {
  const buckets = buildBuckets();
  const entries = allYearsSchedules().filter(e => coursesById[e.id]);

  // Computer Science pairing (IDOE memo): Principles of Computing counts for Computer Science only together with a listed partner course.
  const csPairActive = entries.some(e => coursesById[e.id].cs_pair_role === 'anchor') && entries.some(e => coursesById[e.id].cs_pair_role === 'partner');
  const csReq = 'stem.computer_science';

  entries.forEach(entry => {
    let c0 = coursesById[entry.id];
    if (c0.cs_pair_role && csPairActive && buckets[csReq] && buckets[csReq].earned < buckets[csReq].credits_needed) {
      c0 = { ...c0, diploma_requirement_id: csReq, diploma_requirement_id_fallback: 'stem.stem_focused' };
    }
    // A combined course (e.g. Personal Financial Responsibility + Economics) can count as two separate courses,
    // each with its own state code and diploma requirement.
    const parts = c0.credit_split
      ? c0.credit_split.map(p => ({ c: { ...c0, diploma_requirement_id: p.requirement, diploma_requirement_id_options: null, diploma_requirement_id_fallback: null }, credits: p.credits }))
      : [{ c: c0, credits: parseCredits(c0) }];
    parts.forEach(({ c, credits }) => {
    let targetId = null;
    if (c.diploma_requirement_id_options) {
      const viable = c.diploma_requirement_id_options.filter(id => buckets[id] && buckets[id].earned < buckets[id].credits_needed);
      if (viable.length) {
        // Prefer the option with the smallest remaining need - fills scarcer/smaller requirements first
        targetId = viable.reduce((best, id) => {
          const remaining = buckets[id].credits_needed - buckets[id].earned;
          const bestRemaining = buckets[best].credits_needed - buckets[best].earned;
          return remaining < bestRemaining ? id : best;
        }, viable[0]);
      } else {
        targetId = 'personalized_electives'; // all named options already full - fall through to electives
      }
    } else if (c.diploma_requirement_id && c.diploma_requirement_id !== 'personalized_electives' && buckets[c.diploma_requirement_id]) {
      targetId = c.diploma_requirement_id;
      // Some courses have a fallback bucket if their primary one is already full - e.g. per the state eligibility
      // memo, any Biology/Computer Science/Additional Science course can also satisfy STEM-Focused credit once
      // its own primary science requirement is already met by another course. Only used once primary is FULL,
      // never in preference to it (unlike diploma_requirement_id_options, which picks whichever is scarcer).
      if (buckets[targetId].earned >= buckets[targetId].credits_needed && c.diploma_requirement_id_fallback && buckets[c.diploma_requirement_id_fallback]) {
        targetId = c.diploma_requirement_id_fallback;
      }
    } else {
      targetId = 'personalized_electives';
    }

    const bucket = buckets[targetId];
    if (targetId === 'personalized_electives') {
      bucket.earned += credits;
      if (credits > 0) bucket.contributions.push({ title: c.title, credits, year: entry._year });
    } else {
      // Cap what this bucket can absorb; anything beyond what the requirement needs rolls into Personalized Electives
      // instead of being lost, so a course worth more credits than a requirement needs still counts toward graduation.
      const remainingNeed = Math.max(bucket.credits_needed - bucket.earned, 0);
      const applied = Math.min(credits, remainingNeed);
      bucket.earned += applied;
      if (applied > 0) bucket.contributions.push({ title: c.title, credits: applied, year: entry._year });
      const leftover = credits - applied;
      if (leftover > 0) {
        buckets['personalized_electives'].earned += leftover;
        buckets['personalized_electives'].contributions.push({ title: c.title, credits: leftover, year: entry._year, note: `overflow from ${bucket.label}` });
      }
    }
    });
  });

  // category totals (capped at each bucket's need, so category can't over-fill from one flexible source alone beyond its own bucket cap)
  const catTotals = {};
  Object.entries(diplomaRules.base_diploma_requirements).forEach(([catKey, cat]) => {
    catTotals[catKey] = { earned: 0, needed: cat.total_credits, label: catKey, buckets: [], contributions: [] };
  });
  Object.entries(buckets).forEach(([id, b]) => {
    const capped = Math.min(b.earned, b.credits_needed);
    catTotals[b.category].earned += capped;
    catTotals[b.category].buckets.push({ id, ...b, capped });
    catTotals[b.category].contributions.push(...b.contributions);
  });

  return catTotals;
}

const CATEGORY_LABELS = {
  english: 'English', math: 'Mathematics', science_tech_engineering: 'Science, Technology & Engineering',
  social_studies: 'Social Studies', pe_health: 'PE & Health', personalized_electives: 'Personalized Electives',
  college_careers: 'College & Careers'
};

/* =========================================================
   SEAL COMPUTATION (Honors tier only - Plus tier coming soon)
   ========================================================= */
function creditsByTag(scheduleCourses, tag) {
  return scheduleCourses.filter(c => (c.flexible_category_tags || []).includes(tag)).reduce((sum, c) => sum + parseCredits(c), 0);
}
function creditsByReqPrefix(scheduleCourses, prefix) {
  return scheduleCourses.filter(c => (c.diploma_requirement_id || '').startsWith(prefix)).reduce((sum, c) => sum + parseCredits(c), 0);
}
function hasTag(scheduleCourses, tag) {
  return scheduleCourses.some(c => (c.flexible_category_tags || []).includes(tag));
}
function pathwayCounts(scheduleCourses) {
  const counts = {};
  scheduleCourses.forEach(c => (c.flexible_category_tags || []).forEach(t => {
    if (t.startsWith('cte_pathway.')) counts[t] = (counts[t] || 0) + 1;
  }));
  return counts;
}

function computeSeals() {
  const sc = allYearsSchedules().map(e => coursesById[e.id]).filter(Boolean);

  // ---- Enrollment Honors ----
  const wlCredits = creditsByTag(sc, 'seal.enrollment_honors_world_language');
  const ssCredits = creditsByReqPrefix(sc, 'ss.') + creditsByTag(sc, 'seal.enrollment_honors_ss_sixth_credit');
  const mathCredits = creditsByReqPrefix(sc, 'math.');
  const bioTaken = sc.some(c => c.diploma_requirement_id === 'stem.biology1_required');
  const chemTaken = hasTag(sc, 'seal.enrollment_honors_chemistry_required');
  const physicsOrLab = hasTag(sc, 'seal.enrollment_honors_physics_option') || creditsByTag(sc, 'seal.enrollment_honors_advanced_lab_science_option') >= 2;
  const scienceCredits = creditsByReqPrefix(sc, 'stem.biology1_required') + creditsByReqPrefix(sc, 'stem.additional_science');

  const enrollmentHonors = {
    name: 'Enrollment Honors Seal',
    items: [
      { label: `World Language: ${wlCredits} / 4 credits`, met: wlCredits >= 4 },
      { label: `Social Studies: ${ssCredits} / 6 credits`, met: ssCredits >= 6 },
      { label: `Math: ${mathCredits} / 8 credits`, met: mathCredits >= 8 },
      { label: `Science: Biology I, Chemistry, + Physics or Adv. Lab (${scienceCredits} cr.)`, met: bioTaken && chemTaken && physicsOrLab },
      { label: 'C or higher in all courses + cumulative B average', met: manual.bAverage, manual: true },
      { label: 'AP/IB/Cambridge credits, 6 college credits, or 1250 SAT / 26 ACT', met: manual.rigorMet, manual: true },
    ]
  };

  // ---- Employment Honors ----
  const pathways = pathwayCounts(sc);
  const pathway3 = Object.values(pathways).some(n => n >= 3);
  const employmentHonors = {
    name: 'Employment Honors Seal',
    items: [
      { label: pathway3 ? '3+ courses in one CTE pathway \u2713' : 'Complete 3 courses in one CTE pathway, or a Credential of Value', met: pathway3 || manual.credentialOfValue },
      { label: `Work-based learning hours: ${manual.wblHours || 0} / 150`, met: Number(manual.wblHours) >= 150, manual: true },
      { label: 'Skill development in Communication, Collaboration, Work Ethic', met: manual.employmentSkillDev, manual: true },
      { label: 'Attendance goal met (\u22643 unexcused absences)', met: manual.employmentAttendance, manual: true },
    ]
  };

  // ---- Enlistment & Service Honors ----
  const publicServiceCourse = hasTag(sc, 'seal.enlistment_honors_public_service_requirement');
  const enlistmentHonors = {
    name: 'Enlistment & Service Honors Seal',
    items: [
      { label: publicServiceCourse ? 'Introduction to Public Service taken \u2713' : 'Introduction to Public Service, or 1 year JROTC/Civil Air Patrol', met: publicServiceCourse || manual.jrotc },
      { label: `ASVAB score: ${manual.asvabScore || 'Not entered'} (need 31+)`, met: Number(manual.asvabScore) >= 31, manual: true },
      { label: 'Completed Career Exploration Program component', met: manual.careerExploration, manual: true },
      { label: 'Attendance goal met (\u22643 unexcused absences)', met: manual.enlistmentAttendance, manual: true },
      { label: 'Skill development, verified through military/veteran/public-safety mentorship', met: manual.enlistmentSkillDev, manual: true },
    ]
  };

  return [enrollmentHonors, employmentHonors, enlistmentHonors];
}

/* =========================================================
   RENDER
   ========================================================= */
/* =========================================================
   INDIANA COLLEGE CORE
   ========================================================= */
// A course counts toward one category, or (like Dual Credit Composition) is split into parts, one per college course.
function iccParts(icc) {
  return icc.parts ? icc.parts : [{ category: icc.category, credit_hours: icc.credit_hours }];
}
// AP courses can earn different credit by exam score (e.g. Calculus AB: a 3 earns 3 credits, a 4 or 5 earns 5).
function iccPartCredits(icc, part, score) {
  if (icc.score_credits && score !== undefined && icc.score_credits[String(score)] !== undefined) return icc.score_credits[String(score)];
  return part.credit_hours;
}
// A class counts in ONE category (except Dual Credit Composition, whose two college courses are separate parts).
// Within a category we use the fewest/smallest classes that meet the requirement; every other class counts as an ICC elective.
function allocateICCCategory(items, required) {
  const total = items.reduce((n, it) => n + it.credits, 0);
  if (total < required || items.length > 16) return { used: items, extra: total < required ? [] : [] };
  let best = null, bestSum = Infinity;
  for (let mask = 1; mask < (1 << items.length); mask++) {
    let sum = 0;
    for (let b = 0; b < items.length; b++) if (mask & (1 << b)) sum += items[b].credits;
    if (sum >= required && (sum < bestSum || (sum === bestSum && best && bitCount(mask) < bitCount(best)))) { best = mask; bestSum = sum; }
  }
  const used = [], extra = [];
  items.forEach((it, b) => (best & (1 << b) ? used : extra).push(it));
  return { used, extra };
}
function bitCount(n) { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; }

function computeICCProgress() {
  const entries = allYearsSchedules().filter(e => coursesById[e.id] && coursesById[e.id].icc);
  const categoryTotals = {};
  Object.entries(iccRules.categories).forEach(([k, v]) => { categoryTotals[k] = { earned: 0, label: v.label, min: v.required_credits, contributions: [] }; });
  const byCategory = {};
  const apCoursesNeedingScore = [];
  const countedCourses = [];

  entries.forEach(entry => {
    const c = coursesById[entry.id];
    const icc = c.icc;
    const score = manual.apScores[c.id];
    if (icc.requires_ap_score) {
      apCoursesNeedingScore.push({ id: c.id, title: c.title, score, minScore: icc.min_ap_score, scoreCredits: icc.score_credits || null });
      if (score === undefined || score < icc.min_ap_score) return; // doesn't count yet
    }
    let courseCredits = 0;
    iccParts(icc).forEach(part => {
      if (!categoryTotals[part.category]) return;
      const credits = iccPartCredits(icc, part, score);
      courseCredits += credits;
      (byCategory[part.category] = byCategory[part.category] || []).push({
        title: part.label ? `${c.title} (${part.label})` : c.title, credits, year: entry._year, vincennes: !!icc.vincennes_sourced, isEstimate: !!icc.is_estimate
      });
    });
    countedCourses.push({ id: c.id, title: c.title, credits: courseCredits, vincennes: icc.vincennes_sourced, isEstimate: icc.is_estimate });
  });

  const electives = { earned: 0, needed: iccRules.electives_required, contributions: [] };
  const totalContributions = [], vincennesContributions = [];
  let totalCredits = 0, vincennesCredits = 0;
  Object.entries(categoryTotals).forEach(([k, cat]) => {
    const items = byCategory[k] || [];
    const { used, extra } = allocateICCCategory(items, cat.min);
    used.forEach(it => { cat.earned += it.credits; cat.contributions.push(it); });
    extra.forEach(it => { electives.earned += it.credits; electives.contributions.push({ ...it, title: `${it.title} (${cat.label} is already met)` }); });
    items.forEach(it => {
      totalCredits += it.credits;
      totalContributions.push({ title: it.title, credits: it.credits, year: it.year, note: cat.label });
      if (it.vincennes) { vincennesCredits += it.credits; vincennesContributions.push({ title: it.title, credits: it.credits, year: it.year, note: cat.label }); }
    });
  });
  const categoriesMet = Object.values(categoryTotals).every(cat => cat.earned >= cat.min);

  return { categoryTotals, electives, categoriesMet, totalCredits, vincennesCredits, apCoursesNeedingScore, countedCourses, totalContributions, vincennesContributions };
}

function renderICCView() {
  const el = document.getElementById('iccView');
  if (!iccRules) { el.innerHTML = `<p class="progress-intro">Loading&hellip;</p>`; return; }
  const r = computeICCProgress();

  let html = assumedPrereqNoteHTML() + `<p class="progress-intro">The Indiana College Core is a 30-credit-hour block of college coursework that transfers between Indiana public colleges and universities. At FCHS you earn it through the Vincennes University checklist: 22 credits across seven categories (Composition 3, Writing 3, Communication 3, Mathematics 3, Lab Science 4, Social Science 3, Humanities 3) plus 8 credits of ICC electives. Each class counts in only one category; if a category is already met, that class counts as an ICC elective. This is an estimate based on your dual-credit and AP courses.</p>
  <p class="progress-intro">At least 15 of the 30 credits must come directly through Vincennes University dual credit. Ivy Tech and AP credits don't count toward that 15-credit minimum, even though they can count toward the overall 30. To earn the ICC, you must keep a 2.0 average across the courses in your College Core block.</p>
  <p class="progress-intro">Always confirm your final plan with your counselor.</p>`;

  const totalPct = Math.min(100, Math.round((r.totalCredits / 30) * 100));
  const vinPct = Math.min(100, Math.round((r.vincennesCredits / 15) * 100));
  html += `<h2 class="progress-section-title">Overall Progress <span class="coming-soon">(click a card to see which courses count)</span></h2><div class="diploma-grid">
    <div class="prog-card" data-icctotal="total" style="cursor:pointer;">
      <p class="prog-card-title">Total ICC Credits<span class="prog-card-count">${r.totalCredits} / 30 cr.</span></p>
      <div class="prog-bar-track"><div class="prog-bar-fill${r.totalCredits >= 30 ? ' complete' : ''}" style="width:${totalPct}%;"></div></div>
    </div>
    <div class="prog-card" data-icctotal="vincennes" style="cursor:pointer;">
      <p class="prog-card-title">Vincennes-Sourced (need 15+)<span class="prog-card-count">${r.vincennesCredits} / 15 cr.</span></p>
      <div class="prog-bar-track"><div class="prog-bar-fill${r.vincennesCredits >= 15 ? ' complete' : ''}" style="width:${vinPct}%;"></div></div>
      <p class="prog-subitems">${r.vincennesCredits >= 15 ? '<span class="met">\u2713 Vincennes minimum met</span>' : '<span class="unmet">\u2013 Ivy Tech / AP credits don\u2019t count here</span>'}</p>
    </div>
  </div>`;

  html += `<h2 class="progress-section-title">By Category <span class="coming-soon">(click a card to see which courses count)</span></h2><div class="diploma-grid">`;
  Object.entries(r.categoryTotals).forEach(([catKey, cat]) => {
    const pct = Math.min(100, Math.round((cat.earned / cat.min) * 100));
    const meetsMin = cat.earned >= cat.min;
    html += `<div class="prog-card" data-icccat="${catKey}" style="cursor:pointer;">
      <p class="prog-card-title">${cat.label}<span class="prog-card-count">${cat.earned} / ${cat.min} cr.</span></p>
      <div class="prog-bar-track"><div class="prog-bar-fill${meetsMin ? ' complete' : ''}" style="width:${pct}%;"></div></div>
      <p class="prog-subitems">${meetsMin ? `<span class="met">\u2713 ${cat.min}-credit requirement met</span>` : `<span class="unmet">\u2013 Need ${cat.min - cat.earned} more credit${cat.min - cat.earned === 1 ? '' : 's'}</span>`}</p>
    </div>`;
  });
  const el8 = r.electives, elPct = Math.min(100, Math.round((el8.earned / el8.needed) * 100));
  html += `<div class="prog-card" data-icccat="electives" style="cursor:pointer;">
      <p class="prog-card-title">ICC Electives<span class="prog-card-count">${el8.earned} / ${el8.needed} cr.</span></p>
      <div class="prog-bar-track"><div class="prog-bar-fill${el8.earned >= el8.needed ? ' complete' : ''}" style="width:${elPct}%;"></div></div>
      <p class="prog-subitems">${el8.earned >= el8.needed ? '<span class="met">\u2713 Elective credits met</span>' : `<span class="unmet">\u2013 Need ${el8.needed - el8.earned} more credit${el8.needed - el8.earned === 1 ? '' : 's'} from any checklist course</span>`}</p>
    </div>`;
  html += `</div>`;

  if (r.apCoursesNeedingScore.length) {
    html += `<div class="manual-panel">
      <h3>AP Exam Scores</h3>
      <p>These AP courses are in your schedule but only count toward the Core once you enter a qualifying score. Leave blank if not yet taken.</p>
      <div class="manual-grid">
        ${r.apCoursesNeedingScore.map(c => `
          <div class="manual-field">
            <label for="ap-${c.id}">${c.title} (need ${c.minScore}+${c.scoreCredits ? '; a 3 earns ' + c.scoreCredits['3'] + ' credits, a 4 or 5 earns ' + c.scoreCredits['4'] : ''})</label>
            <input type="number" id="ap-${c.id}" data-ap-score="${c.id}" min="1" max="5" value="${manual.apScores[c.id] ?? ''}">
          </div>`).join('')}
      </div>
    </div>`;
  }

  html += `<div class="manual-panel">
    <h3>Dual Credit GPA</h3>
    <p>To earn the Indiana College Core, you must maintain a 2.0 average in your College Core class block (FCHS checklist, rev 11/19/2026).</p>
    <div class="manual-field checkbox"><input type="checkbox" id="iccgpa" data-manual-key="iccGpaOk" ${manual.iccGpaOk ? 'checked' : ''}><label for="iccgpa">I am maintaining at least a 2.0 average in my College Core class block</label></div>
  </div>`;

  if (r.countedCourses.some(c => c.isEstimate)) {
    html += `<p class="progress-intro"><em>Some credit-hour values above are estimates for AP-only courses without a confirmed Vincennes pairing. Actual credit depends on your receiving institution's policy.</em></p>`;
  }

  el.innerHTML = html;
  Object.entries(r.categoryTotals).forEach(([catKey, cat]) => {
    const cardEl = el.querySelector(`[data-icccat="${catKey}"]`);
    if (cardEl) cardEl.addEventListener('click', () => openRequirementTray(cat.label, { earned: cat.earned, needed: cat.min, contributions: cat.contributions }));
  });
  const elCard = el.querySelector('[data-icccat="electives"]');
  if (elCard) elCard.addEventListener('click', () => openRequirementTray('ICC Electives', { earned: r.electives.earned, needed: r.electives.needed, contributions: r.electives.contributions }));
  const totalCard = el.querySelector('[data-icctotal="total"]');
  if (totalCard) totalCard.addEventListener('click', () => openRequirementTray('Total ICC Credits', { earned: r.totalCredits, needed: 30, contributions: r.totalContributions }));
  const vinCard = el.querySelector('[data-icctotal="vincennes"]');
  if (vinCard) vinCard.addEventListener('click', () => openRequirementTray('Vincennes-Sourced Credits', { earned: r.vincennesCredits, needed: 15, contributions: r.vincennesContributions }));
}

// Prerequisites the student marked "already taken" that are not on any year's schedule: their credit is not counted in progress.
function assumedPrereqLabels() {
  const onPlan = new Set();
  ALL_YEAR_KEYS.forEach(g => yearData[g].schedule.forEach(e => onPlan.add(e.id)));
  const out = [];
  ALL_YEAR_KEYS.forEach(g => yearData[g].schedule.forEach(e => (e.assumed || []).forEach(a => {
    if ((a.courses || []).some(id => onPlan.has(id))) return;
    if (out.indexOf(a.label) === -1) out.push(a.label);
  })));
  return out;
}
function assumedPrereqNoteHTML() {
  const labels = assumedPrereqLabels();
  if (!labels.length) return '';
  return `<p class="progress-note">\u2139 You marked ${labels.map(gEscHtml).join(', ')} as already taken, so ${labels.length > 1 ? 'those courses are' : 'that course is'} not counted in the totals below. Add ${labels.length > 1 ? 'them' : 'it'} to a year in your plan to include the credit.</p>`;
}

function renderProgressView() {
  const el = document.getElementById('progressView');
  const catTotals = computeDiplomaProgress();
  const seals = computeSeals();

  let html = assumedPrereqNoteHTML() + `<p class="progress-intro">This is an estimate based on the courses in your schedule${mode === 'builder' ? ' across all four years' : ''}. Credit-based items update automatically as you add or remove courses; a few things (GPA, test scores, attendance, work hours) can't be read from a course list, so enter those yourself below. Always confirm your final plan with your counselor.</p>`;

  html += `<h2 class="progress-section-title">Indiana Diploma Requirements <span class="coming-soon">(click a card to see which courses count)</span></h2>`;
  html += `<div class="diploma-grid">`;
  Object.entries(catTotals).forEach(([catKey, cat]) => {
    const pct = Math.min(100, Math.round((cat.earned / cat.needed) * 100));
    const complete = cat.earned >= cat.needed;
    html += `
      <div class="prog-card" data-reqcat="${catKey}" style="cursor:pointer;">
        <p class="prog-card-title">${CATEGORY_LABELS[catKey]}<span class="prog-card-count">${cat.earned} / ${cat.needed} cr.</span></p>
        <div class="prog-bar-track"><div class="prog-bar-fill${complete ? ' complete' : ''}" style="width:${pct}%;"></div></div>
        ${cat.buckets.length ? `<p class="prog-subitems">${cat.buckets.map(b => `<span class="${b.capped >= b.credits_needed ? 'met' : 'unmet'}">${b.capped >= b.credits_needed ? '\u2713' : '\u2013'} ${b.label} (${b.capped}/${b.credits_needed})</span>`).join('<br>')}</p>` : ''}
      </div>`;
  });
  html += `</div>`;

  html += `<h2 class="progress-section-title">Readiness Seals <span class="coming-soon">(Honors tier shown | Honors Plus coming soon)</span></h2>`;
  seals.forEach(seal => {
    const allMet = seal.items.every(i => i.met);
    html += `
      <div class="seal-card">
        <div class="seal-card-header">
          <p class="seal-card-title">${seal.name}</p>
          <span class="seal-status${allMet ? ' complete' : ''}">${allMet ? 'On track' : 'In progress'}</span>
        </div>
        <ul class="seal-criteria">
          ${seal.items.map(i => `<li><span class="check ${i.met ? 'yes' : 'no'}">${i.met ? '\u2713' : '\u2013'}</span>${i.label}${i.manual ? '<span class="manual-tag">enter below</span>' : ''}</li>`).join('')}
        </ul>
      </div>`;
  });

  html += `
    <div class="manual-panel">
      <h3>Self-reported information</h3>
      <p>These can't be determined from your course selection | fill in what applies. Saved automatically on this device.</p>
      <div class="manual-grid">
        <div class="manual-field checkbox"><input type="checkbox" id="m1" data-manual-key="bAverage" ${manual.bAverage ? 'checked' : ''}><label for="m1">Cumulative B average, C or higher in all courses</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m2" data-manual-key="rigorMet" ${manual.rigorMet ? 'checked' : ''}><label for="m2">Met AP/IB/college-credit or SAT/ACT rigor requirement</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m3" data-manual-key="credentialOfValue" ${manual.credentialOfValue ? 'checked' : ''}><label for="m3">Earned a Credential of Value</label></div>
        <div class="manual-field"><label for="m4">Work-based learning hours</label><input type="number" id="m4" data-manual-key="wblHours" value="${manual.wblHours}" min="0"></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m5" data-manual-key="employmentSkillDev" ${manual.employmentSkillDev ? 'checked' : ''}><label for="m5">Employment skill development verified</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m6" data-manual-key="employmentAttendance" ${manual.employmentAttendance ? 'checked' : ''}><label for="m6">Employment attendance goal met</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m7" data-manual-key="jrotc" ${manual.jrotc ? 'checked' : ''}><label for="m7">Completed 1 year JROTC / Civil Air Patrol</label></div>
        <div class="manual-field"><label for="m8">ASVAB score</label><input type="number" id="m8" data-manual-key="asvabScore" value="${manual.asvabScore}" min="0" max="99"></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m9" data-manual-key="careerExploration" ${manual.careerExploration ? 'checked' : ''}><label for="m9">Career Exploration Program component completed</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m10" data-manual-key="enlistmentAttendance" ${manual.enlistmentAttendance ? 'checked' : ''}><label for="m10">Enlistment attendance goal met</label></div>
        <div class="manual-field checkbox"><input type="checkbox" id="m11" data-manual-key="enlistmentSkillDev" ${manual.enlistmentSkillDev ? 'checked' : ''}><label for="m11">Enlistment skill development verified</label></div>
      </div>
    </div>`;

  el.innerHTML = html;
  Object.keys(catTotals).forEach(catKey => {
    const cardEl = el.querySelector(`[data-reqcat="${catKey}"]`);
    if (cardEl) cardEl.addEventListener('click', () => openRequirementTray(CATEGORY_LABELS[catKey], catTotals[catKey]));
  });
}

function openRequirementTray(catLabel, cat) {
  const panel = document.getElementById('reqTrayPanel');
  const scrim = document.getElementById('reqScrim');
  const content = document.getElementById('reqTrayContent');
  let html = `<h2>${catLabel}</h2><div class="detail-code">${cat.earned} / ${cat.needed} credits</div>`;
  if (!cat.contributions.length) {
    html += `<p style="color:var(--ink-dim);font-size:0.9rem;">No courses in your plan are currently counting toward this requirement.</p>`;
  } else {
    html += `<ul>` + cat.contributions.map(c =>
      `<li><strong>${c.title}</strong> | ${c.credits} credit${c.credits === 1 ? '' : 's'} | ${GRADE_LABELS[c.year] || c.year}${c.note ? ` <em style="color:var(--ink-dim);">(${c.note})</em>` : ''}</li>`
    ).join('') + `</ul>`;
  }
  content.innerHTML = html;
  panel.classList.add('open');
  scrim.classList.add('open');
}
document.getElementById('reqTrayClose').addEventListener('click', closeReqTray);
document.getElementById('reqScrim').addEventListener('click', closeReqTray);
function closeReqTray() {
  document.getElementById('reqTrayPanel').classList.remove('open');
  document.getElementById('reqScrim').classList.remove('open');
}

/* =========================================================
   PRINT / SAVE
   ========================================================= */
function initPrint() {
  document.getElementById('printOpenBtn').addEventListener('click', () => {
    populatePrintYears();
    document.getElementById('printOverlay').style.display = 'flex';
  });
  document.getElementById('printCancelBtn').addEventListener('click', () => {
    document.getElementById('printOverlay').style.display = 'none';
  });
  document.getElementById('printGenerateBtn').addEventListener('click', generatePrintDoc);
}

function populatePrintYears() {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status }; // sync in-memory edits
  const list = document.getElementById('printYearsList');
  list.innerHTML = ALL_YEAR_KEYS.map(g => {
    const count = yearData[g].schedule.length;
    return `<label><input type="checkbox" class="print-year-cb" value="${g}" ${count > 0 ? 'checked' : ''}> ${GRADE_LABELS[g]} (${count} course${count === 1 ? '' : 's'})</label>`;
  }).join('');
}

function printHeaderHTML() {
  const name = document.getElementById('printStudentName').value.trim();
  return `<div class="print-header">
    <img src="assets/logo.png" alt="FCHS">
    <div>
      <h1>Franklin Central High School &mdash; Course Plan</h1>
      <p>${name ? 'Student: ' + name : 'Student: _______________________________'} &nbsp;&nbsp;|&nbsp;&nbsp; Generated: ${new Date().toLocaleDateString()}</p>
    </div>
  </div>`;
}

function buildPrintSchedulePage(grade) {
  const yd = grade === activeGrade ? { schedule, alternates, status: yearData[grade].status } : yearData[grade];
  const sem1 = [], sem2 = [], alt = [];
  yd.schedule.forEach(entry => {
    const c = coursesById[entry.id];
    if (!c) return;
    const notes = [isAP(c) ? 'AP' : null, c.dual_credit ? 'Dual Credit' : null].filter(Boolean).join(', ');
    const row = `<tr><td>${c.title}</td><td>${c.state_course_code || ''}</td><td>${c.credits}</td><td>${notes}</td></tr>`;
    if (entryIsFullYear(entry, c)) { sem1.push(row); sem2.push(row); }
    else if (entry.semester === 2) sem2.push(row); else sem1.push(row);
  });
  yd.alternates.forEach(entry => {
    const c = coursesById[entry.id];
    if (c) alt.push(`<li>${c.title}</li>`);
  });
  return `<div class="print-page">
    ${printHeaderHTML()}
    <p class="print-meta-line"><strong>${GRADE_LABELS[grade]}</strong> &nbsp;&mdash;&nbsp; ${yd.status === 'completed' ? 'Completed' : 'Planning'}</p>
    <p class="print-section-title">Semester 1</p>
    <table class="print-table"><thead><tr><th>Course</th><th>Code</th><th>Credits</th><th>Notes</th></tr></thead><tbody>${sem1.join('') || '<tr><td colspan="4">No courses</td></tr>'}</tbody></table>
    <p class="print-section-title">Semester 2</p>
    <table class="print-table"><thead><tr><th>Course</th><th>Code</th><th>Credits</th><th>Notes</th></tr></thead><tbody>${sem2.join('') || '<tr><td colspan="4">No courses</td></tr>'}</tbody></table>
    ${alt.length ? `<p class="print-section-title">Alternatives</p><ul>${alt.join('')}</ul>` : ''}
  </div>`;
}

function buildPrintDiplomaPage() {
  const catTotals = computeDiplomaProgress();
  const seals = computeSeals();
  const rows = Object.entries(catTotals).map(([k, cat]) =>
    `<tr><td>${CATEGORY_LABELS[k]}</td><td>${cat.earned} / ${cat.needed}</td><td>${cat.earned >= cat.needed ? 'Met' : 'Not yet met'}</td></tr>`
  ).join('');
  const sealRows = seals.map(seal => {
    const allMet = seal.items.every(i => i.met);
    return `<tr><td>${seal.name}</td><td>${allMet ? 'On track' : 'In progress'}</td><td style="font-size:0.78rem;">${seal.items.map(i => `${i.met ? '\u2713' : '\u2013'} ${i.label}`).join('; ')}</td></tr>`;
  }).join('');
  return `<div class="print-page">
    ${printHeaderHTML()}
    <p class="print-section-title">Indiana Diploma Requirements</p>
    <table class="print-table"><thead><tr><th>Requirement</th><th>Credits</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="print-section-title">Readiness Seals (Honors tier)</p>
    <table class="print-table"><thead><tr><th>Seal</th><th>Status</th><th>Criteria</th></tr></thead><tbody>${sealRows}</tbody></table>
    <p class="print-note">This is an estimate based on courses in the student's plan, not an official credit audit. Confirm with your school counselor.</p>
  </div>`;
}

function buildPrintICCPage() {
  if (!iccRules) return '';
  const r = computeICCProgress();
  const catRows = Object.values(r.categoryTotals).map(cat =>
    `<tr><td>${cat.label}</td><td>${cat.earned} cr.</td><td>${cat.min} required</td></tr>`
  ).join('') + `<tr><td>ICC Electives</td><td>${r.electives.earned} cr.</td><td>${r.electives.needed} required</td></tr>`;
  return `<div class="print-page">
    ${printHeaderHTML()}
    <p class="print-section-title">Indiana College Core Progress</p>
    <p class="print-meta-line">Total: ${r.totalCredits} / 30 credits &nbsp;|&nbsp; Vincennes-sourced: ${r.vincennesCredits} / 15 credits (required)</p>
    <table class="print-table"><thead><tr><th>Category</th><th>Earned</th><th>Requirement</th></tr></thead><tbody>${catRows}</tbody></table>
    <p class="print-note">Students must maintain a 2.0 average in the College Core class block to earn the certificate. This is an estimate; confirm with your school counselor.</p>
  </div>`;
}

function signatureBlockHTML() {
  return `<div class="print-page">
    ${printHeaderHTML()}
    <p class="print-section-title">Approval Signatures</p>
    <div class="print-sig-block">
      <div class="print-sig-line"><span class="line"></span><span class="sig-label">Student Signature</span><span class="line" style="max-width:100px;"></span><span class="sig-label">Date</span></div>
      <div class="print-sig-line"><span class="line"></span><span class="sig-label">Parent/Guardian Signature</span><span class="line" style="max-width:100px;"></span><span class="sig-label">Date</span></div>
      <div class="print-sig-line"><span class="line"></span><span class="sig-label">Counselor Signature</span><span class="line" style="max-width:100px;"></span><span class="sig-label">Date</span></div>
    </div>
  </div>`;
}

function generatePrintDoc() {
  const includeSchedule = document.getElementById('printSchedule').checked;
  const includeDiploma = document.getElementById('printDiploma').checked;
  const includeICC = document.getElementById('printICC').checked;
  const includeSig = document.getElementById('printSignatures').checked;
  const selectedYears = Array.from(document.querySelectorAll('.print-year-cb:checked')).map(cb => cb.value === 'JH' ? 'JH' : Number(cb.value));

  let pages = '';
  if (includeSchedule) selectedYears.forEach(g => { pages += buildPrintSchedulePage(g); });
  if (includeDiploma) pages += buildPrintDiplomaPage();
  if (includeICC && iccRules) pages += buildPrintICCPage();
  if (includeSig) pages += signatureBlockHTML();

  if (!pages) { alert('Select at least one thing to include.'); return; }

  document.getElementById('printDoc').innerHTML = pages;
  document.getElementById('printOverlay').style.display = 'none';
  document.body.classList.add('printing');
  window.onafterprint = () => { document.body.classList.remove('printing'); };
  // Small delay so the browser finishes laying out the newly-injected content before pagination is calculated
  setTimeout(() => {
    window.print();
    setTimeout(() => document.body.classList.remove('printing'), 1000); // fallback in case onafterprint doesn't fire
  }, 50);
}

/* =========================================================
   SHARE LINK (URL-encoded snapshot, no server/backend needed)
   ========================================================= */
function encodeShareData(obj) {
  const json = JSON.stringify(obj);
  return btoa(unescape(encodeURIComponent(json)));
}
function decodeShareData(str) {
  try {
    const json = decodeURIComponent(escape(atob(str)));
    return JSON.parse(json);
  } catch (e) { return null; }
}
function buildSharePayload() {
  yearData[activeGrade] = { schedule, alternates, status: yearData[activeGrade].status };
  return { v: 1, name: activeProfileName(), mode, currentGrade, yearData, manual, favorites };
}
function generateShareLink() {
  const encoded = encodeShareData(buildSharePayload());
  return `${window.location.origin}${window.location.pathname}?share=${encoded}`;
}
function initShare() {
  document.getElementById('shareOpenBtn').addEventListener('click', () => {
    document.getElementById('shareLinkOutput').value = generateShareLink();
    document.getElementById('shareOverlay').style.display = 'flex';
  });
  document.getElementById('shareCloseBtn').addEventListener('click', () => {
    document.getElementById('shareOverlay').style.display = 'none';
  });
  document.getElementById('shareCopyBtn').addEventListener('click', () => {
    const input = document.getElementById('shareLinkOutput');
    input.select();
    navigator.clipboard.writeText(input.value).then(() => {
      const btn = document.getElementById('shareCopyBtn');
      const original = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = original; }, 1500);
    }).catch(() => { /* clipboard API unavailable - the selected text is still there for manual copy */ });
  });
}

/* =========================================================
   READ-ONLY SHARED VIEW
   ========================================================= */
let readOnlyPayload = null;

function checkForSharedLink() {
  const params = new URLSearchParams(window.location.search);
  const shared = params.get('share');
  if (!shared) return false;
  const payload = decodeShareData(shared);
  if (!payload || !payload.yearData) return false;
  readOnlyPayload = payload;
  return true;
}

function enterReadOnlyView() {
  // Point the normal global state at the shared data (never persisted anywhere while in this mode)
  mode = readOnlyPayload.mode;
  currentGrade = readOnlyPayload.currentGrade;
  yearData = readOnlyPayload.yearData;
  favorites = Array.isArray(readOnlyPayload.favorites) ? readOnlyPayload.favorites.filter(x => typeof x === 'string') : [];
  ALL_YEAR_KEYS.forEach(g => { if (!yearData[g]) yearData[g] = { schedule: [], alternates: [], status: 'planned' }; });
  activeGrade = mode === 'builder' ? currentGrade : 9;
  schedule = yearData[activeGrade].schedule;
  alternates = yearData[activeGrade].alternates;
  manual = { ...MANUAL_DEFAULTS, ...(readOnlyPayload.manual || {}) };

  document.getElementById('setupOverlay').style.display = 'none';
  document.getElementById('helpOverlay').style.display = 'none';
  document.getElementById('catalogView').style.display = 'none';
  document.getElementById('progressView').style.display = 'none';
  document.getElementById('iccView').style.display = 'none';
  document.querySelector('nav.view-tabs').style.display = 'none';
  document.getElementById('yearTabs').style.display = 'none';
  document.getElementById('scheduleTray').style.display = 'none';

  document.getElementById('readOnlyName').textContent = `${readOnlyPayload.name || 'a shared plan'}\u2019s plan`;
  document.getElementById('readOnlyBanner').style.display = 'flex';
  renderReadOnlyView();
}

function renderReadOnlyView() {
  const el = document.getElementById('readOnlyView');
  let html = '';

  ALL_YEAR_KEYS.forEach(g => {
    if (!yearData[g].schedule.length && !yearData[g].alternates.length) return;
    const sem1 = [], sem2 = [], alt = [];
    yearData[g].schedule.forEach(entry => {
      const c = coursesById[entry.id];
      if (!c) return;
      const notes = [isAP(c) ? 'AP' : null, c.dual_credit ? 'Dual Credit' : null].filter(Boolean).join(', ');
      const row = `<tr><td>${c.title}</td><td>${c.credits}</td><td>${notes}</td></tr>`;
      if (entryIsFullYear(entry, c)) { sem1.push(row); sem2.push(row); }
      else if (entry.semester === 2) sem2.push(row); else sem1.push(row);
    });
    yearData[g].alternates.forEach(entry => { const c = coursesById[entry.id]; if (c) alt.push(`<li>${c.title}</li>`); });
    html += `<div class="ro-section">
      <h2 class="ro-section-title">${GRADE_LABELS[g]}</h2>
      <p class="ro-meta">${yearData[g].status === 'completed' ? 'Completed' : 'Planning'}</p>
      <table class="ro-table"><thead><tr><th>Semester 1</th><th>Credits</th><th>Notes</th></tr></thead><tbody>${sem1.join('') || '<tr><td colspan="3">No courses</td></tr>'}</tbody></table>
      <table class="ro-table"><thead><tr><th>Semester 2</th><th>Credits</th><th>Notes</th></tr></thead><tbody>${sem2.join('') || '<tr><td colspan="3">No courses</td></tr>'}</tbody></table>
      ${alt.length ? `<p class="ro-meta"><strong>Alternatives:</strong></p><ul>${alt.join('')}</ul>` : ''}
    </div>`;
  });

  const favTitles = favorites.map(id => coursesById[id]).filter(Boolean).map(c => `<li>${gEscHtml(c.title)}</li>`);
  if (favTitles.length) html += `<div class="ro-section"><h2 class="ro-section-title">Favorite Courses</h2><ul>${favTitles.join('')}</ul></div>`;

  if (diplomaRules) {
    const catTotals = computeDiplomaProgress();
    const seals = computeSeals();
    const rows = Object.entries(catTotals).map(([k, cat]) => `<tr><td>${CATEGORY_LABELS[k]}</td><td>${cat.earned} / ${cat.needed}</td><td>${cat.earned >= cat.needed ? 'Met' : 'Not yet met'}</td></tr>`).join('');
    const sealRows = seals.map(seal => `<tr><td>${seal.name}</td><td>${seal.items.every(i => i.met) ? 'On track' : 'In progress'}</td></tr>`).join('');
    html += `<div class="ro-section">
      <h2 class="ro-section-title">Indiana Diploma Progress</h2>
      <table class="ro-table"><thead><tr><th>Requirement</th><th>Credits</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
      <table class="ro-table"><thead><tr><th>Readiness Seal</th><th>Status</th></tr></thead><tbody>${sealRows}</tbody></table>
    </div>`;
  }

  if (iccRules) {
    const r = computeICCProgress();
    const catRows = Object.values(r.categoryTotals).map(cat => `<tr><td>${cat.label}</td><td>${cat.earned} / ${cat.min} cr.</td></tr>`).join('') + `<tr><td>ICC Electives</td><td>${r.electives.earned} / ${r.electives.needed} cr.</td></tr>`;
    html += `<div class="ro-section">
      <h2 class="ro-section-title">Indiana College Core Progress</h2>
      <p class="ro-meta">Total: ${r.totalCredits} / 30 &nbsp;|&nbsp; Vincennes-sourced: ${r.vincennesCredits} / 15</p>
      <table class="ro-table"><thead><tr><th>Category</th><th>Earned</th></tr></thead><tbody>${catRows}</tbody></table>
    </div>`;
  }

  el.innerHTML = html || `<p class="ro-meta">This shared plan doesn't have any courses in it yet.</p>`;
  el.style.display = 'block';
}

function initSaveCopy() {
  document.getElementById('saveCopyBtn').addEventListener('click', openSaveCopyModal);
  document.getElementById('saveCopyCancelBtn').addEventListener('click', () => {
    document.getElementById('saveCopyOverlay').style.display = 'none';
  });
  document.getElementById('saveCopyNewBtn').addEventListener('click', () => {
    const name = document.getElementById('saveCopyNewName').value.trim();
    if (!name) { alert('Enter a name for this plan.'); return; }
    saveSharedAsNewProfile(name);
  });
}
function openSaveCopyModal() {
  const sharedName = readOnlyPayload.name || 'Shared Plan';
  document.getElementById('saveCopyNewName').value = sharedName;

  // Look for an existing profile with a matching name, on this device
  const existing = [{ id: 'default', name: getDefaultProfileName() }, ...getProfiles()].find(p => p.name.toLowerCase() === sharedName.toLowerCase());
  const replaceWrap = document.getElementById('saveCopyReplaceOption');
  if (existing) {
    replaceWrap.style.display = 'block';
    const btn = document.getElementById('saveCopyReplaceBtn');
    btn.textContent = `Replace "${existing.name}"`;
    btn.onclick = () => replaceSharedIntoProfile(existing.id);
  } else {
    replaceWrap.style.display = 'none';
  }
  document.getElementById('saveCopyOverlay').style.display = 'flex';
}
function writeProfileData(id, payload) {
  const write = (base, value) => {
    const key = id === 'default' ? base : `fchs-profile-${id}-${base}`;
    localStorage.setItem(key, value);
  };
  write('fchs-mode', payload.mode || 'builder');
  write('fchs-current-grade', String(payload.currentGrade || 9));
  write('fchs-yeardata', JSON.stringify(payload.yearData));
  write('fchs-manual-inputs', JSON.stringify({ ...MANUAL_DEFAULTS, ...(payload.manual || {}) }));
  write('fchs-favorites', JSON.stringify(Array.isArray(payload.favorites) ? payload.favorites : []));
}
function saveSharedAsNewProfile(name) {
  const id = 'p' + Date.now() + Math.floor(Math.random() * 1000);
  writeProfileData(id, readOnlyPayload);
  const profiles = getProfiles();
  profiles.push({ id, name, createdAt: new Date().toISOString() });
  saveProfilesList(profiles);
  exitReadOnlyAndSwitchTo(id);
}
function replaceSharedIntoProfile(id) {
  if (!confirm(`This will overwrite the current data in this plan with the shared plan's data. Continue?`)) return;
  writeProfileData(id, readOnlyPayload);
  exitReadOnlyAndSwitchTo(id);
}
function exitReadOnlyAndSwitchTo(profileId) {
  document.getElementById('saveCopyOverlay').style.display = 'none';
  document.getElementById('readOnlyBanner').style.display = 'none';
  document.getElementById('readOnlyView').style.display = 'none';
  document.querySelector('nav.view-tabs').style.display = '';
  document.getElementById('yearTabs').style.display = '';
  document.getElementById('scheduleTray').style.display = '';
  // Clear the ?share= parameter so refreshing the page doesn't re-enter read-only mode
  window.history.replaceState({}, '', window.location.pathname);
  readOnlyPayload = null;
  switchProfile(profileId, true); // skipPersist - nothing real to persist, we were in a temporary read-only state
}

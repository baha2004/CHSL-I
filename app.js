const SUBJECTS = [
  { key: "english", name: "English" },
  { key: "ga", name: "General Awareness" },
  { key: "quant", name: "Quant Aptitude" },
  { key: "reasoning", name: "Reasoning" },
];

const LS_CFG = "chsl_pwa_config_v1";
const LS_CACHE = "chsl_pwa_test_cache_v1";
const LS_QUEUE = "chsl_pwa_sync_queue_v1";
const LS_ATTEMPTS = "chsl_pwa_attempts_v2";

const appState = {
  config: loadJSON(LS_CFG, { url: "", token: "SECRET_TOKEN" }),
  cache: loadJSON(LS_CACHE, {}),
  queue: loadJSON(LS_QUEUE, []),
  attempts: loadJSON(LS_ATTEMPTS, {}),
  selectedSubject: "quant",
  exam: null,
  activeReview: null,
};

function loadJSON(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

let toastTimer = null;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
}

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  return (
    String(Math.floor(s / 60)).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
}

function normalizeTimeStr(val) {
  if (!val) return "00:00";
  const s = String(val).trim();
  const ampm = s.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const isPM = ampm[3].toUpperCase() === "PM";
    if (!isPM && h === 12) h = 0;
    else if (isPM && h < 12) h += 12;
    return `${String(h).padStart(2, "0")}:${ampm[2].padStart(2, "0")}`;
  }
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return "00:00";
  return `${m[1].padStart(2, "0")}:${m[2].padStart(2, "0")}`;
}

function parseMMSS(str) {
  const clean = normalizeTimeStr(str);
  const [m, s] = clean.split(":").map(Number);
  return isNaN(m) || isNaN(s) ? 0 : m * 60 + s;
}

function fmtTimestamp(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function attemptKey(subjectKey, tabName) {
  return `${subjectKey}::${tabName}`;
}

function getSavedAttempt(subjectKey, tabName) {
  const local = appState.attempts[attemptKey(subjectKey, tabName)];
  if (local) {
    let totalSec = 0;
    const responses = (local.responses || []).map((r) => {
      const t = normalizeTimeStr(r.time);
      totalSec += parseMMSS(t);
      return { ...r, time: t };
    });
    const totalTime =
      local.summary?.totalTime && local.summary.totalTime !== "00:00"
        ? normalizeTimeStr(local.summary.totalTime)
        : fmtMMSS(totalSec);
    return { ...local, responses, summary: { ...local.summary, totalTime } };
  }

  const qs = appState.cache[subjectKey]?.tests?.[tabName];
  if (!Array.isArray(qs) || qs.length === 0) return null;

  const hasSheetAttempt = qs.some(
    (q) =>
      (q.savedResult && q.savedResult.trim() !== "") ||
      (q.savedAnswer && q.savedAnswer.trim() !== ""),
  );
  if (!hasSheetAttempt) return null;

  let correct = 0,
    wrong = 0,
    unattempted = 0,
    totalSec = 0;
  const responses = qs.map((q) => {
    const ans = (q.savedAnswer || "").trim() || "-";
    let status = (q.savedResult || "").trim();
    if (!status) {
      status =
        ans === "-" ? "Unattempted" : ans === q.correct ? "Correct" : "Wrong";
    }
    if (status === "Correct") correct++;
    else if (status === "Wrong") wrong++;
    else unattempted++;
    const tStr = normalizeTimeStr(q.savedTime);
    totalSec += parseMMSS(tStr);
    return { qNo: q.qNo, yourAnswer: ans, result: status, time: tStr };
  });

  const attempted = correct + wrong;
  const score = correct * 2 - wrong * 0.5;
  const maxMarks = qs.length * 2;
  const accuracy =
    attempted > 0 ? ((correct / attempted) * 100).toFixed(1) + "%" : "0.0%";

  return {
    responses,
    summary: {
      timestamp: "",
      score,
      maxMarks,
      accuracy,
      attempted,
      correct,
      wrong,
      unattempted,
      totalTime: fmtMMSS(totalSec),
    },
    syncNote: "Loaded from Google Sheet",
  };
}

// ==================== SERVICE WORKER & NETWORK ====================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

function updateNetworkUI() {
  const dot = document.getElementById("net-dot");
  if (navigator.onLine) {
    dot.className = "dot dot-online";
    dot.title = "Online";
    if (appState.queue.length > 0 && appState.config.url) flushSyncQueue();
  } else {
    dot.className = "dot dot-offline";
    dot.title = "Offline";
  }
  const qBtn = document.getElementById("sync-queue-btn");
  document.getElementById("pending-count").textContent = appState.queue.length;
  qBtn.classList.toggle("hidden", appState.queue.length === 0);
}
window.addEventListener("online", updateNetworkUI);
window.addEventListener("offline", updateNetworkUI);

// ==================== APPS SCRIPT API ====================
async function apiGet(params) {
  if (!appState.config.url) throw new Error("Set Apps Script URL in ⚙");
  const u = new URL(appState.config.url);
  u.searchParams.set("token", appState.config.token || "");
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u.toString(), { method: "GET" });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Script error");
  return data;
}

async function apiPost(payload) {
  if (!appState.config.url) throw new Error("Set Apps Script URL in ⚙");
  const res = await fetch(appState.config.url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...payload, token: appState.config.token || "" }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Sync failed");
  return data;
}

async function flushSyncQueue() {
  if (!navigator.onLine || !appState.config.url || appState.queue.length === 0)
    return;
  const remaining = [];
  let synced = 0;
  for (const item of appState.queue) {
    try {
      await apiPost(item);
      synced++;
    } catch {
      remaining.push(item);
    }
  }
  appState.queue = remaining;
  saveJSON(LS_QUEUE, appState.queue);
  updateNetworkUI();
  if (synced > 0) toast(`Synced ${synced} test(s)`);
}

// ==================== HOME ====================
function renderSubjects() {
  const grid = document.getElementById("subject-grid");
  grid.innerHTML = "";
  SUBJECTS.forEach((s) => {
    const cachedTabs = Object.keys(appState.cache[s.key]?.tests || {}).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `subject-card ${appState.selectedSubject === s.key ? "active" : ""}`;
    btn.innerHTML = `
      <span class="subject-name">${s.name}</span>
      <span class="subject-count">${cachedTabs} cached</span>
    `;
    btn.addEventListener("click", () => {
      appState.selectedSubject = s.key;
      renderSubjects();
      renderTestList();
    });
    grid.appendChild(btn);
  });
}

function renderTestList() {
  const subj = SUBJECTS.find((s) => s.key === appState.selectedSubject);
  document.getElementById("selected-subject-heading").textContent = subj.name;
  const list = document.getElementById("test-list");
  list.innerHTML = "";

  const entry = appState.cache[subj.key] || { tabs: [], tests: {} };
  const tabs =
    entry.tabs && entry.tabs.length
      ? entry.tabs
      : Object.keys(entry.tests || {});

  if (tabs.length === 0) {
    list.innerHTML = `<div style="grid-column:1/-1; padding:1rem; text-align:center; color:var(--muted); font-size:0.84rem;">Tap ↻ to load tests.</div>`;
    return;
  }

  tabs.forEach((tab) => {
    const qs = entry.tests && entry.tests[tab];
    const isCached = Array.isArray(qs) && qs.length > 0;
    const savedAttempt = isCached ? getSavedAttempt(subj.key, tab) : null;

    const card = document.createElement("div");
    card.className = "test-card";

    let statusBadge = `<span class="badge badge-slate">Not cached</span>`;
    if (isCached && savedAttempt) {
      statusBadge = `<span class="badge badge-green">${savedAttempt.summary.score}/${savedAttempt.summary.maxMarks}</span>`;
    } else if (isCached) {
      statusBadge = `<span class="badge badge-indigo">${qs.length} Qs</span>`;
    }

    let actionsHTML = "";
    if (!isCached) {
      actionsHTML = `<button type="button" class="btn btn-primary btn-sm btn-grow dl-btn">⬇ Download</button>`;
    } else if (savedAttempt) {
      actionsHTML = `
        <button type="button" class="btn btn-outline btn-sm btn-grow review-btn">Review</button>
        <button type="button" class="btn btn-primary btn-sm btn-grow retake-btn">Retake</button>
        <button type="button" class="btn btn-outline btn-sm btn-icon dl-btn" title="Refresh">↻</button>
      `;
    } else {
      actionsHTML = `
        <button type="button" class="btn btn-primary btn-sm btn-grow start-btn">Start</button>
        <button type="button" class="btn btn-outline btn-sm btn-icon dl-btn" title="Refresh">↻</button>
      `;
    }

    card.innerHTML = `
      <div class="test-card-top">
        <strong style="font-size:0.95rem;">${tab}</strong>
        ${statusBadge}
      </div>
      <div class="test-card-actions">${actionsHTML}</div>
    `;

    card
      .querySelector(".dl-btn")
      ?.addEventListener("click", () => downloadTest(subj.key, tab));
    card
      .querySelector(".start-btn")
      ?.addEventListener("click", () => startExam(subj.key, tab));
    card
      .querySelector(".retake-btn")
      ?.addEventListener("click", () => startExam(subj.key, tab));
    card
      .querySelector(".review-btn")
      ?.addEventListener("click", () =>
        openReview(subj.key, tab, savedAttempt),
      );

    list.appendChild(card);
  });
}

async function refreshSubjectTabs() {
  if (!navigator.onLine) {
    toast("Offline");
    return;
  }
  const key = appState.selectedSubject;
  try {
    toast("Loading...");
    const data = await apiGet({ action: "listTests", subject: key });
    if (!appState.cache[key]) appState.cache[key] = { tabs: [], tests: {} };
    appState.cache[key].tabs = data.tabs || [];
    saveJSON(LS_CACHE, appState.cache);
    renderSubjects();
    renderTestList();
    toast(`${(data.tabs || []).length} test(s)`);
  } catch (err) {
    toast(err.message);
  }
}

async function downloadTest(subjectKey, tabName) {
  if (!navigator.onLine) {
    toast("Offline");
    return;
  }
  try {
    toast(`Caching ${tabName}...`);
    const data = await apiGet({
      action: "getTest",
      subject: subjectKey,
      tab: tabName,
    });
    if (!appState.cache[subjectKey])
      appState.cache[subjectKey] = { tabs: [tabName], tests: {} };
    appState.cache[subjectKey].tests[tabName] = data.questions || [];
    saveJSON(LS_CACHE, appState.cache);
    renderSubjects();
    renderTestList();
    toast(`${tabName} ready offline`);
  } catch (err) {
    toast(err.message);
  }
}

// ==================== EXAM ENGINE ====================
function startExam(subjectKey, tabName) {
  const questions = appState.cache[subjectKey]?.tests?.[tabName];
  if (!questions || !questions.length) {
    toast("Download first");
    return;
  }

  const modeVal = document.getElementById("timer-mode-select").value;
  let timerMode = "stopwatch";
  let countdownSec = 0;
  if (modeVal !== "stopwatch") {
    timerMode = "countdown";
    const mins =
      modeVal === "custom"
        ? Math.max(
            1,
            Math.min(
              180,
              parseInt(document.getElementById("custom-mins").value, 10) || 20,
            ),
          )
        : parseInt(modeVal, 10);
    countdownSec = mins * 60;
  }

  const qSec = {};
  questions.forEach((q) => {
    qSec[q.qNo] = 0;
  });

  appState.exam = {
    subjectKey,
    subjectName: SUBJECTS.find((s) => s.key === subjectKey).name,
    tabName,
    questions,
    idx: 0,
    answers: {},
    visited: { [questions[0].qNo]: true },
    marked: {},
    qSec,
    timerMode,
    elapsedSec: 0,
    remainingSec: countdownSec,
    paused: false,
    interval: null,
  };

  if (history.state?.view !== "exam") {
    history.pushState({ view: "exam" }, "", "#exam");
  }

  document.getElementById("home-view").classList.add("hidden");
  document.getElementById("results-view").classList.add("hidden");
  document.getElementById("exam-view").classList.remove("hidden");
  document.getElementById("exam-tab-badge").textContent =
    `${appState.exam.subjectName} • ${tabName}`;
  document.getElementById("pause-btn").textContent = "Pause";

  renderExamQuestion();
  renderExamPalette();
  updateExamTimerUI();
  window.scrollTo({ top: 0 });

  appState.exam.interval = setInterval(() => {
    const ex = appState.exam;
    if (!ex || ex.paused) return;
    ex.elapsedSec++;
    const curQ = ex.questions[ex.idx];
    ex.qSec[curQ.qNo] = (ex.qSec[curQ.qNo] || 0) + 1;
    if (ex.timerMode === "countdown") {
      ex.remainingSec--;
      if (ex.remainingSec <= 0) {
        ex.remainingSec = 0;
        updateExamTimerUI();
        finalizeExam();
        return;
      }
    }
    updateExamTimerUI();
  }, 1000);
}

function updateExamTimerUI() {
  const ex = appState.exam;
  if (!ex) return;
  const curQ = ex.questions[ex.idx];
  document.getElementById("main-timer").textContent =
    ex.timerMode === "stopwatch"
      ? fmtMMSS(ex.elapsedSec)
      : fmtMMSS(ex.remainingSec);
  document.getElementById("q-timer").textContent = fmtMMSS(
    ex.qSec[curQ.qNo] || 0,
  );
}

function renderExamQuestion() {
  const ex = appState.exam;
  const q = ex.questions[ex.idx];
  const sel = ex.answers[q.qNo] || null;
  document.getElementById("q-num-badge").textContent =
    `Q${q.qNo}/${ex.questions.length}`;
  document.getElementById("q-topic-badge").textContent = q.topic || "General";
  document.getElementById("q-text").textContent = q.question;

  const box = document.getElementById("options-box");
  box.innerHTML = "";
  ["A", "B", "C", "D"].forEach((k) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `option-btn ${sel === k ? "selected" : ""}`;
    btn.innerHTML = `<span class="opt-key">${k}</span><span>${q.options[k] || ""}</span>`;
    btn.addEventListener("click", () => {
      if (ex.paused) return;
      ex.answers[q.qNo] = k;
      renderExamQuestion();
      renderExamPalette();
    });
    box.appendChild(btn);
  });

  document.getElementById("prev-btn").disabled = ex.idx === 0;
  document.getElementById("next-btn").textContent =
    ex.idx === ex.questions.length - 1 ? "Submit" : "Next →";
}

function fillPaletteGrid(containerId, closeModalOnPick) {
  const ex = appState.exam;
  const grid = document.getElementById(containerId);
  grid.innerHTML = "";
  let ansCount = 0;
  ex.questions.forEach((q, i) => {
    const hasAns = !!ex.answers[q.qNo];
    if (hasAns) ansCount++;
    const btn = document.createElement("button");
    btn.type = "button";
    let cls = "pal-btn";
    if (ex.marked[q.qNo]) cls += " marked";
    else if (hasAns) cls += " answered";
    else if (ex.visited[q.qNo]) cls += " visited";
    if (i === ex.idx) cls += " current";
    btn.className = cls;
    btn.textContent = q.qNo;
    btn.addEventListener("click", () => {
      if (ex.paused) return;
      ex.idx = i;
      ex.visited[q.qNo] = true;
      renderExamQuestion();
      renderExamPalette();
      updateExamTimerUI();
      if (closeModalOnPick)
        document.getElementById("palette-modal").classList.add("hidden");
    });
    grid.appendChild(btn);
  });
  return ansCount;
}

function renderExamPalette() {
  const ex = appState.exam;
  const ansCount = fillPaletteGrid("palette-grid", false);
  fillPaletteGrid("palette-grid-mob", true);
  document.getElementById("pal-progress").textContent =
    `${ansCount}/${ex.questions.length}`;
  document.getElementById("pal-progress-mob").textContent =
    `${ansCount}/${ex.questions.length}`;
}

async function finalizeExam() {
  const ex = appState.exam;
  if (!ex) return;
  clearInterval(ex.interval);
  document.getElementById("submit-modal").classList.add("hidden");
  document.getElementById("palette-modal").classList.add("hidden");

  let correct = 0,
    wrong = 0,
    unattempted = 0;
  const responses = ex.questions.map((q) => {
    const ans = ex.answers[q.qNo] || "-";
    let status = "Unattempted";
    if (ans === "-") unattempted++;
    else if (ans === q.correct) {
      correct++;
      status = "Correct";
    } else {
      wrong++;
      status = "Wrong";
    }
    return {
      qNo: q.qNo,
      yourAnswer: ans,
      result: status,
      time: fmtMMSS(ex.qSec[q.qNo] || 0),
    };
  });

  const attempted = correct + wrong;
  const score = correct * 2 - wrong * 0.5;
  const maxMarks = ex.questions.length * 2;
  const accuracy =
    attempted > 0 ? ((correct / attempted) * 100).toFixed(1) + "%" : "0.0%";
  const totalTime = fmtMMSS(ex.elapsedSec);
  const summary = {
    timestamp: fmtTimestamp(new Date()),
    score,
    maxMarks,
    accuracy,
    attempted,
    correct,
    wrong,
    unattempted,
    totalTime,
  };

  const attemptObj = { responses, summary, syncNote: "Syncing..." };
  appState.attempts[attemptKey(ex.subjectKey, ex.tabName)] = attemptObj;
  saveJSON(LS_ATTEMPTS, appState.attempts);

  const payload = {
    subject: ex.subjectKey,
    tab: ex.tabName,
    responses,
    summary,
  };
  const sKey = ex.subjectKey;
  const tName = ex.tabName;
  appState.exam = null;

  openReview(sKey, tName, attemptObj);

  const syncEl = document.getElementById("res-sync-status");
  if (navigator.onLine && appState.config.url) {
    try {
      await apiPost(payload);
      attemptObj.syncNote = "✓ Synced to Google Sheet";
      saveJSON(LS_ATTEMPTS, appState.attempts);
      syncEl.textContent = attemptObj.syncNote;
      toast("Synced!");
    } catch {
      appState.queue.push(payload);
      saveJSON(LS_QUEUE, appState.queue);
      updateNetworkUI();
      attemptObj.syncNote = "Queued for sync";
      saveJSON(LS_ATTEMPTS, appState.attempts);
      syncEl.textContent = attemptObj.syncNote;
    }
  } else {
    appState.queue.push(payload);
    saveJSON(LS_QUEUE, appState.queue);
    updateNetworkUI();
    attemptObj.syncNote = "Saved offline • Pending sync";
    saveJSON(LS_ATTEMPTS, appState.attempts);
    syncEl.textContent = attemptObj.syncNote;
  }
}

// ==================== REVIEW VIEW ====================
function openReview(subjectKey, tabName, attemptObj) {
  const qs = appState.cache[subjectKey]?.tests?.[tabName] || [];
  const subjName =
    SUBJECTS.find((s) => s.key === subjectKey)?.name || subjectKey;
  appState.activeReview = {
    subjectKey,
    tabName,
    questions: qs,
    attempt: attemptObj,
    filter: "all",
  };

  if (history.state?.view === "exam") {
    history.replaceState({ view: "review" }, "", "#review");
  } else if (history.state?.view !== "review") {
    history.pushState({ view: "review" }, "", "#review");
  }

  document.getElementById("home-view").classList.add("hidden");
  document.getElementById("exam-view").classList.add("hidden");
  document.getElementById("results-view").classList.remove("hidden");

  const s = attemptObj.summary;
  document.getElementById("res-title").textContent = `${subjName} • ${tabName}`;
  document.getElementById("res-sync-status").textContent =
    attemptObj.syncNote || "";
  document.getElementById("r-score").textContent = `${s.score}/${s.maxMarks}`;
  document.getElementById("r-acc").textContent = s.accuracy;
  document.getElementById("r-cor").textContent = s.correct;
  document.getElementById("r-wrg").textContent = s.wrong;
  document.getElementById("r-una").textContent = s.unattempted;
  document.getElementById("r-time").textContent = normalizeTimeStr(s.totalTime);

  renderReviewItems("all");
  window.scrollTo({ top: 0 });
}

function renderReviewItems(filter) {
  const rev = appState.activeReview;
  if (!rev) return;
  rev.filter = filter;

  document.querySelectorAll(".filter-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-filter") === filter);
  });

  const respMap = {};
  (rev.attempt.responses || []).forEach((r) => {
    respMap[r.qNo] = r;
  });

  const list = document.getElementById("review-list");
  list.innerHTML = "";
  let count = 0;

  rev.questions.forEach((q) => {
    const r = respMap[q.qNo] || {
      yourAnswer: "-",
      result: "Unattempted",
      time: "00:00",
    };
    if (filter !== "all" && r.result !== filter) return;
    count++;

    const qTime = normalizeTimeStr(r.time);
    const badgeCls =
      r.result === "Correct"
        ? "badge-green"
        : r.result === "Wrong"
          ? "badge-red"
          : "badge-amber";
    const optsHTML = ["A", "B", "C", "D"]
      .map((k) => {
        let style =
          "border:1px solid var(--border); background:#f8fafc; color:#334155;";
        if (k === q.correct) {
          style =
            "border:1.5px solid var(--green); background:var(--green-soft); color:#065f46; font-weight:700;";
        } else if (k === r.yourAnswer && r.yourAnswer !== q.correct) {
          style =
            "border:1.5px solid var(--red); background:var(--red-soft); color:#9f1239; font-weight:700;";
        }
        return `<div style="padding:0.45rem 0.65rem; border-radius:8px; font-size:0.82rem; ${style}"><strong>${k}.</strong> ${q.options[k] || ""}</div>`;
      })
      .join("");

    const item = document.createElement("div");
    item.style.cssText =
      "border:1px solid var(--border); border-radius:12px; padding:0.85rem;";
    item.innerHTML = `
      <div class="flex-between">
        <strong style="font-size:0.84rem;">Q${q.qNo} • ${q.topic}</strong>
        <div class="flex-gap">
          <span class="mono" style="font-size:0.74rem; color:var(--muted);">⏱ ${qTime}</span>
          <span class="badge ${badgeCls}">${r.result}</span>
        </div>
      </div>
      <p style="margin:0.45rem 0; font-size:0.9rem; font-weight:600;">${q.question}</p>
      <div style="display:flex; flex-direction:column; gap:0.4rem; margin:0.5rem 0;">${optsHTML}</div>
      <div style="margin-top:0.45rem; font-size:0.8rem; color:#334155; background:#f8fafc; padding:0.55rem 0.65rem; border-radius:8px;">
        ${q.explanation}
      </div>
    `;
    list.appendChild(item);
  });

  if (count === 0) {
    list.innerHTML = `<div style="text-align:center; padding:1rem; font-size:0.84rem; color:var(--muted);">No questions in this filter.</div>`;
  }
}

// ==================== NAVIGATION & BACK BUTTON ====================
function goHome() {
  if (appState.exam) {
    clearInterval(appState.exam.interval);
    appState.exam = null;
  }
  document.getElementById("palette-modal").classList.add("hidden");
  document.getElementById("submit-modal").classList.add("hidden");
  document.getElementById("settings-modal").classList.add("hidden");
  document.getElementById("results-view").classList.add("hidden");
  document.getElementById("exam-view").classList.add("hidden");
  document.getElementById("home-view").classList.remove("hidden");
  renderSubjects();
  renderTestList();
}

window.addEventListener("popstate", () => {
  const onResults = !document
    .getElementById("results-view")
    .classList.contains("hidden");
  const onExam = !document
    .getElementById("exam-view")
    .classList.contains("hidden");
  if (onResults || onExam) {
    goHome();
  }
});

// ==================== WIRE EVENTS ====================
document.getElementById("timer-mode-select").addEventListener("change", (e) => {
  document
    .getElementById("custom-mins")
    .classList.toggle("hidden", e.target.value !== "custom");
});
document
  .getElementById("refresh-tests-btn")
  .addEventListener("click", refreshSubjectTabs);
document
  .getElementById("sync-queue-btn")
  .addEventListener("click", flushSyncQueue);

document.getElementById("settings-btn").addEventListener("click", () => {
  document.getElementById("cfg-url").value = appState.config.url || "";
  document.getElementById("cfg-token").value =
    appState.config.token || "SECRET_TOKEN";
  document.getElementById("settings-modal").classList.remove("hidden");
});
document.getElementById("close-settings-btn").addEventListener("click", () => {
  document.getElementById("settings-modal").classList.add("hidden");
});
document.getElementById("save-settings-btn").addEventListener("click", () => {
  appState.config.url = document.getElementById("cfg-url").value.trim();
  appState.config.token = document.getElementById("cfg-token").value.trim();
  saveJSON(LS_CFG, appState.config);
  document.getElementById("settings-modal").classList.add("hidden");
  toast("Saved");
  refreshSubjectTabs();
});
document.getElementById("test-conn-btn").addEventListener("click", async () => {
  appState.config.url = document.getElementById("cfg-url").value.trim();
  appState.config.token = document.getElementById("cfg-token").value.trim();
  try {
    await apiGet({ action: "ping" });
    toast("✓ Connected");
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("pause-btn").addEventListener("click", () => {
  if (!appState.exam) return;
  appState.exam.paused = !appState.exam.paused;
  document.getElementById("pause-btn").textContent = appState.exam.paused
    ? "Resume"
    : "Pause";
});
document.getElementById("clear-btn").addEventListener("click", () => {
  const ex = appState.exam;
  if (!ex || ex.paused) return;
  delete ex.answers[ex.questions[ex.idx].qNo];
  renderExamQuestion();
  renderExamPalette();
});
document.getElementById("mark-btn").addEventListener("click", () => {
  const ex = appState.exam;
  if (!ex || ex.paused) return;
  const qNo = ex.questions[ex.idx].qNo;
  ex.marked[qNo] = !ex.marked[qNo];
  if (ex.idx < ex.questions.length - 1) {
    ex.idx++;
    ex.visited[ex.questions[ex.idx].qNo] = true;
  }
  renderExamQuestion();
  renderExamPalette();
  updateExamTimerUI();
});
document.getElementById("prev-btn").addEventListener("click", () => {
  const ex = appState.exam;
  if (!ex || ex.paused || ex.idx === 0) return;
  ex.idx--;
  ex.visited[ex.questions[ex.idx].qNo] = true;
  renderExamQuestion();
  renderExamPalette();
  updateExamTimerUI();
});
document.getElementById("next-btn").addEventListener("click", () => {
  const ex = appState.exam;
  if (!ex || ex.paused) return;
  if (ex.idx < ex.questions.length - 1) {
    ex.idx++;
    ex.visited[ex.questions[ex.idx].qNo] = true;
    renderExamQuestion();
    renderExamPalette();
    updateExamTimerUI();
  } else {
    document.getElementById("submit-open-btn").click();
  }
});

document.getElementById("mobile-palette-btn").addEventListener("click", () => {
  document.getElementById("palette-modal").classList.remove("hidden");
});
document.getElementById("close-palette-btn").addEventListener("click", () => {
  document.getElementById("palette-modal").classList.add("hidden");
});

document.getElementById("submit-open-btn").addEventListener("click", () => {
  const ex = appState.exam;
  if (!ex) return;
  const ans = Object.keys(ex.answers).length;
  document.getElementById("submit-summary-text").textContent =
    `Answered ${ans}/${ex.questions.length} • Time ${fmtMMSS(ex.elapsedSec)}`;
  document.getElementById("submit-modal").classList.remove("hidden");
});
document.getElementById("cancel-submit-btn").addEventListener("click", () => {
  document.getElementById("submit-modal").classList.add("hidden");
});
document
  .getElementById("confirm-submit-btn")
  .addEventListener("click", finalizeExam);

document.getElementById("back-home-btn").addEventListener("click", () => {
  if (history.state?.view === "review") history.back();
  else goHome();
});
document.getElementById("res-retake-btn").addEventListener("click", () => {
  if (!appState.activeReview) return;
  startExam(appState.activeReview.subjectKey, appState.activeReview.tabName);
});

document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", () =>
    renderReviewItems(btn.getAttribute("data-filter")),
  );
});

// Init
renderSubjects();
renderTestList();
updateNetworkUI();

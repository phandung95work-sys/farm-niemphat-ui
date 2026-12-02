(() => {
  "use strict";

  const STORAGE_KEY = "farm_np_config_v1";
  const DEFAULT_CONFIG = {
    token: "",
    owner: "phandung95work-sys",
    repo: "farm-niemphat",
    workflowPath: ".github/workflows/daily-bach-diep.yml",
  };

  const DAY_LABELS = [
    { d: 1, short: "T2", full: "Thứ 2" },
    { d: 2, short: "T3", full: "Thứ 3" },
    { d: 3, short: "T4", full: "Thứ 4" },
    { d: 4, short: "T5", full: "Thứ 5" },
    { d: 5, short: "T6", full: "Thứ 6" },
    { d: 6, short: "T7", full: "Thứ 7" },
    { d: 0, short: "CN", full: "Chủ nhật" },
  ];

  const QUE_WORKFLOW_FILE = "rut-que-3tk.yml";
  const QUE_ACCOUNTS = [
    { key: "bd", defaultName: "Bạch Diệp", short: "BD", secret: "TOKEN_BD", icon: "🪷" },
    { key: "bly", defaultName: "Bình Lương Yên", short: "BLY", secret: "TOKEN_BLY", icon: "🌿" },
    { key: "td", defaultName: "Thùy Dung", short: "TD", secret: "TOKEN_TD", icon: "🌸" },
  ];

  const state = {
    config: loadConfig(),
    user: null,
    workflow: null,
    workflowYaml: "",
    workflowSha: "",
    scheduleSlots: [],
    scheduleDirty: false,
    runs: [],
    savedRunsMap: new Map(),
    latestSummary: null,
    selectedRunId: null,
    selectedRunLog: "",
    selectedRunJobs: [],
    runFilter: "all",
    logMode: "all",
    logQuery: "",
    queWorkflow: null,
    queRuns: [],
    queData: null,
    queAccountFilter: "all",
    queSearchQuery: "",
    queJustDispatchedAt: 0,
    wasQueRunning: false,
    pollTimer: null,
    countdownTimer: null,
  };

  // ==================== DOM HELPERS ====================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(msg, type = "info", duration = 4200) {
    const stack = $("toastStack");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(8px)";
      el.style.transition = "all 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  function formatNumber(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "--";
    return Number(n).toLocaleString("vi-VN");
  }

  function formatVNDateTime(iso) {
    if (!iso) return "--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--";
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(d);
  }

  function formatDuration(sec) {
    if (sec === null || sec === undefined || sec < 0) return "--";
    const s = Math.round(sec);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m}p ${rem}s` : `${m}p`;
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(b64) {
    const clean = String(b64 || "").replace(/\s/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  }

  // ==================== STORAGE ====================
  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_CONFIG, ...parsed };
      }
    } catch {}
    return { ...DEFAULT_CONFIG };
  }

  function saveConfig(cfg) {
    state.config = { ...DEFAULT_CONFIG, ...cfg };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.config));
    $("repoLabel").textContent = `${state.config.owner}/${state.config.repo}`;
    $("workflowFileTag").textContent = state.config.workflowPath;
    $("linkActionsRepo").href = `https://github.com/${state.config.owner}/${state.config.repo}/actions`;
  }

  function clearConfig() {
    localStorage.removeItem(STORAGE_KEY);
    state.config = { ...DEFAULT_CONFIG };
    state.user = null;
    stopPolling();
  }

  // ==================== GITHUB API ====================
  async function ghFetch(endpoint, options = {}) {
    const token = state.config.token;
    if (!token) throw new Error("Chưa cấu hình GitHub Token.");

    const url = endpoint.startsWith("http")
      ? endpoint
      : `https://api.github.com${endpoint}`;

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: options.raw
        ? "application/vnd.github.raw+json"
        : "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };

    const res = await fetch(url, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });

    if (res.status === 204) return null;

    if (!res.ok) {
      let detail = "";
      try {
        const errJson = await res.json();
        detail = errJson.message || "";
      } catch {}
      if (res.status === 401) {
        throw new Error("Token GitHub không hợp lệ hoặc đã hết hạn (401).");
      }
      if (res.status === 403) {
        throw new Error(
          `Không đủ quyền hoặc vượt giới hạn API (403)${detail ? ": " + detail : ""}`
        );
      }
      if (res.status === 404) {
        const err = new Error(`Không tìm thấy tài nguyên (404)${detail ? ": " + detail : ""}`);
        err.status = 404;
        throw err;
      }
      throw new Error(`Lỗi GitHub API (${res.status})${detail ? ": " + detail : ""}`);
    }

    if (options.raw) return res.text();
    return res.json();
  }

  function workflowFileName() {
    const parts = state.config.workflowPath.split("/");
    return parts[parts.length - 1];
  }

  // ==================== CRON <-> VN TIME (UTC+7) ====================
  function parseDowField(dowStr) {
    const clean = String(dowStr || "*").trim();
    if (clean === "*" || clean === "?") return null; // Hằng ngày
    const set = new Set();
    for (const part of clean.split(",")) {
      if (part.includes("-")) {
        const [a, b] = part.split("-").map((x) => Number.parseInt(x, 10));
        if (!Number.isNaN(a) && !Number.isNaN(b)) {
          for (let i = a; i <= b; i++) set.add(i % 7);
        }
      } else {
        const n = Number.parseInt(part, 10);
        if (!Number.isNaN(n)) set.add(n % 7);
      }
    }
    if (set.size === 0 || set.size === 7) return null;
    return Array.from(set).sort((a, b) => a - b);
  }

  function utcCronToVnSlot(cronExpr, note = "") {
    const parts = String(cronExpr || "").trim().split(/\s+/);
    if (parts.length !== 5) return null;
    const min = Number.parseInt(parts[0], 10);
    const utcHour = Number.parseInt(parts[1], 10);
    if (Number.isNaN(min) || Number.isNaN(utcHour)) return null;

    let vnHour = utcHour + 7;
    let dayShift = 0;
    if (vnHour >= 24) {
      vnHour -= 24;
      dayShift = 1;
    }

    const utcDays = parseDowField(parts[4]);
    let vnDays = null;
    if (utcDays) {
      vnDays = utcDays.map((d) => (d + dayShift + 7) % 7).sort((a, b) => a - b);
    }

    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      vnTime: `${String(vnHour).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
      days: vnDays, // null = hằng ngày
      note,
    };
  }

  function vnSlotToUtcCron(slot) {
    const [hStr, mStr] = String(slot.vnTime || "07:27").split(":");
    const vnHour = Number.parseInt(hStr, 10);
    const min = Number.parseInt(mStr, 10);
    let utcHour = vnHour - 7;
    let dayShift = 0;
    if (utcHour < 0) {
      utcHour += 24;
      dayShift = -1;
    }

    let dow = "*";
    if (Array.isArray(slot.days) && slot.days.length > 0 && slot.days.length < 7) {
      const utcDays = slot.days
        .map((d) => (d + dayShift + 7) % 7)
        .sort((a, b) => a - b);
      dow = utcDays.join(",");
    }
    return `${min} ${utcHour} * * ${dow}`;
  }

  function formatDaysVietnamese(days) {
    if (!days || days.length === 0 || days.length === 7) return "Hằng ngày";
    const order = [1, 2, 3, 4, 5, 6, 0];
    const map = Object.fromEntries(DAY_LABELS.map((x) => [x.d, x.short]));
    return order.filter((d) => days.includes(d)).map((d) => map[d]).join(", ");
  }

  function parseSchedulesFromYaml(yaml) {
    const slots = [];
    const lines = yaml.split(/\r?\n/);

    // Tìm vùng giữa # SCHEDULE_START và # SCHEDULE_END trước
    let startIdx = lines.findIndex((l) => l.includes("# SCHEDULE_START"));
    let endIdx = lines.findIndex((l) => l.includes("# SCHEDULE_END"));

    let targetLines = lines;
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      targetLines = lines.slice(startIdx + 1, endIdx);
    }

    let pendingNote = "";
    for (const line of targetLines) {
      const commentMatch = line.match(/^\s*#\s*(.+)$/);
      if (commentMatch) {
        const rawComment = commentMatch[1].trim();
        const pipeParts = rawComment.split("|");
        pendingNote = pipeParts.length > 1 ? pipeParts.slice(1).join("|").trim() : rawComment;
        continue;
      }
      const cronMatch = line.match(/^\s*-\s*cron:\s*["']([^"']+)["']/);
      if (cronMatch) {
        const slot = utcCronToVnSlot(cronMatch[1], pendingNote);
        if (slot) slots.push(slot);
        pendingNote = "";
      }
    }
    return slots;
  }

  function buildUpdatedWorkflowYaml(originalYaml, slots) {
    const blockLines = [];
    for (const slot of slots) {
      const cron = vnSlotToUtcCron(slot);
      const daysLabel = formatDaysVietnamese(slot.days);
      const cleanNote = (slot.note || "").replace(/[\r\n]+/g, " ").trim();
      const comment = cleanNote
        ? `    # ${slot.vnTime} giờ VN (${daysLabel}) | ${cleanNote}`
        : `    # ${slot.vnTime} giờ VN (${daysLabel})`;
      blockLines.push(comment);
      blockLines.push(`    - cron: "${cron}"`);
    }

    const markerRegex = /([ \t]*# SCHEDULE_START\r?\n)[\s\S]*?([ \t]*# SCHEDULE_END)/;
    if (markerRegex.test(originalYaml)) {
      return originalYaml.replace(markerRegex, `$1${blockLines.join("\n")}\n$2`);
    }

    // Fallback nếu file chưa có marker: thay thế vùng schedule:
    const scheduleRegex = /(schedule:\r?\n)((?:[ \t]+(?:#.*|-\s*cron:.*)\r?\n?)+)/;
    if (scheduleRegex.test(originalYaml)) {
      return originalYaml.replace(
        scheduleRegex,
        `$1    # SCHEDULE_START\n${blockLines.join("\n")}\n    # SCHEDULE_END\n`
      );
    }

    throw new Error("Không tìm thấy mục 'schedule:' trong file workflow YAML.");
  }

  function computeNextRunVn() {
    if (!state.workflow || state.workflow.state !== "active") return null;
    if (!state.scheduleSlots.length) return null;

    // Tính giờ hiện tại theo Asia/Ho_Chi_Minh (UTC+7 cố định, không DST)
    const nowUtcMs = Date.now();
    const vnOffsetMs = 7 * 60 * 60 * 1000;
    const nowVn = new Date(nowUtcMs + vnOffsetMs);

    let bestDiffMs = Infinity;
    let bestTargetVn = null;

    // Duyệt 8 ngày tới để tìm mốc chạy sớm nhất
    for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
      const candidateBase = new Date(
        Date.UTC(
          nowVn.getUTCFullYear(),
          nowVn.getUTCMonth(),
          nowVn.getUTCDate() + dayOffset
        )
      );
      const dow = candidateBase.getUTCDay(); // 0=CN..6=T7 theo lịch VN

      for (const slot of state.scheduleSlots) {
        if (slot.days && !slot.days.includes(dow)) continue;
        const [hh, mm] = slot.vnTime.split(":").map(Number);
        const targetVnMs =
          Date.UTC(
            candidateBase.getUTCFullYear(),
            candidateBase.getUTCMonth(),
            candidateBase.getUTCDate(),
            hh,
            mm,
            0
          );
        const targetUtcMs = targetVnMs - vnOffsetMs;
        const diff = targetUtcMs - nowUtcMs;
        if (diff > 5000 && diff < bestDiffMs) {
          bestDiffMs = diff;
          bestTargetVn = {
            dayOffset,
            vnTime: slot.vnTime,
            dow,
            diffMs: diff,
          };
        }
      }
    }
    return bestTargetVn;
  }

  function renderCountdown() {
    const el = $("nextRunCountdown");
    if (!state.workflow) {
      el.textContent = "⏰ Lịch kế tiếp: --";
      return;
    }
    if (state.workflow.state !== "active") {
      el.textContent = "⏸ Lịch tự động đang tạm dừng";
      return;
    }
    const next = computeNextRunVn();
    if (!next) {
      el.textContent = "⏰ Chưa có lịch chạy tự động";
      return;
    }
    const totalMin = Math.ceil(next.diffMs / 60000);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    const rel = hrs > 0 ? `còn ${hrs}g ${mins}p` : `còn ${mins}p`;
    const dayText =
      next.dayOffset === 0
        ? "Hôm nay"
        : next.dayOffset === 1
        ? "Ngày mai"
        : DAY_LABELS.find((x) => x.d === next.dow)?.full || "";
    el.textContent = `⏰ Lịch kế tiếp: ${dayText} ${next.vnTime} (${rel})`;
  }

  // ==================== DATA LOADING ====================
  async function loadAllData({ silent = false } = {}) {
    const { owner, repo, workflowPath } = state.config;
    const wfName = workflowFileName();

    try {
      const [wfData, runsData, yamlFile, savedIndex, queWfData, queRunsData, queJson] = await Promise.all([
        ghFetch(`/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(wfName)}`),
        ghFetch(`/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(wfName)}/runs?per_page=30`),
        ghFetch(`/repos/${owner}/${repo}/contents/${workflowPath}`),
        ghFetch(`/repos/${owner}/${repo}/contents/runs.json?ref=logs-data`, { raw: true })
          .then((txt) => JSON.parse(txt))
          .catch(() => null),
        ghFetch(`/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(QUE_WORKFLOW_FILE)}`).catch(
          () => null
        ),
        ghFetch(`/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(QUE_WORKFLOW_FILE)}/runs?per_page=10`).catch(
          () => null
        ),
        ghFetch(`/repos/${owner}/${repo}/contents/que.json?ref=logs-data`, { raw: true })
          .then((txt) => JSON.parse(txt))
          .catch(() => null),
      ]);

      state.workflow = wfData;
      state.workflowSha = yamlFile.sha;
      state.workflowYaml = decodeBase64Utf8(yamlFile.content);
      state.queWorkflow = queWfData;
      state.queRuns = queRunsData?.workflow_runs || [];
      state.queData = queJson;

      if (!state.scheduleDirty) {
        state.scheduleSlots = parseSchedulesFromYaml(state.workflowYaml);
        renderScheduleSlots();
      }

      // Lập map dữ liệu đã lưu trên logs-data
      state.savedRunsMap = new Map();
      if (savedIndex && Array.isArray(savedIndex.runs)) {
        for (const r of savedIndex.runs) {
          state.savedRunsMap.set(String(r.id), r);
        }
        state.latestSummary = savedIndex.latestSummary || savedIndex.runs[0]?.summary || null;
      }

      // Hợp nhất danh sách runs từ GitHub Actions API
      state.runs = (runsData?.workflow_runs || []).map((run) => {
        const saved = state.savedRunsMap.get(String(run.id)) || null;
        return {
          ...run,
          saved,
        };
      });

      renderHero();
      renderQueSection();
      renderRunsList();
      renderCountdown();
      updateLivePolling();

      // Tự động chọn lần chạy mới nhất nếu chưa chọn
      if (!state.selectedRunId && state.runs.length > 0) {
        selectRun(state.runs[0].id);
      } else if (state.selectedRunId) {
        // Nếu run đang xem đang chạy hoặc vừa hoàn tất -> cập nhật chi tiết
        const current = state.runs.find((r) => String(r.id) === String(state.selectedRunId));
        if (current) {
          await loadRunDetail(current, { preserveScroll: true });
        }
      }
    } catch (err) {
      if (!silent) showToast(err.message, "error");
      throw err;
    }
  }

  function isQueRunActive() {
    const activeRun = state.queRuns.some(
      (r) => r.status === "queued" || r.status === "in_progress" || r.status === "waiting"
    );
    const recentlyDispatched = Date.now() - state.queJustDispatchedAt < 14000;
    return activeRun || recentlyDispatched;
  }

  function updateLivePolling() {
    const hasFarmRunning = state.runs.some(
      (r) => r.status === "queued" || r.status === "in_progress" || r.status === "waiting"
    );
    const hasQueRunning = isQueRunActive();
    const hasRunning = hasFarmRunning || hasQueRunning;

    if (state.wasQueRunning && !hasQueRunning) {
      showToast("🎋 Đã hoàn tất rút quẻ cho 3 tài khoản!", "success");
    }
    state.wasQueRunning = hasQueRunning;

    $("liveIndicator").classList.toggle("hidden", !hasRunning);

    if (hasRunning && !state.pollTimer) {
      state.pollTimer = setInterval(() => {
        loadAllData({ silent: true }).catch(() => {});
      }, 5000);
    } else if (!hasRunning && state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
  }

  // ==================== RENDERING: HERO ====================
  function renderHero() {
    const s = state.latestSummary;
    if (s) {
      $("statAccount").textContent = s.account || "Bạch Diệp";
      $("statLevel").textContent = s.level != null ? `Cấp ${s.level}` : "Cấp --";
      $("statTitle").textContent = s.title ? `★ ${s.title} ★` : "★ --";

      const pct = s.expPercent != null ? s.expPercent : 0;
      $("statExpPercent").textContent = s.expPercent != null ? `${s.expPercent.toFixed(1)}%` : "--%";
      $("statExpFraction").textContent =
        s.expCurrent != null && s.expMax != null
          ? `(${formatNumber(s.expCurrent)} / ${formatNumber(s.expMax)})`
          : "";
      $("statExpBar").style.width = `${Math.min(100, Math.max(0, pct))}%`;

      if (s.expGain && s.expGain !== "+0 EXP") {
        $("statExpGain").textContent = s.expGain;
        $("statExpGain").classList.remove("hidden");
      } else {
        $("statExpGain").classList.add("hidden");
      }

      $("statSen").textContent = formatNumber(s.sen);
      if (s.senGain && s.senGain !== "+0") {
        $("statSenGain").textContent = s.senGain;
        $("statSenGain").classList.remove("hidden");
      } else {
        $("statSenGain").classList.add("hidden");
      }

      $("statNgoc").textContent = formatNumber(s.ngoc);
      $("statIncense").textContent = s.incense || "--";
      $("statTangBao").textContent = `Tăng bào: ${s.tangBao || "--"}`;
      $("statTangBao").className = s.tangBao === "ĐÃ CÓ" ? "text-green" : "";
      $("statBiKiep").textContent = `Bí kiếp: ${s.biKiep || "--"}`;
    }

    // Trạng thái workflow
    const isActive = state.workflow?.state === "active";
    const pill = $("workflowStatusPill");
    pill.className = `workflow-status-pill ${isActive ? "active" : "disabled"}`;
    $("workflowStatusText").textContent = isActive ? "Lịch tự động: ĐANG BẬT" : "Lịch tự động: TẠM DỪNG";
    $("toggleWorkflow").checked = isActive;

    const latestRun = state.runs[0];
    $("lastSyncTime").textContent = latestRun
      ? `Lần chạy gần nhất: #${latestRun.run_number} lúc ${formatVNDateTime(latestRun.created_at)}`
      : "Chưa có lịch sử chạy";

    $("runsCountBadge").textContent = String(state.runs.length);
    $("scheduleCountBadge").textContent = String(state.scheduleSlots.length);
  }

  // ==================== RENDERING: RUNS LIST ====================
  function getStatusMeta(run) {
    if (run.status === "queued" || run.status === "waiting") {
      return { text: "Đang chờ", cls: "status-running", icon: "⏳" };
    }
    if (run.status === "in_progress") {
      return { text: "Đang chạy", cls: "status-running", icon: "🔄" };
    }
    if (run.conclusion === "success") {
      return { text: "Thành công", cls: "status-success", icon: "✓" };
    }
    if (run.conclusion === "cancelled") {
      return { text: "Đã hủy", cls: "status-cancelled", icon: "⏹" };
    }
    return { text: "Thất bại", cls: "status-failure", icon: "✖" };
  }

  function renderRunsList() {
    const container = $("runsList");
    const filtered = state.runs.filter((run) => {
      if (state.runFilter === "success") return run.conclusion === "success";
      if (state.runFilter === "failure") return run.conclusion === "failure";
      if (state.runFilter === "schedule") return run.event === "schedule";
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">Không có lần chạy nào phù hợp bộ lọc.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((run) => {
        const st = getStatusMeta(run);
        const isSelected = String(run.id) === String(state.selectedRunId);
        const triggerText = run.event === "schedule" ? "⏰ Tự động" : "🖱 Thủ công";
        const durSec =
          run.saved?.durationSec ??
          (run.updated_at && run.run_started_at
            ? (new Date(run.updated_at) - new Date(run.run_started_at)) / 1000
            : null);

        const s = run.saved?.summary;
        const chips = [];
        chips.push(`<span class="mini-chip">${triggerText}</span>`);
        if (durSec != null && run.status === "completed") {
          chips.push(`<span class="mini-chip">⏱ ${formatDuration(durSec)}</span>`);
        }
        if (s?.sen != null) {
          chips.push(`<span class="mini-chip gold">🪷 ${formatNumber(s.sen)}</span>`);
        }
        if (s?.expGain && s.expGain !== "+0 EXP") {
          chips.push(`<span class="mini-chip green">${escapeHtml(s.expGain)}</span>`);
        }

        return `
          <button class="run-item ${isSelected ? "selected" : ""}" data-run-id="${run.id}">
            <div class="run-item-top">
              <span class="run-num">#${run.run_number}</span>
              <span class="status-badge ${st.cls}">${st.icon} ${st.text}</span>
            </div>
            <div class="run-time">${formatVNDateTime(run.created_at)}</div>
            <div class="run-chips">${chips.join("")}</div>
          </button>
        `;
      })
      .join("");

    container.querySelectorAll(".run-item").forEach((btn) => {
      btn.addEventListener("click", () => selectRun(btn.dataset.runId));
    });
  }

  // ==================== RUN DETAIL & LOG VIEWER ====================
  async function selectRun(runId) {
    state.selectedRunId = String(runId);
    renderRunsList();
    const run = state.runs.find((r) => String(r.id) === String(runId));
    if (!run) return;
    await loadRunDetail(run);
  }

  async function loadRunDetail(run, { preserveScroll = false } = {}) {
    $("runDetailEmpty").classList.add("hidden");
    $("runDetailContent").classList.remove("hidden");

    const st = getStatusMeta(run);
    const isRunning = run.status === "queued" || run.status === "in_progress" || run.status === "waiting";
    const durSec =
      run.saved?.durationSec ??
      (run.updated_at && run.run_started_at
        ? (new Date(run.updated_at) - new Date(run.run_started_at)) / 1000
        : null);

    $("detailTitle").textContent = `Lần chạy #${run.run_number}`;
    const stBadge = $("detailStatusBadge");
    stBadge.className = `status-badge ${st.cls}`;
    stBadge.textContent = `${st.icon} ${st.text}`;

    $("detailEventBadge").textContent = run.event === "schedule" ? "⏰ Chạy theo lịch" : "🖱 Chạy thủ công";
    $("detailMeta").textContent = `Bắt đầu: ${formatVNDateTime(run.created_at)} • Thời lượng: ${
      isRunning ? "đang chạy..." : formatDuration(durSec)
    } • ID: ${run.id}`;

    $("detailGithubLink").href = run.html_url;
    $("btnCancelRun").classList.toggle("hidden", !isRunning);
    $("btnRerun").classList.toggle("hidden", isRunning);

    // Highlights đã phân tích từ runs.json
    const highlights = run.saved?.summary?.highlights || [];
    if (highlights.length > 0) {
      $("detailHighlightsWrap").classList.remove("hidden");
      $("detailHighlights").innerHTML = highlights
        .map((line) => `<div class="highlight-line">${escapeHtml(line)}</div>`)
        .join("");
    } else {
      $("detailHighlightsWrap").classList.add("hidden");
    }

    const { owner, repo } = state.config;
    const viewer = $("consoleViewer");
    const prevScrollTop = viewer.scrollTop;

    if (!preserveScroll) {
      $("detailSteps").innerHTML = `<span class="tiny muted">Đang tải các bước...</span>`;
      viewer.innerHTML = `<div class="empty-state">Đang tải log chi tiết...</div>`;
    }

    // Tải song song Job Steps (live) và Log đã lưu trên logs-data
    const [jobsRes, logText] = await Promise.all([
      ghFetch(`/repos/${owner}/${repo}/actions/runs/${run.id}/jobs`).catch(() => null),
      ghFetch(`/repos/${owner}/${repo}/contents/logs/${run.id}.log?ref=logs-data`, { raw: true }).catch(
        () => null
      ),
    ]);

    // Render Job Steps
    const steps = jobsRes?.jobs?.[0]?.steps || [];
    state.selectedRunJobs = steps;
    if (steps.length > 0) {
      $("detailSteps").innerHTML = steps
        .filter((s) => !s.name.startsWith("Set up job") && !s.name.startsWith("Complete job") && !s.name.startsWith("Post "))
        .map((step) => {
          let cls = "";
          let ico = "○";
          if (step.status === "in_progress") {
            cls = "run";
            ico = "🔄";
          } else if (step.conclusion === "success") {
            cls = "ok";
            ico = "✓";
          } else if (step.conclusion === "failure") {
            cls = "fail";
            ico = "✖";
          } else if (step.conclusion === "skipped") {
            ico = "↷";
          }
          const sDur =
            step.started_at && step.completed_at
              ? ` (${formatDuration((new Date(step.completed_at) - new Date(step.started_at)) / 1000)})`
              : "";
          return `<span class="step-chip ${cls}">${ico} ${escapeHtml(step.name)}${sDur}</span>`;
        })
        .join("");
    } else {
      $("detailSteps").innerHTML = `<span class="tiny muted">Chưa có thông tin bước thực thi.</span>`;
    }

    // Render Console Log
    if (logText) {
      state.selectedRunLog = logText;
      renderConsoleLog();
      if (preserveScroll) viewer.scrollTop = prevScrollTop;
    } else if (isRunning) {
      state.selectedRunLog = "";
      viewer.innerHTML = `
        <div class="empty-state">
          <p>🔄 Lần chạy đang được thực thi trên GitHub Actions.</p>
          <p class="tiny muted">Log chi tiết sẽ tự động xuất hiện ngay tại đây sau khi hoàn tất (đang tự làm mới mỗi 6 giây).</p>
          <p class="mt-12"><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noopener noreferrer" class="link-gold">Xem log realtime trực tiếp trên GitHub ↗</a></p>
        </div>
      `;
    } else {
      state.selectedRunLog = "";
      viewer.innerHTML = `
        <div class="empty-state">
          <p>Chưa tìm thấy bản lưu log trong nhánh <code>logs-data</code> cho lần chạy này.</p>
          <p class="mt-12"><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noopener noreferrer" class="link-gold">Mở log gốc trên GitHub Actions ↗</a></p>
        </div>
      `;
    }
  }

  function classifyLogLine(line) {
    if (/^={5,}|HOÀN TẤT|TÓM TẮT KHO ĐỒ|HÀNH TRÌ HẰNG NGÀY|QUẢN LÝ VẬT PHẨM/.test(line)) {
      return "l-banner";
    }
    if (/::error::|❌|✖|✗|LỖI|Error:|ERR_|failed/i.test(line)) {
      return "l-err";
    }
    if (/⚠|Tạm dừng|tạm giữ|Chưa có|Thiếu/i.test(line)) {
      return "l-warn";
    }
    if (/✓|✔|ĐÃ CÓ|\[TK\s*\d+\]|Số dư sau rà soát/.test(line)) {
      return "l-ok";
    }
    if (/^\s*\[\d+\/\d+\]/.test(line)) {
      return "l-step";
    }
    return "";
  }

  function renderConsoleLog() {
    const viewer = $("consoleViewer");
    if (!state.selectedRunLog) return;

    const query = state.logQuery.trim().toLowerCase();
    const lines = state.selectedRunLog.split(/\r?\n/);
    const rendered = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const cls = classifyLogLine(line);

      if (state.logMode === "important") {
        if (!cls) continue;
      }
      if (query && !line.toLowerCase().includes(query)) continue;

      let htmlText = escapeHtml(line);
      if (query) {
        const escapedQ = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        htmlText = htmlText.replace(new RegExp(`(${escapedQ})`, "gi"), "<mark>$1</mark>");
      }

      rendered.push(
        `<div class="log-line ${cls}"><span class="log-ln">${i + 1}</span><span class="log-txt">${htmlText || " "}</span></div>`
      );
    }

    if (rendered.length === 0) {
      viewer.innerHTML = `<div class="empty-state">Không có dòng log nào khớp bộ lọc.</div>`;
    } else {
      viewer.innerHTML = rendered.join("");
    }
  }

  // ==================== SCHEDULE MANAGER ====================
  function markScheduleDirty(dirty = true) {
    state.scheduleDirty = dirty;
    $("scheduleDirtyBanner").classList.toggle("hidden", !dirty);
    $("btnSaveSchedule").disabled = !dirty || state.scheduleSlots.length === 0;
    $("scheduleCountBadge").textContent = String(state.scheduleSlots.length);
  }

  function renderScheduleSlots() {
    const container = $("scheduleSlots");
    if (state.scheduleSlots.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          Chưa có khung giờ nào. Bấm <strong>+ Thêm khung giờ</strong> ở góc trên để tạo lịch chạy tự động.
        </div>
      `;
      return;
    }

    container.innerHTML = state.scheduleSlots
      .map((slot, idx) => {
        const cron = vnSlotToUtcCron(slot);
        const [, mm] = slot.vnTime.split(":");
        const isPeakMinute = mm === "00";
        const isEveryDay = !slot.days || slot.days.length === 0 || slot.days.length === 7;

        const dayButtons = DAY_LABELS.map(({ d, short }) => {
          const active = !isEveryDay && slot.days.includes(d);
          return `<button type="button" class="day-pill ${active ? "active" : ""}" data-idx="${idx}" data-day="${d}">${short}</button>`;
        }).join("");

        return `
          <div class="slot-card" data-slot-idx="${idx}">
            <div class="slot-main">
              <div class="field">
                <label>Giờ chạy (VN UTC+7)</label>
                <input type="time" class="slot-time-input" data-idx="${idx}" value="${escapeHtml(slot.vnTime)}" required />
              </div>
              <div class="field">
                <label>Ghi chú khung giờ</label>
                <input type="text" class="slot-note-input" data-idx="${idx}" value="${escapeHtml(slot.note || "")}" placeholder="Ví dụ: Chạy chính sáng / Vét lộc tối" />
              </div>
              <button type="button" class="btn btn-danger btn-sm slot-remove-btn" data-idx="${idx}" title="Xóa khung giờ">
                🗑 Xóa
              </button>
            </div>

            <div>
              <div class="tiny muted mb-12" style="margin-bottom:6px">Ngày lặp lại:</div>
              <div class="slot-days">
                <button type="button" class="day-pill ${isEveryDay ? "active" : ""}" data-idx="${idx}" data-day="all">Hằng ngày</button>
                ${dayButtons}
              </div>
            </div>

            <div class="slot-footer">
              <span class="muted">Cron UTC tự động: <code>${escapeHtml(cron)}</code> (${escapeHtml(formatDaysVietnamese(slot.days))})</span>
              ${
                isPeakMinute
                  ? `<span class="peak-warn">⚠ Phút :00 dễ bị trễ trên GitHub Actions, nên đổi sang phút lẻ (vd :17, :27)</span>`
                  : `<span class="text-green">✓ Khung phút đẹp, ít nghẽn hàng đợi</span>`
              }
            </div>
          </div>
        `;
      })
      .join("");

    // Bind events
    container.querySelectorAll(".slot-time-input").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.idx);
        if (e.target.value) {
          state.scheduleSlots[idx].vnTime = e.target.value;
          markScheduleDirty(true);
          renderScheduleSlots();
          renderCountdown();
        }
      });
    });

    container.querySelectorAll(".slot-note-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = Number(e.target.dataset.idx);
        state.scheduleSlots[idx].note = e.target.value;
        markScheduleDirty(true);
      });
    });

    container.querySelectorAll(".slot-remove-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        if (state.scheduleSlots.length <= 1) {
          showToast("Cần giữ ít nhất 1 khung giờ. Nếu muốn tạm dừng, hãy tắt công tắc ở mục Điều Khiển Nhanh.", "info");
          return;
        }
        state.scheduleSlots.splice(idx, 1);
        markScheduleDirty(true);
        renderScheduleSlots();
        renderCountdown();
      });
    });

    container.querySelectorAll(".day-pill").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        const dayVal = e.currentTarget.dataset.day;
        const slot = state.scheduleSlots[idx];

        if (dayVal === "all") {
          slot.days = null;
        } else {
          const d = Number(dayVal);
          let list = Array.isArray(slot.days) ? [...slot.days] : [];
          if (list.includes(d)) {
            list = list.filter((x) => x !== d);
          } else {
            list.push(d);
          }
          slot.days = list.length === 0 || list.length === 7 ? null : list.sort((a, b) => a - b);
        }

        markScheduleDirty(true);
        renderScheduleSlots();
        renderCountdown();
      });
    });
  }

  async function saveScheduleToGithub() {
    if (state.scheduleSlots.length === 0) {
      showToast("Cần có ít nhất 1 khung giờ chạy.", "error");
      return;
    }

    const btn = $("btnSaveSchedule");
    btn.disabled = true;
    btn.textContent = "Đang lưu...";

    try {
      const { owner, repo, workflowPath } = state.config;
      // Lấy SHA mới nhất để tránh xung đột 409
      const latestFile = await ghFetch(`/repos/${owner}/${repo}/contents/${workflowPath}`);
      const latestYaml = decodeBase64Utf8(latestFile.content);
      const updatedYaml = buildUpdatedWorkflowYaml(latestYaml, state.scheduleSlots);

      const summaryStr = state.scheduleSlots
        .map((s) => `${s.vnTime} VN`)
        .join(", ");

      const res = await ghFetch(`/repos/${owner}/${repo}/contents/${workflowPath}`, {
        method: "PUT",
        body: {
          message: `Cập nhật lịch Auto Farm (${summaryStr})`,
          content: encodeBase64Utf8(updatedYaml),
          sha: latestFile.sha,
        },
      });

      state.workflowYaml = updatedYaml;
      state.workflowSha = res?.content?.sha || latestFile.sha;
      markScheduleDirty(false);
      renderCountdown();
      showToast(`Đã lưu lịch chạy mới lên GitHub (${summaryStr})!`, "success");
    } catch (err) {
      showToast(
        err.message.includes("403") || err.message.includes("404")
          ? `Không lưu được lịch: Token cần có quyền "workflow" (Classic) hoặc "Workflows: Read & Write". (${err.message})`
          : `Lưu lịch thất bại: ${err.message}`,
        "error",
        6500
      );
      btn.disabled = false;
    } finally {
      btn.textContent = "💾 Lưu lịch lên GitHub";
    }
  }

  // ==================== ACTIONS (RUN / TOGGLE / CANCEL / RERUN) ====================
  async function handleRunNow() {
    const btn = $("btnRunNow");
    btn.disabled = true;
    btn.textContent = "Đang gửi lệnh...";
    try {
      const { owner, repo } = state.config;
      const mode = $("dispatchMode").value;
      const fast = $("dispatchFast").checked;

      await ghFetch(
        `/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflowFileName())}/dispatches`,
        {
          method: "POST",
          body: {
            ref: "main",
            inputs: {
              fast: String(fast),
              mode,
            },
          },
        }
      );

      showToast("Đã kích hoạt chạy trên GitHub Actions! Đang đợi khởi động...", "success");
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 3000);
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 7000);
    } catch (err) {
      showToast(`Không thể kích hoạt chạy: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "▶ Chạy ngay trên GitHub";
    }
  }

  async function handleToggleWorkflow(enable) {
    const toggle = $("toggleWorkflow");
    toggle.disabled = true;
    try {
      const { owner, repo } = state.config;
      const action = enable ? "enable" : "disable";
      await ghFetch(
        `/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflowFileName())}/${action}`,
        { method: "PUT" }
      );
      showToast(
        enable ? "Đã BẬT lịch chạy tự động trên GitHub Actions!" : "Đã TẠM DỪNG lịch chạy tự động!",
        "success"
      );
      await loadAllData({ silent: true });
    } catch (err) {
      toggle.checked = !enable;
      showToast(`Không thể thay đổi trạng thái workflow: ${err.message}`, "error");
    } finally {
      toggle.disabled = false;
    }
  }

  async function handleCancelRun() {
    if (!state.selectedRunId) return;
    try {
      const { owner, repo } = state.config;
      await ghFetch(`/repos/${owner}/${repo}/actions/runs/${state.selectedRunId}/cancel`, {
        method: "POST",
      });
      showToast("Đã gửi yêu cầu hủy lần chạy.", "info");
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 2500);
    } catch (err) {
      showToast(`Không hủy được: ${err.message}`, "error");
    }
  }

  async function handleRerun() {
    if (!state.selectedRunId) return;
    try {
      const { owner, repo } = state.config;
      await ghFetch(`/repos/${owner}/${repo}/actions/runs/${state.selectedRunId}/rerun`, {
        method: "POST",
      });
      showToast("Đã gửi yêu cầu chạy lại trên GitHub Actions!", "success");
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 3000);
    } catch (err) {
      showToast(`Không thể chạy lại: ${err.message}`, "error");
    }
  }

  // ==================== RÚT QUẺ 3 TÀI KHOẢN ====================
  function getTodayVnDate() {
    const vn = new Date(Date.now() + 7 * 60 * 60 * 1000);
    return vn.toISOString().slice(0, 10);
  }

  function formatVnDateLabel(ymd) {
    if (!ymd) return "--";
    const parts = String(ymd).split("-").map(Number);
    if (parts.length !== 3) return ymd;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
    const weekdays = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
    const wd = weekdays[d.getUTCDay()] || "";
    const dd = String(parts[2]).padStart(2, "0");
    const mm = String(parts[1]).padStart(2, "0");
    return `${wd}, ${dd}/${mm}/${parts[0]}`;
  }

  function classifyQueRank(rankStr) {
    const s = String(rankStr || "").toLowerCase();
    if (
      s.includes("đại an") ||
      s.includes("đại cát") ||
      s.includes("thượng thượng") ||
      s.includes("thượng đại")
    ) {
      return "rank-top";
    }
    if (
      s.includes("thượng") ||
      s.includes("cát") ||
      s.includes("tốt") ||
      s.includes("an lành") ||
      s.includes("thuận") ||
      s.includes("tiểu cát")
    ) {
      return "rank-good";
    }
    if (
      s.includes("tĩnh tâm") ||
      s.includes("cẩn") ||
      s.includes("nhắc") ||
      s.includes("hạ") ||
      s.includes("hung")
    ) {
      return "rank-low";
    }
    return "rank-mid";
  }

  function renderQueRewardsHtml(reward) {
    if (!reward || typeof reward !== "object") return "";
    const chips = [];
    if (reward.sen) chips.push(`<span class="mini-chip gold">🪷 +${formatNumber(reward.sen)} Sen</span>`);
    if (reward.ngoc) chips.push(`<span class="mini-chip" style="color:var(--cyan);background:var(--cyan-soft)">💎 +${formatNumber(reward.ngoc)} Ngọc</span>`);
    if (reward.exp) chips.push(`<span class="mini-chip green">✨ +${formatNumber(reward.exp)} EXP</span>`);
    if (reward.items && typeof reward.items === "object") {
      for (const [k, v] of Object.entries(reward.items)) {
        chips.push(`<span class="mini-chip">🎁 +${escapeHtml(v)} ${escapeHtml(k)}</span>`);
      }
    }
    if (chips.length === 0) return "";
    return `<div class="que-rewards-row">${chips.join("")}</div>`;
  }

  function renderQueSection() {
    const todayVn = getTodayVnDate();
    const isRunning = isQueRunActive();
    const data = state.queData;
    const accountsMap = data?.accounts || {};
    const { owner, repo } = state.config;
    const secretsUrl = `https://github.com/${owner}/${repo}/settings/secrets/actions`;

    // Đếm số tài khoản đã có quẻ hôm nay
    let drawnTodayCount = 0;
    for (const meta of QUE_ACCOUNTS) {
      const acc = accountsMap[meta.key];
      if (acc && acc.vnDate === todayVn && acc.que) {
        drawnTodayCount++;
      }
    }

    $("queCountBadge").textContent = `${drawnTodayCount}/${QUE_ACCOUNTS.length}`;
    $("queRunningBanner").classList.toggle("hidden", !isRunning);

    const lastUpdatedStr = data?.updatedAt
      ? ` • Cập nhật: ${formatVNDateTime(data.updatedAt)}`
      : "";
    $("queSubtitle").innerHTML =
      `Hôm nay: <strong>${escapeHtml(formatVnDateLabel(todayVn))}</strong>${escapeHtml(lastUpdatedStr)} • Tự động rút quẻ 06:17 &amp; 12:17 giờ VN.`;

    // Trạng thái bật/tắt workflow rut-que-3tk.yml
    const queWfActive = state.queWorkflow?.state === "active";
    const toggleEl = $("toggleQueWorkflow");
    if (state.queWorkflow) {
      toggleEl.disabled = false;
      toggleEl.checked = queWfActive;
      $("queWorkflowStatusText").textContent = queWfActive ? "Tự động: BẬT" : "Tự động: TẮT";
    } else {
      toggleEl.disabled = true;
      toggleEl.checked = false;
      $("queWorkflowStatusText").textContent = "Chưa có workflow";
    }

    const drawAllBtn = $("btnQueDrawAll");
    const checkOnlyBtn = $("btnQueCheckOnly");
    drawAllBtn.disabled = isRunning || !state.queWorkflow;
    checkOnlyBtn.disabled = isRunning || !state.queWorkflow;
    drawAllBtn.textContent = isRunning ? "🎋 Đang rút quẻ..." : "🎋 Rút quẻ ngay (3 TK)";

    // Render 3 thẻ tài khoản
    const grid = $("queCardsGrid");
    grid.innerHTML = QUE_ACCOUNTS.map((meta) => {
      const acc = accountsMap[meta.key] || null;
      const displayName = acc?.name || meta.defaultName;
      const hasTodayQue = Boolean(acc && acc.vnDate === todayVn && acc.que);
      const hasStaleQue = Boolean(acc && acc.vnDate !== todayVn && acc.que);

      let badgeHtml = `<span class="status-badge status-cancelled">⏳ Chưa rút hôm nay</span>`;
      if (isRunning) {
        badgeHtml = `<span class="status-badge status-running">🎋 Đang rút...</span>`;
      } else if (hasTodayQue) {
        badgeHtml = `<span class="status-badge status-success">✓ Đã rút hôm nay</span>`;
      } else if (acc?.status === "missing_token") {
        badgeHtml = `<span class="status-badge status-running">🔑 Thiếu ${escapeHtml(meta.secret)}</span>`;
      } else if (acc?.status === "error" && acc?.vnDate === todayVn) {
        badgeHtml = `<span class="status-badge status-failure">✖ Lỗi kết nối</span>`;
      }

      const metaChips = [];
      if (acc?.level != null) metaChips.push(`<span class="mini-chip">Cấp ${acc.level}</span>`);
      if (acc?.sen != null) metaChips.push(`<span class="mini-chip gold">🪷 ${formatNumber(acc.sen)}</span>`);
      if (acc?.ngoc != null) metaChips.push(`<span class="mini-chip">💎 ${formatNumber(acc.ngoc)}</span>`);

      let bodyHtml = "";
      if (hasTodayQue) {
        const q = acc.que;
        const rankCls = classifyQueRank(q.rank);
        bodyHtml = `
          <div class="que-slip ${rankCls}">
            <div class="que-rank-row">
              <span class="que-rank-badge ${rankCls}">✦ ${escapeHtml(q.rank || "Quẻ hôm nay")}</span>
              <span class="tiny muted">${escapeHtml(formatVNDateTime(acc.drawnAt || acc.checkedAt))}</span>
            </div>
            <h4 class="que-slip-name">${escapeHtml(q.name || "Quẻ Quan Âm")}</h4>
            ${q.text ? `<p class="que-slip-text">${escapeHtml(q.text)}</p>` : ""}
            ${
              q.advice
                ? `<div class="que-slip-advice"><strong>💡 Lời nhắc hôm nay:</strong> ${escapeHtml(q.advice)}</div>`
                : ""
            }
            ${renderQueRewardsHtml(acc.reward)}
          </div>
        `;
      } else if (acc?.status === "missing_token") {
        bodyHtml = `
          <div class="que-empty-box warn">
            <div style="font-size:24px">🔑</div>
            <p><strong>Chưa cấu hình Secret <code>${escapeHtml(meta.secret)}</code></strong></p>
            <p class="tiny muted">Thêm token game của <strong>${escapeHtml(displayName)}</strong> vào GitHub Actions Secrets để tự động rút quẻ mỗi ngày.</p>
            <a href="${escapeHtml(secretsUrl)}" target="_blank" rel="noopener noreferrer" class="link-gold tiny">
              Mở GitHub Secrets để thêm ${escapeHtml(meta.secret)} ↗
            </a>
          </div>
        `;
      } else if (acc?.status === "error" && acc?.vnDate === todayVn) {
        bodyHtml = `
          <div class="que-empty-box err">
            <div style="font-size:24px">⚠️</div>
            <p><strong>Không rút được quẻ hôm nay</strong></p>
            <p class="tiny muted">${escapeHtml(acc.error || "Lỗi không xác định")}</p>
          </div>
        `;
      } else if (hasStaleQue) {
        const q = acc.que;
        const rankCls = classifyQueRank(q.rank);
        bodyHtml = `
          <div class="que-slip ${rankCls} is-stale">
            <div class="que-rank-row">
              <span class="que-rank-badge ${rankCls}">${escapeHtml(q.rank || "Quẻ trước đó")}</span>
              <span class="tiny muted">Ngày cũ: ${escapeHtml(acc.vnDate)}</span>
            </div>
            <h4 class="que-slip-name">${escapeHtml(q.name)}</h4>
            ${q.advice ? `<div class="que-slip-advice"><strong>Lời nhắc:</strong> ${escapeHtml(q.advice)}</div>` : ""}
            <p class="tiny muted" style="margin:2px 0 0">Hôm nay (${escapeHtml(todayVn)}) chưa rút quẻ mới — bấm <strong>Rút riêng</strong> hoặc <strong>Rút quẻ ngay (3 TK)</strong>.</p>
          </div>
        `;
      } else {
        bodyHtml = `
          <div class="que-empty-box">
            <div style="font-size:26px">🎋</div>
            <p><strong>Chưa có quẻ hôm nay</strong></p>
            <p class="tiny muted">Bấm <strong>Rút riêng</strong> hoặc <strong>Rút quẻ ngay (3 TK)</strong> để gieo quẻ cho ${escapeHtml(displayName)}.</p>
          </div>
        `;
      }

      return `
        <article class="card que-account-card ${isRunning ? "is-drawing" : ""}">
          <div class="que-acc-head">
            <div class="que-acc-ident">
              <div class="que-acc-avatar acc-${meta.key}">${meta.icon}</div>
              <div style="min-width:0">
                <h4 class="que-acc-name">${escapeHtml(displayName)}</h4>
                <div class="que-acc-meta">
                  ${metaChips.length ? metaChips.join("") : `<span class="tiny muted">${escapeHtml(meta.secret)}</span>`}
                </div>
              </div>
            </div>
            ${badgeHtml}
          </div>

          ${bodyHtml}

          <div class="que-acc-foot">
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-que-single"
              data-que-account="${meta.key}"
              ${isRunning || !state.queWorkflow ? "disabled" : ""}
            >
              🎋 Rút riêng ${escapeHtml(meta.short)}
            </button>
            ${
              hasTodayQue
                ? `<button type="button" class="btn btn-ghost btn-xs btn-que-copy" data-que-copy="${meta.key}">📋 Copy quẻ</button>`
                : `<span class="tiny muted">${escapeHtml(meta.secret)}</span>`
            }
          </div>
        </article>
      `;
    }).join("");

    // Bind button events inside cards
    grid.querySelectorAll(".btn-que-single").forEach((btn) => {
      btn.addEventListener("click", () => handleDispatchQue(btn.dataset.queAccount, false));
    });
    grid.querySelectorAll(".btn-que-copy").forEach((btn) => {
      btn.addEventListener("click", () => handleCopyQue(btn.dataset.queCopy));
    });

    renderQueHistory();
  }

  function renderQueHistory() {
    const container = $("queHistoryList");
    const history = Array.isArray(state.queData?.history) ? state.queData.history : [];
    const accFilter = state.queAccountFilter;
    const q = state.queSearchQuery.trim().toLowerCase();

    if (history.length === 0) {
      container.innerHTML = `<div class="empty-state">Chưa có lịch sử rút quẻ. Bấm <strong>🎋 Rút quẻ ngay (3 TK)</strong> để bắt đầu ghi nhận!</div>`;
      return;
    }

    const renderedDays = [];
    for (const day of history) {
      const items = [];
      for (const meta of QUE_ACCOUNTS) {
        if (accFilter !== "all" && accFilter !== meta.key) continue;
        const entry = day.accounts?.[meta.key];
        if (!entry || !entry.que) continue;

        const hay = `${entry.name || meta.defaultName} ${entry.que.rank || ""} ${entry.que.name || ""} ${entry.que.text || ""} ${entry.que.advice || ""}`.toLowerCase();
        if (q && !hay.includes(q)) continue;

        const rankCls = classifyQueRank(entry.que.rank);
        items.push(`
          <div class="que-hist-item">
            <div class="que-hist-top">
              <span class="que-hist-acc">${meta.icon} ${escapeHtml(entry.name || meta.defaultName)}</span>
              <span class="que-rank-badge ${rankCls}" style="font-size:10.5px;padding:1px 7px">${escapeHtml(entry.que.rank || "--")}</span>
            </div>
            <div class="que-hist-qname">${escapeHtml(entry.que.name || "--")}</div>
            ${entry.que.advice ? `<div class="que-hist-advice">${escapeHtml(entry.que.advice)}</div>` : ""}
            ${renderQueRewardsHtml(entry.reward)}
          </div>
        `);
      }

      if (items.length > 0) {
        renderedDays.push(`
          <div class="que-day-group">
            <div class="que-day-header">
              <span class="que-day-date">📅 ${escapeHtml(formatVnDateLabel(day.vnDate))}</span>
              <span class="tiny muted">${items.length} tài khoản</span>
            </div>
            <div class="que-day-items">${items.join("")}</div>
          </div>
        `);
      }
    }

    if (renderedDays.length === 0) {
      container.innerHTML = `<div class="empty-state">Không tìm thấy quẻ nào khớp bộ lọc.</div>`;
    } else {
      container.innerHTML = renderedDays.join("");
    }
  }

  async function handleDispatchQue(account = "all", checkOnly = false) {
    if (!state.queWorkflow) {
      showToast("Chưa tìm thấy workflow rut-que-3tk.yml trên GitHub. Hãy push code mới nhất lên repo.", "error");
      return;
    }

    const { owner, repo } = state.config;
    const labelMap = {
      all: "cả 3 tài khoản",
      bd: "Bạch Diệp",
      bly: "Bình Lương Yên",
      td: "Thùy Dung",
    };

    try {
      state.queJustDispatchedAt = Date.now();
      state.wasQueRunning = true;
      renderQueSection();

      await ghFetch(
        `/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(QUE_WORKFLOW_FILE)}/dispatches`,
        {
          method: "POST",
          body: {
            ref: "main",
            inputs: {
              account,
              check_only: String(Boolean(checkOnly)),
            },
          },
        }
      );

      showToast(
        checkOnly
          ? `🔍 Đang kiểm tra quẻ của ${labelMap[account] || account} trên GitHub Actions...`
          : `🎋 Đã gửi lệnh rút quẻ cho ${labelMap[account] || account}! Đợi ~15–20 giây để cập nhật...`,
        "success"
      );

      updateLivePolling();
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 4000);
      setTimeout(() => loadAllData({ silent: true }).catch(() => {}), 9000);
    } catch (err) {
      state.queJustDispatchedAt = 0;
      state.wasQueRunning = false;
      renderQueSection();
      showToast(`Không thể gửi lệnh rút quẻ: ${err.message}`, "error");
    }
  }

  async function handleToggleQueWorkflow(enable) {
    const toggle = $("toggleQueWorkflow");
    toggle.disabled = true;
    try {
      const { owner, repo } = state.config;
      const action = enable ? "enable" : "disable";
      await ghFetch(
        `/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(QUE_WORKFLOW_FILE)}/${action}`,
        { method: "PUT" }
      );
      showToast(
        enable ? "Đã BẬT lịch tự động rút quẻ hằng ngày cho 3 tài khoản!" : "Đã TẠM DỪNG lịch tự động rút quẻ 3 tài khoản!",
        "success"
      );
      await loadAllData({ silent: true });
    } catch (err) {
      toggle.checked = !enable;
      showToast(`Không thể bật/tắt lịch rút quẻ: ${err.message}`, "error");
    } finally {
      toggle.disabled = false;
    }
  }

  async function handleCopyQue(accKey) {
    const acc = state.queData?.accounts?.[accKey];
    if (!acc || !acc.que) return;
    const lines = [
      `🎋 Quẻ Quan Âm (${acc.vnDate}) — ${acc.name}`,
      `• Hạng: ${acc.que.rank}`,
      `• Tên quẻ: ${acc.que.name}`,
      acc.que.text ? `• Nội dung: ${acc.que.text}` : "",
      acc.que.advice ? `• Lời nhắc hôm nay: ${acc.que.advice}` : "",
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast(`Đã copy quẻ của ${acc.name} vào clipboard!`, "success", 2400);
    } catch {
      showToast("Không copy được tự động.", "error");
    }
  }

  // ==================== AUTH & INIT ====================
  async function connectAndBoot() {
    if (!state.config.token) {
      $("authGate").classList.remove("hidden");
      $("dashboardApp").classList.add("hidden");
      $("userBadge").textContent = "Kết nối";
      return;
    }

    try {
      const user = await ghFetch("/user");
      state.user = user;
      $("userBadge").textContent = user.login;
      $("repoLabel").textContent = `${state.config.owner}/${state.config.repo}`;
      $("workflowFileTag").textContent = state.config.workflowPath;
      $("linkActionsRepo").href = `https://github.com/${state.config.owner}/${state.config.repo}/actions`;

      $("authGate").classList.add("hidden");
      $("dashboardApp").classList.remove("hidden");

      await loadAllData();

      if (!state.countdownTimer) {
        state.countdownTimer = setInterval(renderCountdown, 30000);
      }
    } catch (err) {
      showToast(err.message, "error", 6000);
      $("authGate").classList.remove("hidden");
      $("dashboardApp").classList.add("hidden");
      $("authToken").value = state.config.token;
    }
  }

  function bindEvents() {
    // Auth Gate Form
    $("authForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("btnAuthSubmit");
      btn.disabled = true;
      btn.textContent = "Đang kiểm tra kết nối...";
      saveConfig({
        token: $("authToken").value.trim(),
        owner: $("authOwner").value.trim() || DEFAULT_CONFIG.owner,
        repo: $("authRepo").value.trim() || DEFAULT_CONFIG.repo,
        workflowPath: $("authWorkflow").value.trim() || DEFAULT_CONFIG.workflowPath,
      });
      await connectAndBoot();
      btn.disabled = false;
      btn.textContent = "Kết nối bảng điều khiển";
    });

    // Topbar
    $("btnRefresh").addEventListener("click", async () => {
      if (!state.config.token) return;
      $("btnRefresh").disabled = true;
      await loadAllData().catch(() => {});
      $("btnRefresh").disabled = false;
      showToast("Đã làm mới dữ liệu.", "info", 2000);
    });

    $("btnSettings").addEventListener("click", () => {
      $("setToken").value = "";
      $("setOwner").value = state.config.owner;
      $("setRepo").value = state.config.repo;
      $("setWorkflow").value = state.config.workflowPath;
      $("settingsModal").classList.remove("hidden");
    });

    const closeModal = () => $("settingsModal").classList.add("hidden");
    $("btnCloseSettings").addEventListener("click", closeModal);
    $("btnCancelSettings").addEventListener("click", closeModal);
    $("settingsBackdrop").addEventListener("click", closeModal);

    $("settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const newToken = $("setToken").value.trim();
      saveConfig({
        token: newToken || state.config.token,
        owner: $("setOwner").value.trim() || DEFAULT_CONFIG.owner,
        repo: $("setRepo").value.trim() || DEFAULT_CONFIG.repo,
        workflowPath: $("setWorkflow").value.trim() || DEFAULT_CONFIG.workflowPath,
      });
      closeModal();
      state.scheduleDirty = false;
      state.selectedRunId = null;
      await connectAndBoot();
      showToast("Đã cập nhật cấu hình.", "success");
    });

    $("btnLogout").addEventListener("click", () => {
      clearConfig();
      closeModal();
      $("authToken").value = "";
      $("authGate").classList.remove("hidden");
      $("dashboardApp").classList.add("hidden");
      $("userBadge").textContent = "Kết nối";
      showToast("Đã xóa token khỏi trình duyệt.", "info");
    });

    // Tabs
    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((t) => {
          t.classList.remove("active");
          t.setAttribute("aria-selected", "false");
        });
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        tab.classList.add("active");
        tab.setAttribute("aria-selected", "true");
        $(`tab-${tab.dataset.tab}`).classList.add("active");
      });
    });

    // Run Controls
    $("btnRunNow").addEventListener("click", handleRunNow);
    $("toggleWorkflow").addEventListener("change", (e) => handleToggleWorkflow(e.target.checked));
    $("btnCancelRun").addEventListener("click", handleCancelRun);
    $("btnRerun").addEventListener("click", handleRerun);

    // Rút Quẻ 3 TK Controls
    $("btnQueDrawAll").addEventListener("click", () => handleDispatchQue("all", false));
    $("btnQueCheckOnly").addEventListener("click", () => handleDispatchQue("all", true));
    $("toggleQueWorkflow").addEventListener("change", (e) => handleToggleQueWorkflow(e.target.checked));
    $("queAccountFilters").querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $("queAccountFilters").querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.queAccountFilter = pill.dataset.acc;
        renderQueHistory();
      });
    });
    $("queHistorySearch").addEventListener("input", (e) => {
      state.queSearchQuery = e.target.value;
      renderQueHistory();
    });

    // Run Filter Pills
    $("runFilters").querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $("runFilters").querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.runFilter = pill.dataset.filter;
        renderRunsList();
      });
    });

    // Log Viewer Controls
    $("logSearch").addEventListener("input", (e) => {
      state.logQuery = e.target.value;
      renderConsoleLog();
    });

    $("btnLogAll").addEventListener("click", () => {
      state.logMode = "all";
      $("btnLogAll").classList.add("active");
      $("btnLogImportant").classList.remove("active");
      renderConsoleLog();
    });

    $("btnLogImportant").addEventListener("click", () => {
      state.logMode = "important";
      $("btnLogImportant").classList.add("active");
      $("btnLogAll").classList.remove("active");
      renderConsoleLog();
    });

    $("btnCopyLog").addEventListener("click", async () => {
      if (!state.selectedRunLog) return;
      try {
        await navigator.clipboard.writeText(state.selectedRunLog);
        showToast("Đã copy toàn bộ log vào clipboard!", "success", 2200);
      } catch {
        showToast("Không copy được tự động, hãy chọn và copy thủ công.", "error");
      }
    });

    $("btnDownloadLog").addEventListener("click", () => {
      if (!state.selectedRunLog) return;
      const blob = new Blob([state.selectedRunLog], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `farm-niemphat-run-${state.selectedRunId}.log`;
      a.click();
      URL.revokeObjectURL(url);
    });

    // Schedule Controls
    $("btnAddSlot").addEventListener("click", () => {
      state.scheduleSlots.push({
        id: `${Date.now()}_new`,
        vnTime: "12:27",
        days: null,
        note: "Lượt chạy bổ sung",
      });
      markScheduleDirty(true);
      renderScheduleSlots();
      renderCountdown();
    });

    $("btnSaveSchedule").addEventListener("click", saveScheduleToGithub);
  }

  // Boot
  bindEvents();
  $("authOwner").value = state.config.owner;
  $("authRepo").value = state.config.repo;
  $("authWorkflow").value = state.config.workflowPath;
  connectAndBoot();
})();

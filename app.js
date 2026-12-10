"use strict";
/* ========== Constants ========== */
const ENUMS = {
  type: ["feature", "bug", "improvement"],
  priority: ["low", "medium", "high", "critical"],
  status: [
    "backlog",
    "todo",
    "in_progress",
    "review",
    "testing",
    "done",
    "blocked",
  ],
  area: ["frontend", "backend", "mobile"],
  assignee: ["Marko Sobhy", "Hazem Ali Sheba", "Mohamed Ahmed Ali"],
};
const TASK_KEYS = [
  "taskId",
  "title",
  "description",
  "type",
  "priority",
  "status",
  "assignments",
  "startDate",
  "dueDate",
];
const ASSIGN_KEYS = "area,assignee,status";
const nextTaskId = (used = new Set()) => {
  let max = ScalicxAPI.maxRecordId || 0;
  for (const t of Tasks.list) {
    if (t.taskId) used.add(t.taskId);
    const m = /^TSK-(\d+)$/i.exec(t.taskId || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  for (const id of used) {
    const m = /^TSK-(\d+)$/i.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  let candidate;
  do {
    max++;
    candidate = "TSK-" + String(max).padStart(4, "0");
  } while (used.has(candidate));
  used.add(candidate);
  return candidate;
};
const label = (v) => v.replace("_", " ").replace(/^./, (c) => c.toUpperCase());
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

/* ========== Per-area status helpers ========== */
/* Overall task status is derived from the status of each assignment (area):
   - all the same            -> that status
   - any blocked             -> blocked
   - otherwise (mixed)       -> in_progress                                  */
const deriveStatus = (assignments, fallback = "backlog") => {
  if (!assignments || !assignments.length) return fallback;
  const set = new Set(assignments.map((a) => a.status));
  if (set.size === 1) return [...set][0];
  if (set.has("blocked")) return "blocked";
  return "in_progress";
};
const syncStatus = (t) => {
  if (t && Array.isArray(t.assignments) && t.assignments.length)
    t.status = deriveStatus(t.assignments, t.status);
  return t;
};
/* Old records have no status on assignments: inherit the task status. */
const normalizeAssignments = (t) => {
  if (t && Array.isArray(t.assignments)) {
    const def = ENUMS.status.includes(t.status) ? t.status : "backlog";
    t.assignments.forEach((a) => {
      if (a && typeof a === "object" && a.status === undefined) a.status = def;
    });
    syncStatus(t);
  }
  return t;
};
const doneCount = (t) => t.assignments.filter((a) => a.status === "done").length;

/* ========== Theme (Light / Dark) ========== */
const Theme = {
  KEY: "task-manager.theme",
  apply(mode) {
    document.documentElement.dataset.theme = mode;
    const btn = $("theme-toggle");
    if (btn) btn.textContent = mode === "dark" ? "☀️ Light" : "🌙 Dark";
  },
  init() {
    let saved = null;
    try {
      saved = localStorage.getItem(this.KEY);
    } catch {}
    const preferred =
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    this.apply(saved === "dark" || saved === "light" ? saved : preferred);
  },
  toggle() {
    const next =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    this.apply(next);
    try {
      localStorage.setItem(this.KEY, next);
    } catch {}
  },
};

/* ========== Scalicx API ========== */
const SCALICX_CONFIG = {
  baseUrl: "https://jwk03dvxzdxchaerad8co5i6.72.61.80.46.sslip.io",
  userTypeId: 1,
  userId: 1,
  pageSize: 100,
};
const TaskIds = new WeakMap();

const ScalicxAPI = {
  maxRecordId: 0,
  async request(path, { method = "GET", query = {}, body } = {}) {
    const url = new URL(SCALICX_CONFIG.baseUrl + path);
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    });
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url.toString(), opts);
    } catch {
      throw new Error("Could not reach Scalicx API.");
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const msg =
        data && typeof data === "object" && data.detail
          ? typeof data.detail === "string"
            ? data.detail
            : JSON.stringify(data.detail)
          : `Scalicx API returned ${res.status}.`;
      throw new Error(msg);
    }
    return data;
  },
  parseItem(item) {
    try {
      if (typeof item.id === "number" && item.id > this.maxRecordId)
        this.maxRecordId = item.id;
      const parsed =
        typeof item.name === "string" ? JSON.parse(item.name) : item.name;
      if (parsed && typeof parsed === "object") {
        if (!parsed.taskId || typeof parsed.taskId !== "string")
          parsed.taskId = "TSK-" + String(item.id).padStart(4, "0");
        if (parsed.startDate === undefined) parsed.startDate = null;
        if (parsed.endDate !== undefined) {
          if (!parsed.dueDate) parsed.dueDate = parsed.endDate;
          delete parsed.endDate;
        }
        if (Array.isArray(parsed.assignments)) {
          parsed.assignments.forEach((a) => {
            if (a && a.assignee === "Marco Sobhy") a.assignee = "Marko Sobhy";
          });
        }
        normalizeAssignments(parsed);
      }
      if (Validator.task(parsed, false).length === 0) {
        TaskIds.set(parsed, item.id);
        return parsed;
      }
    } catch {
      /* ignore non-task entries */
    }
    return null;
  },
  async listPage(page = 1, limit = 10, filter = []) {
    const res = await this.request("/scalicx", {
      method: "POST",
      query: { user_type_id: SCALICX_CONFIG.userTypeId, page_no: page, limit },
      body: filter.length ? { filter } : {},
    });
    const rows = Array.isArray(res && res.data) ? res.data : [];
    const items = rows.map((item) => this.parseItem(item)).filter(Boolean);
    const total = typeof (res && res.len) === "number" ? res.len : items.length;
    return { items, total };
  },
  async listAll() {
    const out = [];
    let page = 1;
    while (true) {
      const { items, total } = await this.listPage(
        page,
        SCALICX_CONFIG.pageSize,
      );
      out.push(...items);
      if (
        items.length < SCALICX_CONFIG.pageSize ||
        page * SCALICX_CONFIG.pageSize >= total
      )
        break;
      page++;
    }
    return out;
  },
  async create(task) {
    const res = await this.request("/scalicx/create_scalicx", {
      method: "POST",
      query: {
        user_type_id: SCALICX_CONFIG.userTypeId,
        user_id: SCALICX_CONFIG.userId,
      },
      body: { name: JSON.stringify(task) },
    });
    if (res && res.scalicx_id != null) {
      TaskIds.set(task, res.scalicx_id);
      if (res.scalicx_id > this.maxRecordId) this.maxRecordId = res.scalicx_id;
    }
    return res;
  },
  async update(task, data) {
    const id = TaskIds.get(task);
    if (id == null) throw new Error("Missing Scalicx ID for task.");
    return this.request("/scalicx/update_scalicx", {
      method: "PUT",
      query: {
        user_type_id: SCALICX_CONFIG.userTypeId,
        user_id: SCALICX_CONFIG.userId,
        scalicx_id: id,
      },
      body: { name: JSON.stringify(data) },
    });
  },
  async remove(task) {
    const id = TaskIds.get(task);
    if (id == null) throw new Error("Missing Scalicx ID for task.");
    return this.request("/scalicx/delete_scalicx", {
      method: "DELETE",
      query: {
        user_type_id: SCALICX_CONFIG.userTypeId,
        user_id: SCALICX_CONFIG.userId,
      },
      body: [id],
    });
  },
};

/* ========== JSON validation ========== */
const Validator = {
  task(t, strictAssignee = true) {
    const e = [];
    if (!t || typeof t !== "object" || Array.isArray(t))
      return ["not an object"];
    const keys = Object.keys(t);
    if (
      keys.length !== TASK_KEYS.length ||
      !TASK_KEYS.every((k) => keys.includes(k))
    )
      e.push("fields must be exactly: " + TASK_KEYS.join(", "));
    if (typeof t.taskId !== "string" || !t.taskId.trim())
      e.push("taskId must be a non-empty string");
    if (typeof t.title !== "string" || !t.title.trim())
      e.push("title must be a non-empty string");
    if (typeof t.description !== "string")
      e.push("description must be a string");
    for (const k of ["type", "priority", "status"])
      if (!ENUMS[k].includes(t[k])) e.push(`${k} has invalid value "${t[k]}"`);
    if (!Array.isArray(t.assignments)) e.push("assignments must be an array");
    else
      t.assignments.forEach((a) => {
        const validAssignee = strictAssignee
          ? ENUMS.assignee.includes(a && a.assignee)
          : typeof (a && a.assignee) === "string" &&
            a.assignee.trim().length > 0;
        if (
          !a ||
          Object.keys(a).sort().join() !== ASSIGN_KEYS ||
          !ENUMS.area.includes(a.area) ||
          !ENUMS.status.includes(a.status) ||
          !validAssignee
        ) {
          e.push(
            "invalid assignment (needs area, assignee and status; assignee must be one of: " +
              ENUMS.assignee.join(", ") +
              ")",
          );
        }
      });
    for (const dk of ["startDate", "dueDate"]) {
      if (
        t[dk] !== null &&
        !(
          typeof t[dk] === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(t[dk]) &&
          !isNaN(Date.parse(t[dk]))
        )
      )
        e.push(`${dk} must be YYYY-MM-DD or null`);
    }
    return e;
  },
  generated(arr, titles) {
    if (!Array.isArray(arr)) return ["Response is not a JSON array."];
    if (arr.length !== titles.length)
      return [`Expected ${titles.length} tasks but received ${arr.length}.`];
    const e = [];
    arr.forEach((t, i) => {
      const errs = Validator.task(t);
      if (!errs.length) {
        if (t.title !== titles[i])
          errs.push("title does not match the original title/order");
        if (t.assignments.length) errs.push("assignments must be empty");
        if (t.status !== "backlog") errs.push("status must be backlog");
        if (t.dueDate !== null) errs.push("dueDate must be null");
      }
      errs.forEach((m) => e.push(`Task ${i + 1} ("${titles[i]}"): ${m}`));
    });
    return e;
  },
};

/* ========== Task CRUD ========== */
const Tasks = {
  list: [],
  total: 0,
  counts: { total: 0, backlog: 0, in_progress: 0, done: 0, blocked: 0 },
  computeCounts(arr, total = arr.length) {
    const c = (s) => arr.filter((t) => t.status === s).length;
    return {
      total,
      backlog: c("backlog"),
      in_progress: c("in_progress"),
      done: c("done"),
      blocked: c("blocked"),
    };
  },
  async load(page = 1, limit = 10) {
    if (!Filters.isActive()) {
      const [{ items, total }, all] = await Promise.all([
        ScalicxAPI.listPage(page, limit),
        ScalicxAPI.listAll(),
      ]);
      this.list = items;
      this.total = total;
      this.counts = this.computeCounts(all, total);
      return;
    }
    try {
      const { items, total } = await ScalicxAPI.listPage(
        page,
        limit,
        Filters.toBackend(),
      );
      this.list = items;
      this.total = total;
      this.counts = this.computeCounts(items, total);
    } catch {
      const all = await ScalicxAPI.listAll();
      const filtered = Filters.apply(all);
      this.total = filtered.length;
      this.list = filtered.slice((page - 1) * limit, page * limit);
      this.counts = this.computeCounts(filtered, filtered.length);
    }
  },
  async add(t) {
    await ScalicxAPI.create(t);
  },
  async addMany(ts) {
    const results = await Promise.allSettled(
      ts.map(async (t) => {
        await ScalicxAPI.create(t);
        return t;
      }),
    );
    const created = results
      .filter((r) => r.status === "fulfilled")
      .map((r) => r.value);
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length)
      throw new Error(
        `Imported ${created.length} of ${ts.length} tasks; ${failed.length} failed.`,
      );
  },
  async update(t, data) {
    await ScalicxAPI.update(t, data);
    Object.assign(t, data);
  },
  async updateMany(list, buildPatch) {
    const results = await Promise.allSettled(
      list.map(async (t) => {
        const next = buildPatch(t);
        await ScalicxAPI.update(t, next);
        Object.assign(t, next);
      }),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const fail = results.length - ok;
    if (fail)
      throw new Error(
        `Updated ${ok} of ${results.length} tasks; ${fail} failed.`,
      );
    return ok;
  },
  async remove(t) {
    await ScalicxAPI.remove(t);
  },
  stats() {
    return this.counts;
  },
};

/* ========== Filtering & search ========== */
const Filters = {
  state: {
    q: "",
    status: "",
    priority: "",
    type: "",
    area: "",
    dev: "",
    from: "",
    to: "",
  },
  isActive() {
    return Object.values(this.state).some((v) => v !== "");
  },
  toBackend() {
    const f = this.state,
      out = [];
    const add = (val) =>
      out.push({ name: "name", operation: "like", value: `%${val}%` });
    if (f.q.trim()) add(f.q.trim());
    if (f.status) add(`"status": "${f.status}"`);
    if (f.priority) add(`"priority": "${f.priority}"`);
    if (f.type) add(`"type": "${f.type}"`);
    if (f.area) add(`"area": "${f.area}"`);
    if (f.dev) add(f.dev);
    if (f.from) add(f.from);
    if (f.to) add(f.to);
    return out;
  },
  reset() {
    Object.keys(this.state).forEach((k) => (this.state[k] = ""));
  },
  /* Area / developer / status filters match against the SAME assignment, so
     "backend + done" means the backend part is done. */
  assignmentMatch(t) {
    const f = this.state;
    if (!f.area && !f.dev && !f.status) return true;
    if (!t.assignments.length)
      return !f.area && !f.dev && (!f.status || t.status === f.status);
    return t.assignments.some(
      (a) =>
        (!f.area || a.area === f.area) &&
        (!f.dev || a.assignee === f.dev) &&
        (!f.status || a.status === f.status),
    );
  },
  apply(list) {
    const f = this.state,
      q = f.q.trim().toLowerCase();
    return list.filter(
      (t) =>
        (!q ||
          (t.taskId || "").toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)) &&
        this.assignmentMatch(t) &&
        (!f.priority || t.priority === f.priority) &&
        (!f.type || t.type === f.type) &&
        (!f.from || (t.dueDate && t.dueDate >= f.from)) &&
        (!f.to || (t.dueDate && t.dueDate <= f.to)),
    );
  },
  developers() {
    return [
      ...new Set([
        ...ENUMS.assignee,
        ...Tasks.list.flatMap((t) => t.assignments.map((a) => a.assignee)),
      ]),
    ].sort((a, b) => a.localeCompare(b));
  },
};

/* ========== Bulk JSON Parser (no AI endpoint required) ========== */
const BulkJSON = {
  parse(raw) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error("Invalid JSON: " + err.message);
    }
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    if (!arr.length) throw new Error("JSON array is empty.");
    const errs = [];
    const used = new Set();
    arr.forEach((t, i) => {
      if (t && typeof t === "object") {
        if (!t.taskId) t.taskId = nextTaskId(used);
        else used.add(t.taskId);
        if (t.startDate === undefined) t.startDate = null;
        if (t.endDate !== undefined) {
          if (!t.dueDate) t.dueDate = t.endDate;
          delete t.endDate;
        }
        normalizeAssignments(t);
      }
      Validator.task(t).forEach((m) => errs.push(`Task ${i + 1}: ${m}`));
    });
    if (errs.length) {
      throw new Error(
        "JSON failed validation:\n• " +
          errs.slice(0, 8).join("\n• ") +
          (errs.length > 8 ? `\n…and ${errs.length - 8} more` : ""),
      );
    }
    return arr;
  },
};

/* ========== Excel (.xlsx) export matching Report_Tasks template ========== */
/* One row per assignment (area + developer + status); tasks without
   assignments get a single row using the task status. */
const XlsxBuilder = {
  crcTable: (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })(),
  crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++)
      c = this.crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  },
  zip(files) {
    const enc = new TextEncoder();
    const parts = [],
      central = [];
    let offset = 0;
    for (const { name, content } of files) {
      const nameBytes = enc.encode(name);
      const data = typeof content === "string" ? enc.encode(content) : content;
      const crc = this.crc32(data);
      const lh = new ArrayBuffer(30);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      parts.push(new Uint8Array(lh), nameBytes, data);

      const ch = new ArrayBuffer(46);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      central.push(new Uint8Array(ch), nameBytes);

      offset += 30 + nameBytes.length + data.length;
    }
    const cdSize = central.reduce((s, b) => s + b.length, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(eocd)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  },
  xmlEsc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  },
  colName(idx) {
    let s = "";
    for (let n = idx + 1; n > 0; n = Math.floor((n - 1) / 26))
      s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  },
  strCell(ref, s, val) {
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${this.xmlEsc(val)}</t></is></c>`;
  },
  numCell(ref, s, val) {
    return `<c r="${ref}" s="${s}" t="n"><v>${val}</v></c>`;
  },
  formulaCell(ref, s, formula, val) {
    return `<c r="${ref}" s="${s}"><f>${this.xmlEsc(formula)}</f><v>${val}</v></c>`;
  },
  build(tasks) {
    const areas = [
      ...new Set(tasks.flatMap((t) => t.assignments.map((a) => label(a.area)))),
    ];
    const assignees = [
      ...new Set(tasks.flatMap((t) => t.assignments.map((a) => a.assignee))),
    ];
    const areaTitle =
      areas.length === 1
        ? areas[0]
        : areas.length > 1
          ? areas.join(" & ")
          : "All";
    const assigneeTitle =
      assignees.length === 1
        ? assignees[0]
        : assignees.length > 1
          ? `${assignees.length} Developers`
          : "Unassigned";
    const reportTitle = `Report Tasks \u2013 ${areaTitle} (${assigneeTitle})`;
    const slug = (s) => s.replace(/[^a-zA-Z0-9]+/g, "");
    const fileName = `Report_Tasks_${slug(areaTitle) || "All"}_${slug(assignees.length === 1 ? assignees[0] : assigneeTitle) || "Tasks"}.xlsx`;

    const items = tasks.flatMap((t) =>
      t.assignments.length
        ? t.assignments.map((a) => ({
            t,
            area: label(a.area),
            dev: a.assignee,
            status: a.status,
          }))
        : [{ t, area: "", dev: "", status: t.status }],
    );

    const headers = [
      "Task ID",
      "Work Item",
      "Description",
      "Category",
      "Progress",
      "Priority",
      "Assigned to",
      "Area",
      "Start date",
      "Due date",
      "Actual End Date",
      "Project Location",
      "Project Version",
      "Issue Raised by",
      "Why this Issue",
      "Hours",
    ];
    const widths = [
      14, 58, 70, 12, 14, 12, 22, 12, 13, 13, 16, 20, 16, 26, 30, 9,
    ];
    const lastCol = this.colName(headers.length - 1);
    const colsXml = widths
      .map(
        (w, i) =>
          `<col width="${w}" customWidth="1" style="12" min="${i + 1}" max="${i + 1}"/>`,
      )
      .join("");

    const lastRow = items.length + 2;
    const fmtDate = (d) => {
      if (!d) return "";
      const [y, m, day] = d.split("-").map(Number);
      return `${m}/${day}/${y}`;
    };
    const taskRowsXml = [
      `<row r="1" ht="30" customHeight="1" s="12">${this.strCell("A1", 11, reportTitle)}</row>`,
      `<row r="2" ht="25" customHeight="1" s="12">${headers.map((h, i) => this.strCell(this.colName(i) + "2", 1, h)).join("")}</row>`,
      ...items.map((it, idx) => {
        const t = it.t;
        const r = idx + 3;
        const baseS = idx % 2 === 0 ? 2 : 5;
        const progS = idx % 2 === 0 ? 3 : 6;
        const excelStart = fmtDate(t.startDate);
        const excelEnd = fmtDate(t.dueDate);
        const vals = [
          t.taskId || "",
          t.title,
          t.description,
          label(t.type),
          label(it.status),
          label(t.priority),
          it.dev,
          it.area,
          excelStart,
          excelEnd,
          excelEnd,
          "Embee Ismaillia",
          "2.0",
          "Internal - Scalicx Team",
          label(t.type),
          "",
        ];
        return `<row r="${r}" ht="36" customHeight="1" s="12">${vals
          .map((v, c) =>
            this.strCell(this.colName(c) + r, c === 4 ? progS : baseS, v),
          )
          .join("")}</row>`;
      }),
    ].join("");

    const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCol}${lastRow}"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr baseColWidth="8" defaultRowHeight="14.5"/><cols>${colsXml}</cols><sheetData>${taskRowsXml}</sheetData><autoFilter ref="A2:${lastCol}${lastRow}"/><mergeCells count="1"><mergeCell ref="A1:${lastCol}1"/></mergeCells><pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>`;

    const statusRows = ENUMS.status
      .map((st) => ({
        name: label(st),
        count: items.filter((it) => it.status === st).length,
      }))
      .filter((x) => x.count > 0);
    const sumLast = statusRows.length + 2;
    const sumRowsXml = [
      `<row r="1" ht="24" customHeight="1">${["Progress", "Tasks", "Area", "Assigned to"].map((h, i) => this.strCell(this.colName(i) + "1", 8, h)).join("")}</row>`,
      ...statusRows.map((sr, i) => {
        const r = i + 2;
        return `<row r="${r}">${this.strCell("A" + r, 9, sr.name)}${this.formulaCell("B" + r, 9, `COUNTIF(Tasks!$E$3:$E$${lastRow},A${r})`, sr.count)}${this.strCell("C" + r, 9, areaTitle)}${this.strCell("D" + r, 9, assigneeTitle)}</row>`;
      }),
      `<row r="${sumLast}">${this.strCell("A" + sumLast, 10, "Total")}${this.formulaCell("B" + sumLast, 10, statusRows.length ? `SUM(B2:B${sumLast - 1})` : "0", items.length)}</row>`,
    ].join("");
    const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D${sumLast}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr baseColWidth="8" defaultRowHeight="14.5"/><cols><col width="18" customWidth="1" style="12" min="1" max="1"/><col width="10" customWidth="1" style="12" min="2" max="2"/><col width="22" customWidth="1" style="12" min="3" max="3"/><col width="28" customWidth="1" style="12" min="4" max="4"/></cols><sheetData>${sumRowsXml}</sheetData><pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>`;

    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="6"><font><name val="Calibri"/><family val="2"/><color theme="1"/><sz val="11"/></font><font><name val="Arial"/><b val="1"/><color rgb="FFFFFFFF"/><sz val="13"/></font><font><name val="Arial"/><b val="1"/><color rgb="FFFFFFFF"/><sz val="11"/></font><font><name val="Arial"/><sz val="10"/></font><font><name val="Arial"/><b val="1"/><color rgb="FF375623"/><sz val="10"/></font><font><name val="Arial"/><b val="1"/><sz val="10"/></font></fonts><fills count="5"><fill><patternFill/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2E75B6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5F5F5"/></patternFill></fill></fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="14"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyAlignment="1" xfId="0"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="3" borderId="2" applyAlignment="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tasks" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets></workbook>`;
    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

    const blob = this.zip([
      { name: "[Content_Types].xml", content: contentTypes },
      { name: "_rels/.rels", content: rels },
      { name: "xl/workbook.xml", content: wb },
      { name: "xl/_rels/workbook.xml.rels", content: wbRels },
      { name: "xl/styles.xml", content: styles },
      { name: "xl/worksheets/sheet1.xml", content: sheet1 },
      { name: "xl/worksheets/sheet2.xml", content: sheet2 },
    ]);
    return { blob, fileName };
  },
};

const Exporter = {
  run(tasks, scope) {
    if (!tasks.length) return UI.toast("No tasks to export.", true);
    const { blob, fileName } = XlsxBuilder.build(tasks);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    UI.toast(`Exported ${tasks.length} task(s) (${scope}) to ${fileName}.`);
  },
};

/* ========== UI ========== */
const UI = {
  editing: null,
  pending: [],
  titles: [],
  loading: true,
  selected: new Set(),
  page: 1,
  limit: 10,
  _searchTimer: null,
  toast(msg, err) {
    const t = $("toast");
    t.textContent = msg;
    t.className = "toast" + (err ? " error" : "");
    t.hidden = false;
    clearTimeout(this._t);
    this._t = setTimeout(() => (t.hidden = true), 3500);
  },
  opts(vals, first) {
    return (
      (first ? `<option value="">${first}</option>` : "") +
      vals
        .map((v) => `<option value="${v}">${esc(label(String(v)))}</option>`)
        .join("")
    );
  },
  badge(kind, v) {
    return `<span class="badge ${kind}-${v}">${label(v)}</span>`;
  },
  async init() {
    Theme.init();
    $("theme-toggle").onclick = () => Theme.toggle();

    $("f-status").innerHTML = this.opts(ENUMS.status, "All statuses");
    $("f-priority").innerHTML = this.opts(ENUMS.priority, "All priorities");
    $("f-type").innerHTML = this.opts(ENUMS.type, "All types");
    $("f-area").innerHTML = this.opts(ENUMS.area, "All areas");
    $("b-status").innerHTML = this.opts(
      ENUMS.status,
      "Status (all areas): Keep",
    );
    $("b-priority").innerHTML = this.opts(ENUMS.priority, "Priority: Keep");
    $("b-type").innerHTML = this.opts(ENUMS.type, "Type: Keep");
    $("b-area").innerHTML = this.opts(ENUMS.area, "Area: Keep");
    $("b-assignee").innerHTML = this.opts(ENUMS.assignee, "Assign to: Keep");
    for (const k of ["type", "priority", "status"])
      document.querySelector(`#task-form [name=${k}]`).innerHTML = this.opts(
        ENUMS[k],
      );
    document.querySelector("#task-form [name=priority]").value = "medium";

    const map = {
      "f-search": "q",
      "f-status": "status",
      "f-priority": "priority",
      "f-type": "type",
      "f-area": "area",
      "f-dev": "dev",
      "f-from": "from",
      "f-to": "to",
    };
    Object.entries(map).forEach(([id, k]) =>
      $(id).addEventListener("input", (e) => {
        Filters.state[k] = e.target.value;
        this.page = 1;
        if (id === "f-search") {
          clearTimeout(this._searchTimer);
          this._searchTimer = setTimeout(() => this.reload(), 250);
        } else {
          this.reload();
        }
      }),
    );
    $("f-clear").onclick = () => {
      Filters.reset();
      Object.keys(map).forEach((id) => ($(id).value = ""));
      this.page = 1;
      this.reload();
    };
    $("p-limit").onchange = (e) => {
      this.limit = +e.target.value || 10;
      this.page = 1;
      this.reload();
    };
    $("p-prev").onclick = () => {
      if (this.page > 1) {
        this.page--;
        this.reload();
      }
    };
    $("p-next").onclick = () => {
      const pages = Math.max(1, Math.ceil(Tasks.total / this.limit));
      if (this.page < pages) {
        this.page++;
        this.reload();
      }
    };

    document.querySelectorAll(".tab").forEach(
      (b) =>
        (b.onclick = () => {
          document
            .querySelectorAll(".tab")
            .forEach((x) => x.classList.toggle("active", x === b));
          $("view-tasks").hidden = b.dataset.view !== "tasks";
          $("view-ai").hidden = b.dataset.view !== "ai";
        }),
    );

    $("new-task").onclick = () => this.openForm(null);
    $("dlg-cancel").onclick = () => $("task-dialog").close();
    $("add-assign").onclick = () => {
      this.addAssignRow();
      this.refreshFormStatus();
    };
    $("assign-list").addEventListener("change", () =>
      this.refreshFormStatus(),
    );
    $("task-form").onsubmit = (e) => this.submitForm(e);
    $("rows").onclick = (e) => {
      const desc = e.target.closest(".desc");
      if (desc) {
        desc.classList.toggle("expanded");
        return;
      }
      const b = e.target.closest("button");
      if (!b) return;
      const t = Tasks.list[+b.dataset.i];
      if (b.dataset.act === "edit") this.openForm(t);
      else this.confirmDelete(t);
    };
    $("rows").onchange = async (e) => {
      const el = e.target;
      if (el.classList.contains("row-chk")) {
        const t = Tasks.list[+el.dataset.i];
        if (el.checked) this.selected.add(t);
        else this.selected.delete(t);
        this.renderBulkBar();
        return;
      }
      const field = el.dataset.inline;
      if (!field) return;
      const t = Tasks.list[+el.dataset.i];
      const ai = +el.dataset.ai;
      const next = { ...t, assignments: t.assignments.map((a) => ({ ...a })) };
      if (field === "a-area") {
        next.assignments[ai].area = el.value;
      } else if (field === "a-assignee") {
        next.assignments[ai].assignee = el.value;
      } else if (field === "a-status") {
        next.assignments[ai].status = el.value;
      } else if (field === "a-new") {
        if (!el.value) return;
        next.assignments = [
          { area: "frontend", assignee: el.value, status: next.status },
        ];
      } else if (field === "startDate" || field === "dueDate") {
        next[field] = el.value || null;
      } else {
        next[field] = el.value;
      }
      syncStatus(next);
      el.disabled = true;
      try {
        await Tasks.update(t, next);
        this.render();
        this.toast("Task updated");
      } catch (err) {
        this.render();
        this.toast(err.message, true);
      }
    };
    $("sel-all").onchange = (e) => {
      const visible = Filters.apply(Tasks.list);
      visible.forEach((t) => {
        if (e.target.checked) this.selected.add(t);
        else this.selected.delete(t);
      });
      this.render();
    };
    $("bulk-clear").onclick = () => {
      this.selected.clear();
      this.render();
    };
    $("bulk-apply").onclick = () => this.applyBulkUpdate();
    $("export-filtered").onclick = async () => {
      try {
        const all = await ScalicxAPI.listAll();
        Exporter.run(Filters.isActive() ? Filters.apply(all) : all, "filtered");
      } catch (err) {
        this.toast(err.message, true);
      }
    };
    $("export-all").onclick = async () => {
      try {
        Exporter.run(await ScalicxAPI.listAll(), "all");
      } catch (err) {
        this.toast(err.message, true);
      }
    };

    $("ai-example").onclick = () => {
      $("ai-input").value =
        $("view-ai").querySelector(".example-code").textContent;
      $("ai-input").focus();
    };
    $("ai-generate").onclick = () => this.generate();
    $("ai-import").onclick = () => this.importAll();
    $("ai-discard").onclick = () => this.clearPreview();
    $("ai-rows").addEventListener("input", (e) => {
      const el = e.target;
      if (!el.dataset.k) return;
      const k = el.dataset.k;
      this.pending[+el.dataset.i][k] =
        k === "startDate" || k === "dueDate" ? el.value || null : el.value;
    });
    $("ai-rows").addEventListener("change", (e) => {
      const el = e.target;
      if (el.dataset.assignArea !== undefined) {
        this.pending[+el.dataset.assignArea].assignments[+el.dataset.ai].area =
          el.value;
      } else if (el.dataset.assignDev !== undefined) {
        this.pending[+el.dataset.assignDev].assignments[
          +el.dataset.ai
        ].assignee = el.value;
      } else if (el.dataset.assignStatus !== undefined) {
        const t = this.pending[+el.dataset.assignStatus];
        t.assignments[+el.dataset.ai].status = el.value;
        syncStatus(t);
        this.renderPreview();
      }
    });
    $("ai-rows").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.rm !== undefined) {
        this.pending.splice(+b.dataset.rm, 1);
        this.renderPreview();
      } else if (b.dataset.addAssign !== undefined) {
        const t = this.pending[+b.dataset.addAssign];
        t.assignments.push({
          area: "frontend",
          assignee: ENUMS.assignee[0],
          status: t.status,
        });
        syncStatus(t);
        this.renderPreview();
      } else if (b.dataset.rmAssign !== undefined) {
        const t = this.pending[+b.dataset.rmAssign];
        t.assignments.splice(+b.dataset.ai, 1);
        syncStatus(t);
        this.renderPreview();
      }
    });

    await this.reload();
  },
  async reload() {
    this.loading = true;
    this.render();
    try {
      await Tasks.load(this.page, this.limit);
      const pages = Math.max(1, Math.ceil(Tasks.total / this.limit));
      if (this.page > pages) {
        this.page = pages;
        await Tasks.load(this.page, this.limit);
      }
    } catch (err) {
      this.toast(err.message, true);
    } finally {
      this.loading = false;
      this.render();
    }
  },
  render() {
    const s = Tasks.stats();
    $("stats").innerHTML = [
      ["Total Tasks", s.total],
      ["Backlog Tasks", s.backlog],
      ["In Progress Tasks", s.in_progress],
      ["Completed Tasks", s.done],
      ["Blocked Tasks", s.blocked],
    ]
      .map(([l, n]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`)
      .join("");
    const cur = Filters.state.dev;
    $("f-dev").innerHTML =
      '<option value="">All developers</option>' +
      Filters.developers()
        .map((u) => `<option value="${esc(u)}">${esc(u)}</option>`)
        .join("");
    $("f-dev").value = cur;
    const rows = Tasks.list;
    const pages = Math.max(1, Math.ceil(Tasks.total / this.limit));
    $("count").textContent = `Showing ${rows.length} of ${Tasks.total} tasks`;
    $("pager-info").textContent =
      `Page ${this.page} of ${pages} (${Tasks.total} total)`;
    $("p-prev").disabled = this.loading || this.page <= 1;
    $("p-next").disabled = this.loading || this.page >= pages;
    const selOpt = (vals, cur, first) =>
      this.opts(vals, first).replace(
        `value="${cur}"`,
        `value="${cur}" selected`,
      );
    $("rows").innerHTML = rows
      .map((t) => {
        const idx = Tasks.list.indexOf(t);
        const checked = this.selected.has(t) ? "checked" : "";

        const statusCell = t.assignments.length
          ? `${this.badge("s", t.status)}<div class="progress-note">${doneCount(t)}/${t.assignments.length} areas done</div>`
          : `<select class="inline-sel status-sel s-${t.status}" data-inline="status" data-i="${idx}">${selOpt(ENUMS.status, t.status)}</select>`;

        const assignCell = t.assignments.length
          ? `<div class="assign-list">${t.assignments
              .map((a, ai) => {
                const devs = ENUMS.assignee.includes(a.assignee)
                  ? ENUMS.assignee
                  : [...ENUMS.assignee, a.assignee];
                return `<div class="assign-item">
                <select class="inline-sel" data-inline="a-area" data-i="${idx}" data-ai="${ai}" title="Area">${selOpt(ENUMS.area, a.area)}</select>
                <select class="inline-sel" data-inline="a-assignee" data-i="${idx}" data-ai="${ai}" title="Developer">${selOpt(devs, a.assignee)}</select>
                <select class="inline-sel status-sel s-${a.status}" data-inline="a-status" data-i="${idx}" data-ai="${ai}" title="Status for this area">${selOpt(ENUMS.status, a.status)}</select>
              </div>`;
              })
              .join("")}</div>`
          : `<select class="inline-sel" data-inline="a-new" data-i="${idx}">${selOpt(ENUMS.assignee, "", "Unassigned")}</select>`;

        return `<tr>
        <td class="chk-col" data-label="Select"><input type="checkbox" class="row-chk" data-i="${idx}" ${checked}></td>
        <td data-label="ID"><span class="task-id">${esc(t.taskId || "")}</span></td>
        <td class="title-col" data-label="Task"><strong class="title-text">${esc(t.title)}</strong>${t.description ? `<div class="desc" title="Click to expand/collapse">${esc(t.description)}</div>` : ""}</td>
        <td data-label="Type"><select class="inline-sel" data-inline="type" data-i="${idx}">${selOpt(ENUMS.type, t.type)}</select></td>
        <td data-label="Priority"><select class="inline-sel" data-inline="priority" data-i="${idx}">${selOpt(ENUMS.priority, t.priority)}</select></td>
        <td class="status-col" data-label="Overall Status">${statusCell}</td>
        <td class="assign-col" data-label="Areas">${assignCell}</td>
        <td data-label="Start Date"><input type="date" class="inline-date" data-inline="startDate" data-i="${idx}" value="${t.startDate || ""}"></td>
        <td data-label="Due Date"><input type="date" class="inline-date" data-inline="dueDate" data-i="${idx}" value="${t.dueDate || ""}"></td>
        <td class="act-col" data-label="Actions"><button class="btn small" data-act="edit" data-i="${idx}">Edit</button><button class="btn small danger" data-act="del" data-i="${idx}">Delete</button></td></tr>`;
      })
      .join("");
    this.renderBulkBar(rows);
    const empty = $("empty");
    empty.hidden = rows.length > 0;
    empty.textContent = this.loading
      ? "Loading tasks from Scalicx…"
      : Filters.isActive()
        ? "No tasks match the current filters."
        : "No tasks yet. Create one or use the Bulk Task Generator.";
  },
  renderBulkBar(visible = Tasks.list) {
    for (const t of [...this.selected])
      if (!Tasks.list.includes(t)) this.selected.delete(t);
    const n = this.selected.size;
    $("bulk-bar").hidden = n === 0;
    $("bulk-count").textContent = `${n} selected`;
    $("sel-all").checked =
      visible.length > 0 && visible.every((t) => this.selected.has(t));
  },
  async applyBulkUpdate() {
    const list = [...this.selected];
    if (!list.length) return;
    const status = $("b-status").value,
      priority = $("b-priority").value,
      type = $("b-type").value;
    const area = $("b-area").value,
      assignee = $("b-assignee").value;
    const startDate = $("b-start").value,
      dueDate = $("b-due").value;
    if (
      !status &&
      !priority &&
      !type &&
      !area &&
      !assignee &&
      !startDate &&
      !dueDate
    ) {
      return this.toast("Choose at least one field to update.", true);
    }
    const btn = $("bulk-apply");
    btn.disabled = true;
    try {
      const count = await Tasks.updateMany(list, (t) => {
        const next = {
          ...t,
          assignments: t.assignments.map((a) => ({ ...a })),
        };
        if (priority) next.priority = priority;
        if (type) next.type = type;
        if (startDate) next.startDate = startDate;
        if (dueDate) next.dueDate = dueDate;
        if (status) {
          next.status = status;
          next.assignments.forEach((a) => (a.status = status));
        }
        if (assignee || area) {
          if (!next.assignments.length) {
            if (assignee)
              next.assignments = [
                {
                  area: area || "frontend",
                  assignee,
                  status: next.status,
                },
              ];
          } else {
            next.assignments.forEach((a) => {
              if (assignee) a.assignee = assignee;
              if (area) a.area = area;
            });
          }
        }
        return syncStatus(next);
      });
      [
        "b-status",
        "b-priority",
        "b-type",
        "b-area",
        "b-assignee",
        "b-start",
        "b-due",
      ].forEach((id) => ($(id).value = ""));
      this.selected.clear();
      this.render();
      this.toast(`Updated ${count} task(s)`);
    } catch (err) {
      this.render();
      this.toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  },
  addAssignRow(a) {
    const f = $("task-form");
    a = a || {
      area: "frontend",
      assignee: ENUMS.assignee[0],
      status: f.status.value || "backlog",
    };
    const d = document.createElement("div");
    d.className = "arow";
    d.innerHTML = `<select title="Area">${this.opts(ENUMS.area)}</select><select title="Developer">${this.opts(ENUMS.assignee)}</select><select title="Status for this area">${this.opts(ENUMS.status)}</select><button type="button" class="btn small">✕</button>`;
    d.children[0].value = a.area;
    d.children[1].value = ENUMS.assignee.includes(a.assignee)
      ? a.assignee
      : ENUMS.assignee[0];
    d.children[2].value = ENUMS.status.includes(a.status)
      ? a.status
      : "backlog";
    d.children[3].onclick = () => {
      d.remove();
      this.refreshFormStatus();
    };
    $("assign-list").appendChild(d);
  },
  /* Overall status is automatic while the task has assignments. */
  refreshFormStatus() {
    const f = $("task-form");
    const rows = [...$("assign-list").children];
    if (rows.length) {
      f.status.value = deriveStatus(
        rows.map((r) => ({ status: r.children[2].value })),
      );
      f.status.disabled = true;
      $("status-hint").hidden = false;
    } else {
      f.status.disabled = false;
      $("status-hint").hidden = true;
    }
  },
  openForm(t) {
    this.editing = t;
    const f = $("task-form");
    $("dlg-title").textContent = t ? "Edit Task" : "New Task";
    f.taskId.value = t && t.taskId ? t.taskId : nextTaskId();
    f.title.value = t ? t.title : "";
    f.description.value = t ? t.description : "";
    f.type.value = t ? t.type : "feature";
    f.priority.value = t ? t.priority : "medium";
    f.status.disabled = false;
    f.status.value = t ? t.status : "backlog";
    f.startDate.value = t && t.startDate ? t.startDate : "";
    f.dueDate.value = t && t.dueDate ? t.dueDate : "";
    $("assign-list").innerHTML = "";
    (t ? t.assignments : []).forEach((a) => this.addAssignRow(a));
    this.refreshFormStatus();
    $("task-dialog").showModal();
  },
  async submitForm(e) {
    e.preventDefault();
    const f = e.target;
    const data = {
      taskId: f.taskId.value.trim() || nextTaskId(),
      title: f.title.value.trim(),
      description: f.description.value.trim(),
      type: f.type.value,
      priority: f.priority.value,
      status: f.status.value,
      assignments: [...$("assign-list").children].map((r) => ({
        area: r.children[0].value,
        assignee: r.children[1].value,
        status: r.children[2].value,
      })),
      startDate: f.startDate.value || null,
      dueDate: f.dueDate.value || null,
    };
    syncStatus(data);
    const errs = Validator.task(data);
    if (errs.length) return this.toast(errs[0], true);
    const saveBtn = f.querySelector('button[type="submit"]');
    saveBtn.disabled = true;
    try {
      if (this.editing) await Tasks.update(this.editing, data);
      else await Tasks.add(data);
      $("task-dialog").close();
      await this.reload();
      this.toast(this.editing ? "Task updated" : "Task created");
    } catch (err) {
      this.toast(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  },
  confirmDelete(t) {
    $("confirm-text").textContent =
      `Delete "${t.title}"? This cannot be undone.`;
    const d = $("confirm-dialog");
    d.showModal();
    const yes = $("confirm-yes");
    $("confirm-no").onclick = () => d.close();
    yes.onclick = async () => {
      yes.disabled = true;
      try {
        await Tasks.remove(t);
        d.close();
        await this.reload();
        this.toast("Task deleted");
      } catch (err) {
        this.toast(err.message, true);
      } finally {
        yes.disabled = false;
      }
    };
  },
  /* --- Bulk JSON Importer --- */
  generate() {
    const raw = $("ai-input").value.trim();
    $("ai-error").hidden = true;
    if (!raw) return this.showAiError("Paste a JSON array of tasks.");
    try {
      const result = BulkJSON.parse(raw);
      this.pending = result;
      this.renderPreview();
      this.toast(`Parsed ${result.length} task(s). Review before importing.`);
    } catch (err) {
      this.showAiError(err.message);
    }
  },
  showAiError(m) {
    const b = $("ai-error");
    b.textContent = m;
    b.hidden = false;
    this.toast("Invalid JSON input", true);
  },
  renderPreview() {
    const has = this.pending.length > 0;
    $("ai-preview-wrap").hidden = !has;
    $("ai-import").hidden = !has;
    $("ai-discard").hidden = !has;
    const selOpt = (vals, cur) =>
      this.opts(vals).replace(`value="${cur}"`, `value="${cur}" selected`);
    $("ai-rows").innerHTML = this.pending
      .map((t, i) => {
        const assigns = (t.assignments || [])
          .map(
            (a, ai) => `<div class="preview-arow">
        <select data-assign-area="${i}" data-ai="${ai}">${selOpt(ENUMS.area, a.area)}</select>
        <select data-assign-dev="${i}" data-ai="${ai}">${selOpt(ENUMS.assignee, a.assignee)}</select>
        <select data-assign-status="${i}" data-ai="${ai}">${selOpt(ENUMS.status, a.status)}</select>
        <button type="button" class="btn small" data-rm-assign="${i}" data-ai="${ai}" title="Remove assignment">✕</button>
      </div>`,
          )
          .join("");
        const locked = (t.assignments || []).length ? "disabled" : "";
        return `<tr><td data-label="#">${i + 1}</td>
        <td data-label="Task ID"><input data-i="${i}" data-k="taskId" value="${esc(t.taskId || "")}"></td>
        <td data-label="Title"><input data-i="${i}" data-k="title" value="${esc(t.title)}"></td>
        <td data-label="Description"><textarea data-i="${i}" data-k="description" rows="2">${esc(t.description)}</textarea></td>
        <td data-label="Type"><select data-i="${i}" data-k="type">${selOpt(ENUMS.type, t.type)}</select></td>
        <td data-label="Priority"><select data-i="${i}" data-k="priority">${selOpt(ENUMS.priority, t.priority)}</select></td>
        <td data-label="Overall Status"><select data-i="${i}" data-k="status" ${locked} title="${locked ? "Automatic: derived from each area's status" : ""}">${selOpt(ENUMS.status, t.status)}</select></td>
        <td data-label="Assignments (Area / Dev / Status)"><div class="preview-assigns">${assigns}<button type="button" class="btn small" data-add-assign="${i}">+ Assign</button></div></td>
        <td data-label="Start Date"><input type="date" data-i="${i}" data-k="startDate" value="${t.startDate || ""}"></td>
        <td data-label="Due Date"><input type="date" data-i="${i}" data-k="dueDate" value="${t.dueDate || ""}"></td>
        <td data-label="Actions"><button class="btn small danger" data-rm="${i}">Remove</button></td></tr>`;
      })
      .join("");
  },
  async importAll() {
    const bad = this.pending
      .map((t, i) => (Validator.task(t).length ? i + 1 : 0))
      .filter(Boolean);
    if (bad.length)
      return this.toast(
        `Fix task(s) ${bad.join(", ")} before importing (title cannot be empty).`,
        true,
      );
    const btn = $("ai-import");
    btn.disabled = true;
    const n = this.pending.length;
    try {
      await Tasks.addMany(
        this.pending.map((t) =>
          syncStatus({
            ...t,
            title: t.title.trim(),
            description: t.description.trim(),
          }),
        ),
      );
      this.clearPreview();
      $("ai-input").value = "";
      this.page = 1;
      await this.reload();
      this.toast(`Imported ${n} tasks`);
    } catch (err) {
      this.render();
      this.toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  },
  clearPreview() {
    this.pending = [];
    this.renderPreview();
  },
};

UI.init();

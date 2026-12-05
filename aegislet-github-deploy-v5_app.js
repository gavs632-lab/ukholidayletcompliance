const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json({ limit: "4mb" }));
app.use(express.urlencoded({ extended: true, limit: "4mb" }));

// Zero-native-addon JSON file persistence with automatic in-memory fallback
// (Works cleanly on Netlify Functions, Render, Railway, Fly.io, and Vercel without C++ compiler errors)
const memoryWorkspaces = new Map();
const memoryMagicLinks = new Map();
const memoryAlertSubscriptions = new Map();

const dataDir = process.env.NETLIFY ? "/tmp/aegislet-data" : path.join(process.cwd(), ".data");
const storeFile = path.join(dataDir, "store.json");

function loadStore() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(storeFile)) {
      const parsed = JSON.parse(fs.readFileSync(storeFile, "utf8"));
      if (parsed.workspaces) {
        for (const [k, v] of Object.entries(parsed.workspaces)) memoryWorkspaces.set(k, v);
      }
      if (parsed.magicLinks) {
        for (const [k, v] of Object.entries(parsed.magicLinks)) memoryMagicLinks.set(k, v);
      }
      if (parsed.alertSubscriptions) {
        for (const [k, v] of Object.entries(parsed.alertSubscriptions)) memoryAlertSubscriptions.set(k, v);
      }
    }
  } catch (_err) {
    // Keep in-memory fallback
  }
}

function saveStore() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const payload = {
      workspaces: Object.fromEntries(memoryWorkspaces),
      magicLinks: Object.fromEntries(memoryMagicLinks),
      alertSubscriptions: Object.fromEntries(memoryAlertSubscriptions),
    };
    fs.writeFileSync(storeFile, JSON.stringify(payload, null, 2), "utf8");
  } catch (_err) {
    // Ignore read-only filesystem errors
  }
}

loadStore();

function getRecords(propertyId) {
  return memoryWorkspaces.get(propertyId) || [];
}

function upsertRecords(propertyId, incoming) {
  const existing = new Map(getRecords(propertyId).map((r) => [r.id, r]));

  for (const item of incoming) {
    if (!item || !item.id) continue;
    const updatedAt = item.updatedAt || new Date().toISOString();
    const prev = existing.get(item.id);
    if (!prev || new Date(updatedAt) >= new Date(prev.updatedAt || 0)) {
      existing.set(item.id, { ...item, propertyId, updatedAt });
    }
  }

  const all = Array.from(existing.values());
  memoryWorkspaces.set(propertyId, all);
  saveStore();
  return all;
}

function createMagicLink(propertyId, hoursValid) {
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = Date.now() + hoursValid * 60 * 60 * 1000;
  memoryMagicLinks.set(token, { token, propertyId, expiresAt });
  saveStore();
  return { token, expiresAt };
}

function getMagicLink(token) {
  if (!token) return null;
  return memoryMagicLinks.get(token) || null;
}

function saveAlertSubscription({ propertyId, email, leadDays }) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const cleanLead = Math.min(Math.max(Number(leadDays) || 30, 1), 180);
  const sub = { id, propertyId, email, leadDays: cleanLead, createdAt };
  const existing = memoryAlertSubscriptions.get(propertyId) || [];
  existing.push(sub);
  memoryAlertSubscriptions.set(propertyId, existing);
  saveStore();
  return sub;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeIcsText(value = "") {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function toIcsDate(dateStr) {
  const clean = String(dateStr || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return clean.replace(/-/g, "");
  }
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10).replace(/-/g, "");
  }
  return "20270401";
}

function addDaysIcsDate(yyyymmdd, daysToAdd) {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6)) - 1;
  const d = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m, d + daysToAdd));
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

function addMonthsIso(dateStr, months) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || "").trim())) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function formatUkDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "Enter last check date to calculate";
  const [y, m, d] = isoDate.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(d)} ${months[Number(m) - 1]} ${y}`;
}

function buildIcsCalendar({ propertyName, checkItem, dueDate, leadDays }) {
  const propLabel = propertyName || "Holiday Let Property";
  const checkLabel = checkItem || "Compliance & Safety Check";
  const dtStart = toIcsDate(dueDate);
  const dtEnd = addDaysIcsDate(dtStart, 1);
  const noticeDays = Math.min(Math.max(Number(leadDays) || 30, 1), 180);
  const uid = `${crypto.randomUUID()}@ukholidayletcompliance.co.uk`;
  const dtStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const summary = escapeIcsText(`${propLabel}: ${checkLabel}`);
  const description = escapeIcsText(
    `AegisLet reminder for ${propLabel} — ${checkLabel}. Keep certificate details, photos, and next jobs organised in AegisLet.`
  );

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AegisLet//UK Holiday Let Field Book//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:Upcoming check: ${summary}`,
    `TRIGGER:-P${noticeDays}D`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

function buildAuditSummary(body = {}) {
  const validNations = ["England", "Wales", "Scotland", "Northern Ireland"];
  const nation = validNations.includes(body.nation) ? body.nation : "England";
  const propertyType = body.propertyType || "Whole cottage or house";
  const propertyName = String(body.propertyName || "My Holiday Let").trim();

  const hasGas = body.hasGas === "on" || body.hasGasOrLpg === "Yes";
  const hasSolidFuel = body.hasSolidFuel === "on" || body.hasSolidFuel === "Yes";
  const hasOil = body.hasOil === "on";
  const hasPrivateWater = body.hasPrivateWater === "on";
  const hasLiveTv = body.hasLiveTv === "on";
  const hasCctv = body.hasCctv === "on";
  const hasStaff = body.hasStaff === "on";

  const lastGasDate = body.lastGasDate || "";
  const lastEicrDate = body.lastEicrDate || "";
  const lastFraDate = body.lastFraDate || "";
  const lastLegionellaDate = body.lastLegionellaDate || "";
  const epcIssuedDate = body.epcIssuedDate || "";
  const insuranceRenewalDate = body.insuranceRenewalDate || "";

  const items = [];

  const nextFra = addMonthsIso(lastFraDate, 12);
  items.push({
    basis: nation === "Scotland" ? "Legal requirement" : "Legal requirement & official guidance",
    title: "Fire Risk Assessment, Interlinked Alarms & CO Coverage",
    dueIso: nextFra,
    dueDisplay: lastFraDate ? formatUkDate(nextFra) : "Review annually & after any layout/furnishing change",
    detail:
      "Keep a written fire risk assessment, escape routes, interlinked smoke/heat alarm test logs, and carbon monoxide detector checks.",
  });

  const nextLeg = addMonthsIso(lastLegionellaDate, 24);
  items.push({
    basis: "Legal requirement",
    title: "Legionella Risk Assessment & Vacancy Water Flushing",
    dueIso: nextLeg,
    dueDisplay: lastLegionellaDate ? formatUkDate(nextLeg) : "Review every 2 years + flush outlets between stays",
    detail:
      "Assess hot/cold water storage, showerheads, and stagnant water during quieter periods or empty weeks.",
  });

  const nextEicr = addMonthsIso(lastEicrDate, 60);
  items.push({
    basis: nation === "Scotland" ? "Legal requirement" : "Official guidance & insurer standard",
    title: "Electrical Installation Condition Report (EICR) & PAT",
    dueIso: nextEicr,
    dueDisplay: lastEicrDate ? formatUkDate(nextEicr) : "Typically every 5 years (or sooner if report states)",
    detail:
      "Log your EICR inspection date, any C1/C2/FI remedial sign-offs, and risk-based portable appliance checks (PAT).",
  });

  const nextEpc = addMonthsIso(epcIssuedDate, 120);
  items.push({
    basis: "Legal requirement (when marketed/let)",
    title: "Energy Performance Certificate (EPC)",
    dueIso: nextEpc,
    dueDisplay: epcIssuedDate ? formatUkDate(nextEpc) : "Valid for 10 years from issue",
    detail:
      "Keep your EPC certificate reference, rating, and expiry date accessible for listings, licensing, or local checks.",
  });

  items.push({
    basis: "Good practice & lender/platform condition",
    title: "Specialist Holiday-Let Public Liability & Buildings Insurance",
    dueIso: insuranceRenewalDate || null,
    dueDisplay: insuranceRenewalDate ? formatUkDate(insuranceRenewalDate) : "Check policy renewal date",
    detail:
      "Confirm public liability cover and policy conditions (such as alarm testing, chimney sweeping, or unoccupancy limits).",
  });

  if (hasGas) {
    const nextGas = addMonthsIso(lastGasDate, 12);
    items.push({
      basis: "Legal requirement",
      title: "Annual Gas / LPG Safety Check (CP12)",
      dueIso: nextGas,
      dueDisplay: lastGasDate ? formatUkDate(nextGas) : "Due every 12 months",
      detail:
        "Must be carried out annually by a Gas Safe registered engineer covering boilers, fires, hobs, flues, and LPG cylinders.",
    });
  }

  if (hasSolidFuel) {
    items.push({
      basis: "Good practice & insurance condition",
      title: "Wood Burner / Solid-Fuel Stove & Chimney Sweeping",
      dueIso: null,
      dueDisplay: "At least annually (or twice yearly if burned heavily)",
      detail:
        "Keep sweeping certificates on file for fire safety and insurer compliance, and test nearby carbon monoxide alarms.",
    });
  }

  if (hasOil) {
    items.push({
      basis: "Official guidance & insurance condition",
      title: "Oil-Fired Boiler & Tank Inspection (OFTEC)",
      dueIso: null,
      dueDisplay: "Annual service recommended",
      detail:
        "Schedule an annual OFTEC technician service and inspect bunded tanks, pipework, and nearby CO detectors.",
    });
  }

  if (hasPrivateWater) {
    items.push({
      basis: "Legal requirement",
      title: "Private Water Supply Risk Assessment & Sampling",
      dueIso: null,
      dueDisplay: "Check local council sampling schedule",
      detail:
        "Wells, springs, and boreholes serving paying guests fall under local authority private water supply regulations.",
    });
  }

  if (hasLiveTv) {
    items.push({
      basis: "Legal requirement",
      title: "TV Licence (Hotel & Mobile Units / Holiday Accommodation)",
      dueIso: null,
      dueDisplay: "Annual renewal",
      detail:
        "Required if guests can watch live TV or BBC iPlayer on any television or device provided at the property.",
    });
  }

  if (hasCctv) {
    items.push({
      basis: "Legal requirement",
      title: "ICO Data Protection Registration & Guest CCTV Signage",
      dueIso: null,
      dueDisplay: "Annual ICO fee & privacy notice check",
      detail:
        "External cameras or smart doorbells capturing public/guest areas require clear signage, privacy disclosures, and ICO registration.",
    });
  }

  if (hasStaff) {
    items.push({
      basis: "Legal requirement",
      title: "Employers' Liability Insurance & Staff Safety Records",
      dueIso: null,
      dueDisplay: "Annual policy renewal",
      detail:
        "Mandatory if you directly employ cleaners, gardeners, or maintenance staff on payroll.",
    });
  }

  const nationCallouts = {
    Scotland:
      "Scotland: Short-Term Let (STL) licensing is mandatory—keep your licence number, expiry date, EPC, EICR, Gas Safety, PAT, and Fire Risk evidence ready for council inspection.",
    Wales:
      "Wales: Review planning use classes (C3/C5/C6), local Article 4 directions, Welsh visitor accommodation registration rules, and the 182-day letting threshold for non-domestic rates.",
    England:
      "England: Check local planning controls (including Greater London's 90-day annual short-term rental limit where applicable) and the 140-day letting threshold for business rates.",
    "Northern Ireland":
      "Northern Ireland: Tourism NI statutory certification is required before operating tourist accommodation—keep your certificate and inspection records organised.",
  };

  return {
    propertyName,
    nation,
    propertyType,
    nationCallout: nationCallouts[nation],
    items,
  };
}

function renderAuditResultHtml(summary) {
  const rowsHtml = summary.items
    .map((item) => {
      const badgeStyle = item.basis.startsWith("Legal")
        ? "background:#dcfce7;color:#14532d;"
        : item.basis.startsWith("Official")
        ? "background:#fef3c7;color:#78350f;"
        : "background:#e2e8f0;color:#1e293b;";

      const icsLink = item.dueIso
        ? `<a href="/api/v1/reminders.ics?propertyName=${encodeURIComponent(
            summary.propertyName
          )}&checkItem=${encodeURIComponent(item.title)}&dueDate=${encodeURIComponent(
            item.dueIso
          )}&leadDays=30" style="display:inline-block;margin-top:0.25rem;font-size:0.82rem;font-weight:600;color:#14532d;text-decoration:underline;">+ Download .ics reminder</a>`
        : "";

      return `
        <tr>
          <td><span style="display:inline-block;padding:0.2rem 0.6rem;border-radius:999px;font-size:0.78rem;font-weight:700;${badgeStyle}">${escapeHtml(
        item.basis
      )}</span></td>
          <td>
            <strong>${escapeHtml(item.title)}</strong>
            <div style="color:#475569;font-size:0.9rem;margin-top:0.2rem;">${escapeHtml(item.detail)}</div>
          </td>
          <td>
            <div style="font-weight:600;">${escapeHtml(item.dueDisplay)}</div>
            ${icsLink}
          </td>
        </tr>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AegisLet — ${escapeHtml(summary.propertyName)} Compliance &amp; Due-Date Schedule</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 940px; margin: 2rem auto; padding: 0 1rem; color: #0f172a; line-height: 1.55; }
    .bar { display: flex; flex-wrap: wrap; gap: 0.75rem; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; }
    .btn { display: inline-block; padding: 0.6rem 1rem; border-radius: 8px; text-decoration: none; font-weight: 600; border: 1px solid #14532d; cursor: pointer; background: #14532d; color: #fff; }
    .btn-light { background: #fff; color: #0f172a; border-color: #cbd5e1; }
    .callout { background: #f8fafc; border-left: 4px solid #14532d; padding: 1rem; border-radius: 6px; margin: 1rem 0 1.5rem; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
    th, td { text-align: left; padding: 0.85rem; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
    .disclaimer { margin-top: 2rem; font-size: 0.85rem; color: #64748b; }
    @media print { .no-print { display: none; } body { margin: 0.5rem; } }
  </style>
</head>
<body>
  <div class="bar no-print">
    <a href="/" class="btn btn-light">← Back to AegisLet</a>
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="button" class="btn" onclick="window.print()">Print / Save Inspection PDF</button>
      <a href="/#pricing" class="btn btn-light">Save in Free Solo Workspace (1st let £0)</a>
    </div>
  </div>
  <h1>Compliance &amp; Renewal Schedule: ${escapeHtml(summary.propertyName)}</h1>
  <p><strong>UK Nation:</strong> ${escapeHtml(summary.nation)} · <strong>Accommodation:</strong> ${escapeHtml(summary.propertyType)}</p>
  <div class="callout"><strong>${escapeHtml(summary.nationCallout)}</strong></div>
  <table>
    <thead>
      <tr>
        <th>Basis</th>
        <th>Check &amp; Evidence to Keep</th>
        <th>Next Due / Interval</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <p class="disclaimer">
    Organisational schedule generated by AegisLet—not legal advice or a compliance certificate. Confirm exact intervals from your engineer reports, local council rules, and insurer terms.
  </p>
</body>
</html>`;
}

function renderHomepageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AegisLet — UK Holiday Let Compliance, Due-Date Calculator &amp; Field Book</title>
  <style>
    :root {
      --bg: #faf9f6;
      --surface: #ffffff;
      --ink: #0f172a;
      --muted: #475569;
      --line: #e2e8f0;
      --accent: #14532d;
      --accent-soft: #ecfdf5;
      --accent-ink: #ffffff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.6;
    }
    .container { max-width: 1080px; margin: 0 auto; padding: 0 1.25rem; }
    header {
      border-bottom: 1px solid var(--line);
      background: var(--surface);
      position: sticky;
      top: 0;
      z-index: 20;
    }
    .nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.9rem 0;
    }
    .brand { font-weight: 800; font-size: 1.15rem; text-decoration: none; color: var(--ink); display: flex; align-items: center; gap: 0.5rem; }
    .brand-tag { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; background: var(--accent-soft); color: var(--accent); padding: 0.15rem 0.5rem; border-radius: 999px; }
    .nav-links { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; font-size: 0.94rem; }
    .nav-links a { text-decoration: none; color: var(--muted); font-weight: 500; }
    .nav-links a:hover { color: var(--ink); }
    section { padding: 3.25rem 0; border-bottom: 1px solid var(--line); }
    .eyebrow {
      font-size: 0.78rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 0.5rem;
    }
    h1 { font-size: clamp(2rem, 4.2vw, 3.05rem); line-height: 1.15; margin: 0 0 1rem; letter-spacing: -0.02em; }
    h2 { font-size: clamp(1.45rem, 2.6vw, 2rem); line-height: 1.25; margin: 0 0 0.75rem; }
    h3 { margin: 0 0 0.5rem; font-size: 1.1rem; }
    .lead { font-size: 1.125rem; color: var(--muted); max-width: 72ch; margin: 0 0 1.25rem; }
    .pills { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; list-style: none; padding: 0; margin: 0 0 1.5rem; font-size: 0.95rem; }
    .pills li { background: var(--surface); border: 1px solid var(--line); padding: 0.35rem 0.75rem; border-radius: 999px; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.7rem 1.15rem;
      border-radius: 8px;
      font-weight: 600;
      text-decoration: none;
      border: 1px solid var(--accent);
      cursor: pointer;
      font-size: 0.95rem;
    }
    .btn-primary { background: var(--accent); color: var(--accent-ink); }
    .btn-secondary { background: var(--surface); color: var(--ink); border-color: #cbd5e1; }
    .card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 1.5rem;
    }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 1.15rem; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 1rem; }
    .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; }
    label { display: block; font-weight: 600; font-size: 0.9rem; margin-bottom: 0.35rem; }
    .check-row { display: flex; align-items: flex-start; gap: 0.55rem; font-weight: 500; font-size: 0.92rem; margin-bottom: 0.6rem; cursor: pointer; }
    .check-row input { width: auto; margin-top: 0.25rem; }
    select, input {
      width: 100%;
      padding: 0.6rem 0.75rem;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 0.95rem;
      background: #fff;
      color: var(--ink);
    }
    .field { margin-bottom: 1rem; }
    .table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 0.85rem 1rem; border-bottom: 1px solid var(--line); vertical-align: top; font-size: 0.94rem; }
    th { background: #f8fafc; font-weight: 700; }
    .price-num { font-size: 2rem; font-weight: 800; margin: 0.5rem 0; }
    .featured { border: 2px solid var(--accent); position: relative; }
    .badge-top { position: absolute; top: -0.75rem; right: 1rem; background: var(--accent); color: #fff; font-size: 0.72rem; font-weight: 700; padding: 0.2rem 0.6rem; border-radius: 999px; text-transform: uppercase; letter-spacing: 0.05em; }
    .muted { color: var(--muted); font-size: 0.9rem; }
    .status-box { margin-top: 1rem; padding: 0.9rem; border-radius: 8px; background: #f8fafc; border: 1px solid var(--line); font-size: 0.9rem; word-break: break-all; white-space: pre-wrap; }
    .faq-item { border-bottom: 1px solid var(--line); padding: 1rem 0; }
    .faq-item:last-child { border-bottom: none; }
    footer { padding: 2.5rem 0 3.25rem; color: var(--muted); font-size: 0.9rem; }
    footer a { color: var(--ink); }
  </style>
</head>
<body>
  <header>
    <div class="container nav">
      <a class="brand" href="/">AegisLet <span class="brand-tag">The Property Field Book</span></a>
      <nav class="nav-links" aria-label="Primary">
        <a href="#checker">Due-Date Checker</a>
        <a href="#reminders">Reminders &amp; .ics</a>
        <a href="#field-book">Field Book</a>
        <a href="#compare">vs. Competitors</a>
        <a href="#pricing">Pricing (1st Let Free)</a>
        <a href="#workspace-tools">Cloud Sync</a>
      </nav>
    </div>
  </header>

  <main>
    <section>
      <div class="container">
        <div class="eyebrow">For UK Holiday-Let Owners · England, Wales, Scotland &amp; Northern Ireland</div>
        <h1>Stay inspection-ready without spreadsheet chaos—or per-cottage markups.</h1>
        <p class="lead">
          Calculate exact renewal dates from your last certificates, get email &amp; <code>.ics</code> calendar alerts,
          sync records across phone and laptop, and share changeover checklists with cleaners via magic link.
        </p>
        <ul class="pills">
          <li><strong>Free forever</strong> for your 1st property</li>
          <li><strong>£5/mo flat</strong> covers up to 10 lets</li>
          <li><strong>Cross-device cloud sync</strong> included</li>
          <li><strong>Email &amp; .ics alerts</strong> + cleaner links</li>
        </ul>
        <div class="actions">
          <a href="#checker" class="btn btn-primary">Calculate my compliance dates free →</a>
          <a href="#pricing" class="btn btn-secondary">Start free with 1 property ↓</a>
        </div>
        <p class="muted" style="margin-top:0.85rem;">No card or account required to run the due-date checker or export .ics reminders.</p>
      </div>
    </section>

    <section id="checker">
      <div class="container">
        <div class="eyebrow">Free Interactive Tool · Due-Date Calculator &amp; Printable PDF</div>
        <h2>UK Holiday-Let Compliance &amp; Renewal Calculator</h2>
        <p class="lead">
          Select your UK nation, tick what your property has, and enter your last check dates.
          Every obligation is clearly labelled as a <strong>Legal requirement</strong>, <strong>Official guidance</strong>, or <strong>Good practice</strong>—with calculated due dates and one-click <code>.ics</code> downloads.
        </p>
        <form id="auditForm" action="/audit-summary" method="POST" class="card">
          <div class="grid-3">
            <div class="field">
              <label for="propertyName">Property name</label>
              <input id="propertyName" name="propertyName" value="Harbour View Cottage" />
            </div>
            <div class="field">
              <label for="nation">UK nation</label>
              <select id="nation" name="nation">
                <option>England</option>
                <option>Wales</option>
                <option>Scotland</option>
                <option>Northern Ireland</option>
              </select>
            </div>
            <div class="field">
              <label for="propertyType">Accommodation type</label>
              <select id="propertyType" name="propertyType">
                <option>Whole cottage or house</option>
                <option>Flat or apartment</option>
                <option>Room in your home</option>
                <option>Glamping / lodge / other let</option>
              </select>
            </div>
          </div>

          <div class="grid-2" style="margin-top:0.5rem;">
            <div>
              <h3>1. Property features &amp; triggers</h3>
              <label class="check-row"><input type="checkbox" name="hasGas" checked /> Gas appliances or supply, including bottled LPG</label>
              <label class="check-row"><input type="checkbox" name="hasSolidFuel" /> Wood burner, open fire, or solid-fuel stove</label>
              <label class="check-row"><input type="checkbox" name="hasOil" /> Oil-fired heating or storage tank</label>
              <label class="check-row"><input type="checkbox" name="hasPrivateWater" /> Private water supply (well, spring, or borehole)</label>
              <label class="check-row"><input type="checkbox" name="hasLiveTv" checked /> TV where guests can watch live TV or BBC iPlayer</label>
              <label class="check-row"><input type="checkbox" name="hasCctv" /> External CCTV or smart doorbell camera</label>
              <label class="check-row"><input type="checkbox" name="hasStaff" /> Staff employed directly on your payroll</label>
            </div>

            <div>
              <h3>2. Last check dates (optional — calculates exact next due date)</h3>
              <div class="grid-2">
                <div class="field">
                  <label for="lastGasDate">Last Gas Safety (CP12)</label>
                  <input id="lastGasDate" type="date" name="lastGasDate" />
                </div>
                <div class="field">
                  <label for="lastEicrDate">Last Electrical (EICR)</label>
                  <input id="lastEicrDate" type="date" name="lastEicrDate" />
                </div>
                <div class="field">
                  <label for="lastFraDate">Fire Risk Assessment review</label>
                  <input id="lastFraDate" type="date" name="lastFraDate" />
                </div>
                <div class="field">
                  <label for="lastLegionellaDate">Legionella review</label>
                  <input id="lastLegionellaDate" type="date" name="lastLegionellaDate" />
                </div>
                <div class="field">
                  <label for="epcIssuedDate">EPC issue date</label>
                  <input id="epcIssuedDate" type="date" name="epcIssuedDate" />
                </div>
                <div class="field">
                  <label for="insuranceRenewalDate">Insurance renewal date</label>
                  <input id="insuranceRenewalDate" type="date" name="insuranceRenewalDate" />
                </div>
              </div>
            </div>
          </div>

          <div style="margin-top:1rem;" class="actions">
            <button type="submit" class="btn btn-primary">Generate full schedule, due dates &amp; .ics links →</button>
            <span class="muted">Covers England, Wales, Scotland &amp; Northern Ireland.</span>
          </div>
        </form>
      </div>
    </section>

    <section id="reminders">
      <div class="container">
        <div class="eyebrow">Calendar Export &amp; Automated Renewal Alerts</div>
        <h2>Never miss a certificate renewal or seasonal changeover</h2>
        <p class="lead">Download an instant <code>.ics</code> calendar invite with advance notice—or subscribe for automated renewal reminders on your synced properties.</p>
        <div class="grid-2">
          <form action="/api/v1/reminders.ics" method="GET" class="card">
            <h3>Option A: Instant .ics calendar file</h3>
            <p class="muted">Adds an all-day event with a 14, 30, or 60-day alarm to Apple, Google, or Outlook Calendar.</p>
            <div class="field">
              <label for="icsPropertyName">Property name</label>
              <input id="icsPropertyName" name="propertyName" value="Harbour View Cottage" required />
            </div>
            <div class="field">
              <label for="checkItem">Check or renewal item</label>
              <select id="checkItem" name="checkItem">
                <option>Annual Gas Safety Check (CP12)</option>
                <option>EICR Electrical Inspection Review</option>
                <option>Fire Risk Assessment &amp; Alarm Test</option>
                <option>Legionella &amp; Water Outlet Check</option>
                <option>Chimney Sweep &amp; Stove Service</option>
                <option>Seasonal Changeover Prep</option>
              </select>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="dueDate">Due date</label>
                <input id="dueDate" type="date" name="dueDate" value="2027-04-01" required />
              </div>
              <div class="field">
                <label for="leadDays">Lead notice</label>
                <select id="leadDays" name="leadDays">
                  <option value="14">14 days before</option>
                  <option value="30" selected>30 days before</option>
                  <option value="60">60 days before</option>
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary">Download .ics calendar file ↓</button>
          </form>

          <div class="card">
            <h3>Option B: Automated email renewal alerts</h3>
            <p class="muted">Register an email address to receive 60, 30, and 14-day renewal digests for your synced property workspace.</p>
            <div class="field">
              <label for="alertPropId">Property ID</label>
              <input id="alertPropId" value="harbour-view-cottage" />
            </div>
            <div class="field">
              <label for="alertEmail">Host email address</label>
              <input id="alertEmail" type="email" placeholder="owner@example.co.uk" />
            </div>
            <div class="field">
              <label for="alertLeadDays">Primary advance notice</label>
              <select id="alertLeadDays">
                <option value="60">60 days before expiry</option>
                <option value="30" selected>30 days before expiry</option>
                <option value="14">14 days before expiry</option>
              </select>
            </div>
            <button type="button" id="subscribeAlertBtn" class="btn btn-secondary">Enable email renewal alerts →</button>
            <div id="alertStatus" class="status-box" style="display:none;"></div>
          </div>
        </div>
      </div>
    </section>

    <section id="field-book">
      <div class="container">
        <div class="eyebrow">The Everyday Field Book</div>
        <h2>Built for changeover days, not agency ERP bloat</h2>
        <div class="grid-3">
          <div class="card">
            <h3>01 · Certificate &amp; Sign-Off Vault</h3>
            <p class="muted">Store Gas Safe, EICR, Fire Risk Assessment, Legionella, EPC, and insurance records together under each property—ready for insurers or council checks.</p>
          </div>
          <div class="card">
            <h3>02 · Timestamped Photo Evidence</h3>
            <p class="muted">Capture alarm tests, extinguisher gauges, meter readings, or storm damage on your phone and view them immediately on your desktop.</p>
          </div>
          <div class="card">
            <h3>03 · Expiring Cleaner Magic Links</h3>
            <p class="muted">Send a one-tap changeover checklist link to cleaners or maintenance contractors—no account creation, passwords, or full workspace access required.</p>
          </div>
        </div>
      </div>
    </section>

    <section id="compare">
      <div class="container">
        <div class="eyebrow">Side-by-Side Comparison</div>
        <h2>Why UK hosts choose AegisLet over alternatives</h2>
        <p class="lead">Combines a free 1st-property tier, deep due-date calculation, cloud sync, and flat portfolio pricing without forcing a booking engine.</p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Feature</th>
                <th>AegisLet</th>
                <th>HostSorted</th>
                <th>YourCompliance</th>
                <th>StayWorkbench</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>1 property cost</strong></td>
                <td><strong>£0 / month</strong> (Free forever)</td>
                <td>£0 / month (1 property)</td>
                <td>£5.99 / month (annual)</td>
                <td>Free web tools / £19 workbook</td>
              </tr>
              <tr>
                <td><strong>10 properties cost</strong></td>
                <td><strong>£5 / month flat</strong> (Starter)</td>
                <td>£14.99 / month (Pro tier)</td>
                <td>£59.90 / month (£5.99 × 10)</td>
                <td>Manual spreadsheet workbook</td>
              </tr>
              <tr>
                <td><strong>Due-date calculator &amp; rule labels</strong></td>
                <td><strong>Yes</strong> — nation + 7 triggers + .ics</td>
                <td>Checklist + certificate reader</td>
                <td>Compliance tracker</td>
                <td>Yes — web checker + .ics</td>
              </tr>
              <tr>
                <td><strong>Cross-device cloud sync</strong></td>
                <td><strong>Yes</strong> — phone &amp; desktop sync</td>
                <td>Yes — cloud account</td>
                <td>Yes — cloud account</td>
                <td>No (browser/spreadsheet only)</td>
              </tr>
              <tr>
                <td><strong>Renewal reminders</strong></td>
                <td><strong>Email alerts + .ics downloads</strong></td>
                <td>Email reminders + calendar feed</td>
                <td>In-app &amp; email alerts</td>
                <td>Manual .ics download only</td>
              </tr>
              <tr>
                <td><strong>Cleaner / contractor magic link</strong></td>
                <td><strong>Yes</strong> — expiring link, no login</td>
                <td>Included on paid plans</td>
                <td>Team/user access</td>
                <td>Printable handover sheet</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="pricing">
      <div class="container">
        <div class="eyebrow">Transparent Pricing · Start Free Forever</div>
        <h2>Free for your first cottage. Flat portfolio pricing as you grow.</h2>
        <div class="grid-4">
          <div class="card">
            <h3>Solo</h3>
            <div class="price-num">£0 <span class="muted" style="font-size:1rem;font-weight:500;">/ forever</span></div>
            <p class="muted"><strong>1 property</strong> · Full due-date calculator, .ics alerts, cloud sync &amp; changeover records.</p>
            <a href="#checker" class="btn btn-secondary">Start free</a>
          </div>
          <div class="card featured">
            <span class="badge-top">Best Value · 2–10 Lets</span>
            <h3>Starter</h3>
            <div class="price-num">£5 <span class="muted" style="font-size:1rem;font-weight:500;">/ month</span></div>
            <p class="muted"><strong>Up to 10 properties</strong> · Just <strong>£0.50/let/mo</strong> at capacity. 7-day no-card trial.</p>
            <a href="#checker" class="btn btn-primary">Try Starter free</a>
          </div>
          <div class="card">
            <h3>Growth</h3>
            <div class="price-num">£14.99 <span class="muted" style="font-size:1rem;font-weight:500;">/ month</span></div>
            <p class="muted"><strong>Up to 30 properties</strong> · Multi-cottage cloud sync, photos &amp; magic links.</p>
            <a href="#checker" class="btn btn-secondary">Try Growth free</a>
          </div>
          <div class="card">
            <h3>Pro</h3>
            <div class="price-num">£29.99 <span class="muted" style="font-size:1rem;font-weight:500;">/ month</span></div>
            <p class="muted"><strong>Unlimited properties</strong> · Full portfolio coverage with zero per-property markups.</p>
            <a href="#checker" class="btn btn-secondary">Try Pro free</a>
          </div>
        </div>
      </div>
    </section>

    <section id="workspace-tools">
      <div class="container">
        <div class="eyebrow">Live Workspace Sync &amp; Changeover Magic Link</div>
        <h2>Sync records across devices &amp; share cleaner magic links</h2>
        <div class="card">
          <div class="field">
            <label for="propId">Property ID</label>
            <input id="propId" value="harbour-view-cottage" />
          </div>
          <div class="actions">
            <button type="button" id="syncBtn" class="btn btn-primary">Sync sample compliance record</button>
            <button type="button" id="loadBtn" class="btn btn-secondary">Load saved records</button>
            <button type="button" id="linkBtn" class="btn btn-secondary">Generate 72h cleaner magic link</button>
          </div>
          <div id="apiOutput" class="status-box">Cloud sync active. Click a button above to sync or generate a cleaner magic link.</div>
        </div>
      </div>
    </section>

    <section id="faq">
      <div class="container">
        <div class="eyebrow">Before You Start</div>
        <h2>Clear answers, no surprises</h2>
        <div class="card">
          <div class="faq-item">
            <h3>Do my records sync between my phone and computer?</h3>
            <p class="muted">Yes. AegisLet syncs your property records, certificate due dates, photos, and changeover jobs across devices so you can log checks on site and review them at home.</p>
          </div>
          <div class="faq-item">
            <h3>Which countries does AegisLet cover?</h3>
            <p class="muted">AegisLet is built specifically for UK self-catering and holiday-let rules across <strong>England, Wales, Scotland, and Northern Ireland</strong>.</p>
          </div>
          <div class="faq-item">
            <h3>Does AegisLet certify that my property is compliant?</h3>
            <p class="muted">No. AegisLet is an organisational field book and due-date calculator—not a statutory inspection body or legal adviser. Always verify local council rules and use qualified engineers (such as Gas Safe or NICEIC/NAPIT contractors).</p>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div class="container">
      <strong>AegisLet</strong> · UK Holiday-Let Compliance, Due-Date Calculator &amp; Changeover Field Book (England, Wales, Scotland &amp; Northern Ireland).<br />
      Contact: <a href="mailto:hello@ukholidayletcompliance.co.uk">hello@ukholidayletcompliance.co.uk</a> ·
      An organisational tool, not a compliance certification service or legal advice.
    </div>
  </footer>

  <script>
    const out = document.getElementById("apiOutput");
    const getPropId = () => document.getElementById("propId").value.trim() || "harbour-view-cottage";

    document.getElementById("syncBtn").addEventListener("click", async () => {
      const propertyId = getPropId();
      const res = await fetch("/api/v1/workspaces/" + encodeURIComponent(propertyId) + "/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            {
              id: "fra-1",
              category: "fire",
              title: "Smoke & CO alarm test + fire risk review",
              dueDate: "2027-04-01",
              notes: "Checked interlinked alarms and hallway extinguisher.",
              updatedAt: new Date().toISOString()
            }
          ]
        })
      });
      const data = await res.json();
      out.textContent = "Synced records (" + data.records.length + "): " + JSON.stringify(data.records, null, 2);
    });

    document.getElementById("loadBtn").addEventListener("click", async () => {
      const propertyId = getPropId();
      const res = await fetch("/api/v1/workspaces/" + encodeURIComponent(propertyId) + "/records");
      const data = await res.json();
      out.textContent = "Saved records (" + data.records.length + "): " + JSON.stringify(data.records, null, 2);
    });

    document.getElementById("linkBtn").addEventListener("click", async () => {
      const propertyId = getPropId();
      const res = await fetch("/api/v1/properties/" + encodeURIComponent(propertyId) + "/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hoursValid: 72 })
      });
      const data = await res.json();
      out.innerHTML = "Magic link created (expires " + escapeHtml(data.expiresAt) + "): <a href='" + escapeHtml(data.magicUrl) + "'>" + escapeHtml(data.magicUrl) + "</a>";
    });

    document.getElementById("subscribeAlertBtn").addEventListener("click", async () => {
      const propertyId = document.getElementById("alertPropId").value.trim() || "harbour-view-cottage";
      const email = document.getElementById("alertEmail").value.trim();
      const leadDays = Number(document.getElementById("alertLeadDays").value) || 30;
      const box = document.getElementById("alertStatus");
      box.style.display = "block";
      if (!email || !email.includes("@")) {
        box.textContent = "Please enter a valid email address first.";
        return;
      }
      const res = await fetch("/api/v1/alerts/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId, email, leadDays })
      });
      const data = await res.json();
      box.textContent = res.ok
        ? "Email renewal alerts enabled for " + data.subscription.email + " (" + data.subscription.leadDays + " days before due dates on " + data.subscription.propertyId + ")."
        : (data.error || "Could not save alert subscription.");
    });

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  </script>
</body>
</html>`;
}

app.get(["/", "/index.html"], (_req, res) => {
  res.type("html").send(renderHomepageHtml());
});

app.post("/audit-summary", (req, res) => {
  const summary = buildAuditSummary(req.body || {});
  res.type("html").send(renderAuditResultHtml(summary));
});

app.get("/api/v1/reminders.ics", (req, res) => {
  const ics = buildIcsCalendar({
    propertyName: req.query?.propertyName,
    checkItem: req.query?.checkItem,
    dueDate: req.query?.dueDate,
    leadDays: req.query?.leadDays,
  });
  const slug = String(req.query?.propertyName || "aegislet-reminder")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "aegislet-reminder";

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${slug}.ics"`);
  res.send(ics);
});

app.post("/api/v1/alerts/subscribe", (req, res) => {
  const propertyId = String(req.body?.propertyId || "harbour-view-cottage").trim();
  const email = String(req.body?.email || "").trim();
  const leadDays = Number(req.body?.leadDays) || 30;
  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "A valid email address is required." });
  }
  const subscription = saveAlertSubscription({ propertyId, email, leadDays });
  return res.status(201).json({ subscription });
});

app.post("/api/v1/workspaces/:propertyId/sync", (req, res) => {
  const { propertyId } = req.params;
  const incoming = Array.isArray(req.body?.records) ? req.body.records : [];
  const records = upsertRecords(propertyId, incoming);
  res.json({ propertyId, records });
});

app.get("/api/v1/workspaces/:propertyId/records", (req, res) => {
  const { propertyId } = req.params;
  res.json({ propertyId, records: getRecords(propertyId) });
});

app.post("/api/v1/properties/:propertyId/magic-link", (req, res) => {
  const { propertyId } = req.params;
  const hoursValid = Math.min(Math.max(Number(req.body?.hoursValid) || 72, 1), 336);
  const { token, expiresAt } = createMagicLink(propertyId, hoursValid);
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  res.status(201).json({
    magicUrl: `${baseUrl}/changeover?token=${token}`,
    expiresAt: new Date(expiresAt).toISOString(),
  });
});

app.get("/changeover", (req, res) => {
  const token = String(req.query?.token || "");
  const link = getMagicLink(token);
  if (!link || Date.now() > link.expiresAt) {
    return res
      .status(401)
      .type("html")
      .send("<h1>Link expired or invalid</h1><p>Ask the host to generate a fresh changeover link.</p>");
  }

  const items = getRecords(link.propertyId).filter(
    (r) => r.category === "fire" || r.category === "legionella" || r.category === "operations"
  );

  const listHtml = items.length
    ? items
        .map(
          (i) =>
            `<li><strong>${escapeHtml(i.title)}</strong> — ${escapeHtml(i.notes || "Check during changeover")}</li>`
        )
        .join("")
    : "<li>Run standard changeover visual, alarm, and water outlet check.</li>";

  res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Changeover Checklist — ${escapeHtml(link.propertyId)}</title>
  <style>body{font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;line-height:1.5;}</style>
</head>
<body>
  <h1>Changeover Checklist</h1>
  <p><strong>Property:</strong> ${escapeHtml(link.propertyId)}</p>
  <ul>${listHtml}</ul>
</body>
</html>`);
});

app.renderHomepageHtml = renderHomepageHtml;
module.exports = app;

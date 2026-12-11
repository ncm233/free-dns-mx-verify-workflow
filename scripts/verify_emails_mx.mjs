import fs from "node:fs/promises";
import path from "node:path";
import dns from "node:dns/promises";

const args = process.argv.slice(2);
const getArg = (name, fallback = "") => {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const inputPath = getArg("input");
if (!inputPath) {
  console.error("Usage: node scripts/verify_emails_mx.mjs --input=<file.csv|json|txt> [--out-dir=outputs/mx-verify] [--concurrency=15] [--timeout=3500] [--limit=0]");
  process.exit(1);
}

const outDir = path.resolve(getArg("out-dir", "E:/creamate/scrawpper/outputs/mx-verify"));
const concurrency = Math.max(1, Number(getArg("concurrency", "15")));
const timeoutMs = Math.max(500, Number(getArg("timeout", "3500")));
const limit = Number(getArg("limit", "0"));

await fs.mkdir(outDir, { recursive: true });

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

function parseCsvLine(line) {
  const res = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === "," && !inQ) { res.push(cur); cur = ""; }
    else cur += ch;
  }
  res.push(cur);
  return res;
}

async function loadEmails(file) {
  const abs = path.resolve(file);
  const raw = (await fs.readFile(abs, "utf8")).replace(/^\uFEFF/, "");
  const ext = path.extname(abs).toLowerCase();
  const seen = new Set();
  const rows = [];

  if (ext === ".json") {
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : data.leads || data.rows || data.items || [];
    for (const item of list) {
      const email = String(typeof item === "string" ? item : item.email || item.lead_email || item.recipient_email || "").trim().toLowerCase();
      if (email && !seen.has(email)) {
        seen.add(email);
        rows.push(typeof item === "string" ? { email } : { ...item, email });
      }
    }
  } else if (ext === ".csv") {
    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return rows;
    const headers = parseCsvLine(lines[0]).map((h) => h.trim());
    const emailIdx = headers.findIndex((h) => /^(email|lead_email|recipient_email|联系邮箱|邮箱)$/i.test(h));
    const idx = emailIdx >= 0 ? emailIdx : 0;
    for (const line of lines.slice(1)) {
      const cols = parseCsvLine(line);
      const email = String(cols[idx] || "").trim().toLowerCase();
      if (email && !seen.has(email)) {
        seen.add(email);
        const obj = { email };
        headers.forEach((h, i) => { if (h) obj[h] = cols[i] ?? ""; });
        rows.push(obj);
      }
    }
  } else {
    for (const line of raw.split(/\r?\n/)) {
      const email = line.trim().toLowerCase();
      if (email && !seen.has(email)) {
        seen.add(email);
        rows.push({ email });
      }
    }
  }
  return limit > 0 ? rows.slice(0, limit) : rows;
}

const mxCache = new Map();
async function checkDomainMx(domain) {
  if (mxCache.has(domain)) return mxCache.get(domain);
  let result;
  try {
    const records = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, rej) => setTimeout(() => rej(new Error("mx_timeout")), timeoutMs)),
    ]);
    if (!Array.isArray(records) || records.length === 0) {
      result = { ok: false, reason: "no_mx_record", mx: "" };
    } else {
      const sorted = [...records].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
      const top = String(sorted[0]?.exchange || "").trim();
      if (!top) {
        result = { ok: false, reason: "null_mx", mx: "" };
      } else {
        result = { ok: true, reason: "valid_mx", mx: top };
      }
    }
  } catch (err) {
    const code = err?.code || err?.message || "dns_error";
    const reason = code === "mx_timeout" ? "mx_timeout" : ["ENOTFOUND", "ENODATA"].includes(code) ? "no_mx_record" : `dns_${code}`;
    result = { ok: false, reason, mx: "" };
  }
  mxCache.set(domain, result);
  return result;
}

async function verifyRow(row) {
  const email = row.email;
  if (!EMAIL_RE.test(email)) {
    return { ...row, mx_valid: false, mx_reason: "invalid_syntax", mx_host: "" };
  }
  const domain = email.split("@")[1];
  const res = await checkDomainMx(domain);
  return { ...row, mx_valid: res.ok, mx_reason: res.reason, mx_host: res.mx };
}

const inputRows = await loadEmails(inputPath);
const results = new Array(inputRows.length);
let cursor = 0;

async function worker() {
  while (true) {
    const i = cursor++;
    if (i >= inputRows.length) break;
    results[i] = await verifyRow(inputRows[i]);
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, inputRows.length)) }, worker));

const valid = results.filter((r) => r.mx_valid);
const invalid = results.filter((r) => !r.mx_valid);
const reasonBreakdown = {};
for (const r of invalid) {
  reasonBreakdown[r.mx_reason] = (reasonBreakdown[r.mx_reason] || 0) + 1;
}

const baseName = path.basename(inputPath, path.extname(inputPath));
const validCsvPath = path.join(outDir, `${baseName}_mx_valid.csv`);
const invalidCsvPath = path.join(outDir, `${baseName}_mx_invalid.csv`);
const validJsonPath = path.join(outDir, `${baseName}_mx_valid.json`);
const summaryPath = path.join(outDir, `${baseName}_mx_summary.json`);

const toCsv = (items) => {
  const lines = ["email,mx_valid,mx_reason,mx_host"];
  for (const r of items) {
    lines.push([r.email, r.mx_valid, r.mx_reason, r.mx_host].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
  }
  return "\uFEFF" + lines.join("\n") + "\n";
};

await fs.writeFile(validCsvPath, toCsv(valid), "utf8");
await fs.writeFile(invalidCsvPath, toCsv(invalid), "utf8");
await fs.writeFile(validJsonPath, JSON.stringify({ generatedAt: new Date().toISOString(), total: valid.length, leads: valid }, null, 2) + "\n", "utf8");

const summary = {
  generatedAt: new Date().toISOString(),
  inputPath: path.resolve(inputPath),
  totalChecked: results.length,
  uniqueDomainsChecked: mxCache.size,
  validCount: valid.length,
  invalidCount: invalid.length,
  passRate: results.length ? `${((valid.length / results.length) * 100).toFixed(2)}%` : "0%",
  invalidReasonBreakdown: reasonBreakdown,
  outputs: { validCsvPath, invalidCsvPath, validJsonPath, summaryPath },
};
await fs.writeFile(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
console.log(JSON.stringify(summary, null, 2));

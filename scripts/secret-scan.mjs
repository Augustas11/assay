#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const RULES = [
  { name: "Anthropic / OpenAI key", re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z\-_]{30,}\b/g },
  { name: "PEM private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g },
  {
    name: "Private / CGNAT IPv4",
    re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/g,
  },
  { name: "Tailscale hostname", re: /\b[a-zA-Z0-9-]+\.ts\.net\b/g },
  { name: "Local user home path", re: /(?:\/Users\/|\/home\/|C:\\Users\\)[A-Za-z0-9._-]+(?:\/|\\)/g },
];

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "out",
  "cache",
  "broadcast",
  ".venv",
  "__pycache__",
  ".pytest_cache",
]);
const IGNORE_REL_PATHS = new Set(["scripts/secret-scan.mjs", "pnpm-lock.yaml"]);
const BINARY_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff2", ".ttf"]);

function isSkippedFile(relPath) {
  if (IGNORE_REL_PATHS.has(relPath)) return true;
  const dotIdx = relPath.lastIndexOf(".");
  if (dotIdx !== -1 && BINARY_EXTS.has(relPath.slice(dotIdx).toLowerCase())) {
    return true;
  }
  return false;
}

function walk(dir, prefix = "", out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, rel, out);
    else if (!isSkippedFile(rel) && st.size < 1_000_000) {
      out.push(rel);
    }
  }
  return out;
}

let files = [];
try {
  const listed = execSync("git ls-files --cached --others --exclude-standard", {
    encoding: "utf8",
  }).trim();
  files = listed ? listed.split("\n").filter((f) => !isSkippedFile(f)) : walk(process.cwd());
} catch {
  files = walk(process.cwd());
}

const hits = [];
for (const file of files) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const lines = text.split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      if (rule.re.test(line)) {
        hits.push({ file, line: idx + 1, rule: rule.name });
      }
    }
  }
}

if (hits.length > 0) {
  console.error("SECRET SCAN FAILED:");
  for (const h of hits) {
    console.error(` - ${h.file}:${h.line} [${h.rule}]`);
  }
  process.exit(1);
}

console.log(`secret:scan OK (${files.length} files inspected, 0 hits)`);

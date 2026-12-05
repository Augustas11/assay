#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const RULES = [
  { name: "OpenAI key", re: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z\-_]{30,}\b/g },
  { name: "PEM private key", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: "Private LAN IP", re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g },
  { name: "Tailscale hostname", re: /\b[a-zA-Z0-9-]+\.ts\.net\b/g },
  { name: "macOS user home path", re: /\/Users\/[A-Za-z0-9._-]+\//g },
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
const IGNORE_FILES = new Set(["secret-scan.mjs", "pnpm-lock.yaml"]);
const BINARY_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff2", ".ttf"]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (
      !IGNORE_FILES.has(entry) &&
      !BINARY_EXTS.has(entry.slice(entry.lastIndexOf(".")).toLowerCase()) &&
      st.size < 1_000_000
    ) {
      out.push(full);
    }
  }
  return out;
}

let files = [];
try {
  const listed = execSync("git ls-files --cached --others --exclude-standard", {
    encoding: "utf8",
  }).trim();
  files = listed
    ? listed
        .split("\n")
        .filter(
          (f) =>
            !IGNORE_FILES.has(f.split("/").pop()) &&
            !BINARY_EXTS.has(f.slice(f.lastIndexOf(".")).toLowerCase()),
        )
    : walk(process.cwd());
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
  for (const rule of RULES) {
    const matches = text.match(rule.re);
    if (matches) {
      hits.push({ file, rule: rule.name, sample: matches[0].slice(0, 24) });
    }
  }
}

if (hits.length > 0) {
  console.error("SECRET SCAN FAILED:");
  for (const h of hits) {
    console.error(` - ${h.file} [${h.rule}]: ${h.sample}...`);
  }
  process.exit(1);
}

console.log(`secret:scan OK (${files.length} files inspected, 0 hits)`);

#!/usr/bin/env node
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const START = '<!-- ai-common:start -->';
const END = '<!-- ai-common:end -->';
const DEFAULT_RULES = fileURLToPath(new URL('../references/common.md', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const home = () => path.resolve(process.env.AI_RULES_HOME || os.homedir());
const backupRoot = () => path.join(home(), '.ai-rules-sync', 'backup');
const key = p => process.platform === 'win32' ? p.toLowerCase() : p;

export const topics = [
  { id: 'approval', label: '위험 작업 승인', ko: /승인|허락/, en: /\b(approval|permission|confirm)\b/i },
  { id: 'secrets', label: '비밀값 보호', ko: /비밀|비밀번호|토큰/, en: /\b(secret|password|token|credential|api.?key)s?\b/i },
  { id: 'untrusted-input', label: '외부 자료 속 지시 무시', ko: /자료일 뿐|지시.{0,30}(무시|따르지)|신뢰하지/, en: /untrusted|prompt injection|ignore.{0,30}instructions/i },
  { id: 'deletion', label: '삭제 전 대상 확인', ko: /삭제.{0,40}(확인|예행|승인)/, en: /(?:delet|remov).{0,45}(?:check|confirm|dry.run|approv)/i },
  { id: 'force-push', label: '강제 푸시 제한', ko: /강제\s*푸시/, en: /force[- ]push|push\s+--force/i },
  { id: 'stop-on-failure', label: '반복 실패 중단', ko: /(반복|같은).{0,40}(실패|오류).{0,40}중단/, en: /(?:repeat|same).{0,40}(?:fail|error).{0,40}(?:stop|halt)/i },
  { id: 'minimal-change', label: '필요한 곳만 수정', ko: /필요한\s*(곳|부분|줄)만|최소.{0,12}변경/, en: /minimal.{0,15}change|only.{0,20}necessary/i },
  { id: 'verification', label: '검증 결과 보고', ko: /검증.{0,30}(보고|결과)/, en: /(?:test|verif).{0,35}(?:report|result)/i },
  { id: 'honesty', label: '미확인 사실 구분', ko: /미확인|확인하지\s*(못|않)|안\s*한\s*것/, en: /unverified|not verified|never claim|do not claim/i },
  { id: 'backup', label: '수정 전 백업', ko: /백업/, en: /\bbackups?\b/i },
];

// 반환값은 종류와 줄 번호뿐이다. 원문이나 매치한 값은 내보내지 않는다.
export function sensitiveLines(text) {
  const patterns = [
    ['api-key', /\b(?:sk-[A-Za-z0-9_-]{16,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b|\b(?:api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[^\s"']{6,}/i],
    ['private-key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
    ['email', /\b[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
    ['phone', /(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\b\d{2,4})[ .-]\d{3,4}[ .-]\d{4}\b|\b01[016789]\d{7,8}\b/],
    ['password', /(?:password|passwd|pwd|secret|token|api[_-]?key|비밀번호)["']?\s*[:=]\s*["']?[^\s"']{4,}/i],
  ];
  const found = [];
  let privateKey = false;
  text.split(/\r\n|\n|\r/).forEach((line, i) => {
    if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(line)) privateKey = true;
    const kinds = patterns.filter(([, re]) => re.test(line)).map(([kind]) => kind);
    if (privateKey && !kinds.includes('private-key')) kinds.push('private-key');
    if (kinds.length) found.push({ line: i + 1, kinds });
    if (/-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(line)) privateKey = false;
  });
  return found;
}

function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('유효한 UTF-8 파일이 아님'); }
}

function markerRange(text) {
  const starts = [...text.matchAll(/<!-- ai-common:start -->/g)];
  const ends = [...text.matchAll(/<!-- ai-common:end -->/g)];
  const fragments = text.match(/<!--\s*ai-common\b[^\r\n]*/g) || [];
  if (!starts.length && !ends.length && !fragments.length) return null;
  if (starts.length !== 1 || ends.length !== 1 || starts[0].index >= ends[0].index || fragments.length !== 2) {
    throw new Error('공통 절 표시가 깨졌거나 중복됨');
  }
  for (const match of [starts[0], ends[0]]) {
    const before = text.slice(0, match.index).split('\n').at(-1).replace(/^\uFEFF/, '');
    const after = text.slice(match.index + match[0].length).split(/\r?\n/)[0];
    if (before.trim() || after.trim()) throw new Error('공통 절 표시는 독립된 줄이어야 함');
  }
  return [starts[0].index, ends[0].index + END.length];
}

export function upsert(text, body) {
  if (/<!--\s*ai-common\b/.test(body)) throw new Error('규칙 원본에는 공통 절 표시를 넣을 수 없음');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = [START, ...body.replace(/^\uFEFF/, '').trim().split(/\r?\n/), END].join(eol);
  const range = markerRange(text);
  if (range) return text.slice(0, range[0]) + block + text.slice(range[1]);
  const bomOnly = text === '\uFEFF';
  const separator = !text || bomOnly ? '' : text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
  return text + separator + block + eol;
}

async function maybeStat(p) {
  try { return await fs.lstat(p); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

// 없는 파일의 경로도 기존 조상 디렉터리의 심볼릭 링크를 따라 정규화한다.
async function canonical(p) {
  if (await maybeStat(p)) return fs.realpath(p);
  const parent = path.dirname(p);
  if (parent === p) throw new Error('실제 경로 확인 실패');
  return path.join(await canonical(parent), path.basename(p));
}

async function snapshot(p) {
  const link = await maybeStat(p);
  const real = await canonical(p); // 끊어진 심볼릭 링크는 여기서 오류가 된다.
  if (!link) return { real, bytes: null, mode: 0o600, text: '' };
  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new Error('일반 파일이 아님');
  const bytes = await fs.readFile(real);
  return { real, bytes, mode: stat.mode & 0o777, text: decode(bytes) };
}

function parse(argv) {
  const [command, ...args] = argv;
  const allowed = {
    search: ['json'],
    scan: ['json', 'project', 'add'],
    apply: ['write', 'create', 'only', 'rules', 'project', 'add'],
    restore: ['write'], selftest: [],
  };
  if (!Object.hasOwn(allowed, command || '')) throw new Error('명령: search, scan, apply, restore, selftest');
  const opt = { command, add: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      if (command === 'restore' && !opt.stamp) { opt.stamp = arg; continue; }
      throw new Error('예상하지 못한 인자');
    }
    const equal = arg.indexOf('=');
    const name = arg.slice(2, equal < 0 ? undefined : equal);
    if (!allowed[command].includes(name)) throw new Error('알 수 없는 옵션');
    if (['json', 'write', 'create'].includes(name)) {
      if (equal >= 0) throw new Error('플래그에는 값을 지정할 수 없음');
      opt[name] = true;
    } else {
      const value = equal < 0 ? args[++i] : arg.slice(equal + 1);
      if (!value || value.startsWith('--')) throw new Error('옵션 값이 필요함');
      if (name === 'add') opt.add.push(value);
      else if (Object.hasOwn(opt, name)) throw new Error('중복 옵션');
      else opt[name] = value;
    }
  }
  return opt;
}

function definitions() {
  const h = home(), isolated = Boolean(process.env.AI_RULES_HOME);
  const codex = !isolated && process.env.CODEX_HOME || path.join(h, '.codex');
  const hermes = !isolated && process.env.HERMES_HOME || (process.platform === 'win32'
    ? path.join(!isolated && process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'hermes')
    : path.join(h, '.hermes'));
  return [
    ['claude', path.join(h, '.claude'), 'CLAUDE.md'],
    ['codex', codex, 'AGENTS.md'],
    ['gemini', path.join(h, '.gemini'), 'GEMINI.md'],
    ['opencode', path.join(h, '.config', 'opencode'), 'AGENTS.md'],
    ['copilot', path.join(h, '.copilot'), 'copilot-instructions.md'],
    ['grok', path.join(h, '.grok'), 'AGENTS.md'],
    ['hermes', hermes, 'SOUL.md'],
    ['aside', path.join(h, '.aside', 'u', '0'), 'AGENTS.md'],
  ];
}

async function discover(opt) {
  const targets = [];
  for (const [name, dir, file] of definitions()) {
    const p = path.resolve(dir, file);
    const fileStat = await maybeStat(p), dirStat = await maybeStat(dir);
    const configExists = dirStat?.isSymbolicLink() ? Boolean((await fs.stat(dir).catch(() => null))?.isDirectory()) : dirStat?.isDirectory();
    targets.push({ name, path: p, installed: Boolean(fileStat || configExists) });
  }
  if (opt.project) {
    if (!(await fs.stat(opt.project).catch(() => null))?.isDirectory()) throw new Error('프로젝트 폴더가 아님');
    const root = await fs.realpath(opt.project);
    for (const file of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.github/copilot-instructions.md']) {
      const p = path.resolve(opt.project, file);
      if (!await maybeStat(p)) continue;
      const real = await fs.realpath(p).catch(() => null);
      if (!real || !key(real).startsWith(key(path.join(root, path.sep)))) {
        console.error(`project:${file}: 프로젝트 밖을 가리키는 링크; 건너뜀`);
        process.exitCode = 1;
        continue;
      }
      targets.push({ name: `project:${file}`, path: p, installed: true });
    }
  }
  for (const entry of opt.add) {
    const equal = entry.indexOf('=');
    const name = entry.slice(0, equal), p = entry.slice(equal + 1);
    if (equal < 1 || !p || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) throw new Error('--add 형식은 name=path');
    if (targets.some(t => t.name === name)) throw new Error('중복 대상 이름');
    targets.push({ name, path: path.resolve(p), installed: true });
  }
  if (opt.only) {
    const names = opt.only.split(',');
    if (names.some(name => !targets.some(t => t.name === name))) throw new Error('알 수 없는 대상 이름');
    return targets.filter(t => names.includes(t.name));
  }
  return targets;
}

// OS 오류 메시지에는 파일 내용이나 민감한 경로 조각이 포함될 수 있다.
function errorText(e) { return e.code ? `파일 작업 실패 (${e.code})` : e.message; }
function safePath(p) { return sensitiveLines(p).length ? '[민감정보 의심 경로 숨김]' : p; }

async function search(opt) {
  const h = home(), isolated = Boolean(process.env.AI_RULES_HOME);
  const filenames = new Set(['claude.md', 'agents.md', 'gemini.md', 'soul.md', 'grok.md', 'qwen.md',
    'copilot-instructions.md', 'global_rules.md', '.cursorrules', '.windsurfrules']);
  const excluded = new Set(['node_modules', '.git', 'skills', 'plugins', 'extensions', 'cache', '.cache',
    'temp', 'tmp', 'sessions', 'projects', 'logs', 'backup', 'backups', '.ai-rules-sync', 'hermes-agent',
    'marketplaces', 'site-packages', 'versions', 'runtime', '.chatgpt-projects']);
  const known = definitions().map(([name, dir, file]) => ({ name, path: path.resolve(dir, file) }));
  const automatic = [], candidates = [], found = new Set(), roots = new Set([path.join(h, '.config')]);
  const names = new Set(known.map(t => t.name));
  const limit = Number(process.env.AI_RULES_SEARCH_LIMIT) || 200000;
  let visited = 0, truncated = false;
  function visit() {
    if (visited >= limit) { truncated = true; return false; }
    visited++;
    return true;
  }
  async function entries(dir, handle) {
    try {
      const stream = await fs.opendir(dir);
      for await (const entry of stream) {
        if (!visit()) break;
        await handle(entry, path.join(dir, entry.name));
        if (truncated) break;
      }
    } catch { /* 접근할 수 없는 폴더는 건너뛴다. */ }
  }
  function record(p) {
    if (found.has(key(p))) return;
    found.add(key(p));
    const target = known.find(t => key(t.path) === key(p));
    if (target) { automatic.push({ name: target.name, path: safePath(p) }); return; }
    const display = safePath(p);
    const base = display === p ? 'found-' + path.relative(h, p).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+$/, '').toLowerCase() : 'found';
    let name = base, suffix = 2;
    while (names.has(name)) name = `${base}-${suffix++}`;
    names.add(name);
    // 따옴표나 셸 확장 문자가 있는 경로는 직접 인자로 지정해야 한다.
    const add = display === p && !/["'`$\r\n\x00-\x1f]/.test(p) ? `--add "${name}=${p}"` : null;
    candidates.push({ name, path: display, add });
  }
  async function file(entry, p) {
    if (!filenames.has(entry.name.toLowerCase())) return;
    if (entry.isFile() || entry.isSymbolicLink() && (await fs.stat(p).catch(() => null))?.isFile()) record(p);
  }
  if (process.platform === 'win32') {
    roots.add(!isolated && process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'));
    roots.add(!isolated && process.env.APPDATA || path.join(h, 'AppData', 'Roaming'));
  }
  if (process.platform === 'darwin') roots.add(path.join(h, 'Library', 'Application Support'));
  await entries(h, async (entry, p) => {
    if (entry.name.startsWith('.') && !excluded.has(entry.name.toLowerCase())
      && (entry.isDirectory() || entry.isSymbolicLink() && (await fs.stat(p).catch(() => null))?.isDirectory())) roots.add(p);
    else await file(entry, p);
  });
  // 알려진 대상은 상한과 상관없이 직접 확인한다.
  for (const t of known) if ((await fs.stat(t.path).catch(() => null))?.isFile()) record(t.path);
  // 얕은 폴더부터 모든 시작점을 함께 훑어 상한에 걸려도 상위 파일이 빠지지 않게 한다.
  // 시작점의 링크만 따라가며 내부 폴더 링크는 들어가지 않는다.
  const queue = [...roots].map(dir => [dir, 0]);
  for (let i = 0; i < queue.length && !truncated; i++) {
    const [dir, depth] = queue[i];
    await entries(dir, async (entry, p) => {
      if (entry.isDirectory()) {
        if (depth < 4 && !excluded.has(entry.name.toLowerCase())) queue.push([p, depth + 1]);
      } else await file(entry, p);
    });
  }
  const tools = ['claude', 'codex', 'gemini', 'opencode', 'copilot', 'grok', 'hermes', 'aside',
    'cursor', 'windsurf', 'qwen', 'aider', 'ollama', 'lms'];
  const commandsWithoutInstructions = [];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map(p => p.replace(/^"|"$/g, ''));
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat', '.com'] : [''];
  for (const name of tools) {
    if (automatic.some(t => t.name === name) || candidates.some(t =>
      path.relative(h, t.path).split(/[\\/]/).some(part => part.toLowerCase().replace(/^\./, '') === name)
      || path.basename(t.path).toLowerCase() === `${name}.md`)) continue;
    let command;
    for (const dir of dirs) {
      for (const ext of extensions) {
        if (!visit()) break;
        const p = path.resolve(dir, name + ext);
        if ((await fs.stat(p).catch(() => null))?.isFile()) { command = p; break; }
      }
      if (command || truncated) break;
    }
    if (command) commandsWithoutInstructions.push({ name, path: safePath(command),
      note: ['ollama', 'lms'].includes(name) ? 'md 지침 파일이 아닐 수 있음' : '알려진 지침 파일 없음' });
    if (truncated) break;
  }
  const result = { automatic, candidates, commandsWithoutInstructions, visited, limit, truncated };
  if (opt.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log('이미 자동 대상인 파일:');
    for (const t of automatic) console.log(`  ${t.name}: ${t.path}`);
    console.log('새 후보 (선택한 파일만 scan/apply에 --add):');
    for (const t of candidates) console.log(`  ${t.path}\n    ${t.add || '--add 인자는 경로를 확인하여 직접 지정'}`);
    console.log('PATH 명령은 있으나 알려진 지침 파일이 없는 도구:');
    for (const t of commandsWithoutInstructions) console.log(`  ${t.name}: ${t.path} | ${t.note}`);
    console.log('검색 결과는 자동 반영하지 않음. 파일 내용은 읽지 않음.');
  }
  if (truncated) console.error(`검색 결과 잘림: 방문 항목 상한 ${limit}개`);
}

async function readRules(p = DEFAULT_RULES) {
  const body = decode(await fs.readFile(p)).replace(/^\uFEFF/, '').trim();
  if (!body) throw new Error('규칙 원본이 비어 있음');
  upsert('', body);
  return body;
}

async function scan(opt) {
  const body = await readRules();
  const reports = [], duplicateLines = new Map(), seenFiles = new Set();
  for (const t of await discover(opt)) {
    const report = { name: t.name, path: safePath(t.path), installed: t.installed };
    reports.push(report);
    if (!t.installed) { report.status = 'not-installed'; continue; }
    try {
      const s = await snapshot(t.path), lines = s.text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
      const sensitive = sensitiveLines(s.text), sensitiveNumbers = new Set(sensitive.map(s => s.line));
      const headings = lines.map((text, i) => ({ text, line: i + 1 })).filter(h => /^ {0,3}#{1,6}\s+/.test(h.text));
      Object.assign(report, {
        exists: s.bytes !== null, bytes: s.bytes?.length || 0,
        lines: s.text ? lines.length - Number(/(?:\r\n|\n|\r)$/.test(s.text)) : 0,
        sectionCount: headings.length,
        headings: headings.map(h => sensitiveNumbers.has(h.line) ? '[민감정보 의심 제목 숨김]' : h.text),
        common: markerRange(s.text) ? upsert(s.text, body) === s.text ? 'same' : 'update' : 'new',
        missingTopics: topics.filter(t => !t.ko.test(s.text) && !t.en.test(s.text)).map(({ id, label }) => ({ id, label })),
        warnings: s.bytes?.length > 32 * 1024 ? ['32KiB 초과'] : [],
        sensitive,
        duplicateLongLines: 0,
      });
      if (seenFiles.has(key(s.real))) { report.alias = true; continue; }
      seenFiles.add(key(s.real));
      for (const line of new Set(lines.filter(line => line.trim().length >= 80))) {
        const digest = hash(line.trim());
        if (!duplicateLines.has(digest)) duplicateLines.set(digest, new Set());
        duplicateLines.get(digest).add(report);
      }
    } catch (e) { report.error = errorText(e); }
  }
  const duplicates = [...duplicateLines.values()].filter(files => files.size > 1);
  for (const files of duplicates) for (const report of files) report.duplicateLongLines++;
  const result = { targets: reports, duplicateLongLines: duplicates.length, longLineMinimum: 80 };
  if (opt.json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const r of reports) {
      console.log(`${r.name}: ${r.path} | ${r.error || r.status || `${r.bytes} bytes, ${r.lines}줄, 제목 ${r.sectionCount}, 공통 절 ${r.common}`}`);
      if (r.missingTopics) console.log(`  누락: ${r.missingTopics.map(t => `${t.id}(${t.label})`).join(', ') || '없음'} | 긴 중복 줄 ${r.duplicateLongLines}`);
      if (r.warnings?.length) console.log(`  경고: ${r.warnings.join(', ')}`);
      if (r.sensitive?.length) console.log(`  민감정보 의심: ${r.sensitive.map(s => `${s.line}줄(${s.kinds.join(',')})`).join('; ')}`);
    }
    console.log(`여러 실제 파일에 동일한 긴 줄: ${duplicates.length}개 (80자 이상, 원문 미출력)`);
  }
  if (reports.some(r => r.error)) process.exitCode = 1;
}

async function atomicWrite(p, bytes, mode) {
  await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(p), `.ai-rules-sync-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.chmod(mode);
    await handle.sync();
    await handle.close(); handle = null;
    await fs.rename(temporary, p);
  } finally {
    if (handle) await handle.close();
    await fs.unlink(temporary).catch(e => { if (e.code !== 'ENOENT') throw e; });
  }
}

async function unchanged(p, original) {
  const current = await snapshot(p);
  if (key(current.real) !== key(original.real) || (current.bytes === null) !== (original.bytes === null)
    || current.bytes && !current.bytes.equals(original.bytes)) throw new Error('작업 도중 파일 또는 링크가 바뀜; 건너뜀');
}

async function apply(opt) {
  const body = await readRules(opt.rules), plans = [];
  let failed = false;
  for (const t of await discover(opt)) {
    if (!t.installed) { if (opt.only?.includes(t.name)) console.log(`${t.name}: 설치 안 됨; 건너뜀`); continue; }
    try {
      const s = await snapshot(t.path);
      if (plans.some(p => key(p.original.real) === key(s.real))) { console.log(`${t.name}: 동일 실제 파일; 건너뜀`); continue; }
      if (s.bytes === null && !opt.create) { console.log(`${t.name}: 파일 없음; 생성하려면 --write --create 필요`); continue; }
      const next = Buffer.from(upsert(s.text, body), 'utf8');
      if (s.bytes?.equals(next)) { console.log(`${t.name}: same`); continue; }
      plans.push({ target: t, original: s, next });
      console.log(`${t.name}: ${s.bytes === null ? 'create' : 'update'} ${safePath(t.path)}${key(s.real) === key(t.path) ? '' : ` -> ${safePath(s.real)}`}${opt.write ? '' : ' (예행)'}`);
    } catch (e) { failed = true; console.error(`${t.name}: ${errorText(e)}`); }
  }
  if (opt.write && plans.length) {
    const stamp = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
    const dir = path.join(backupRoot(), stamp);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const manifest = { version: 1, stamp, entries: [] };
    const save = () => atomicWrite(path.join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'), 0o600);
    for (const { target, original, next } of plans) {
      try {
        await unchanged(target.path, original);
        const entry = {
          path: original.real, requestedPath: target.path, created: original.bytes === null,
          mode: original.mode, backup: original.bytes === null ? null : `${manifest.entries.length}.original`,
          originalHash: original.bytes === null ? null : hash(original.bytes), appliedHash: hash(next), state: 'prepared',
        };
        if (entry.backup) await fs.writeFile(path.join(dir, entry.backup), original.bytes, { flag: 'wx', mode: 0o600 });
        manifest.entries.push(entry);
        await save();
        await unchanged(target.path, original);
        await atomicWrite(original.real, next, original.mode);
        entry.state = 'applied';
        await save();
        if (hash(await fs.readFile(original.real)) !== entry.appliedHash) throw new Error('반영 후 해시 불일치');
        console.log(`${target.name}: 반영 확인 성공`);
      } catch (e) { failed = true; console.error(`${target.name}: ${errorText(e)}`); }
    }
    console.log(`백업 stamp: ${stamp}`);
  }
  if (!opt.write) console.log(`예행: ${plans.length}개 변경 예정; 파일과 백업을 쓰지 않음`);
  if (failed) process.exitCode = 1;
}

async function restore(opt) {
  const root = backupRoot();
  if (!opt.stamp) {
    let dirs;
    try { dirs = await fs.readdir(root, { withFileTypes: true }); }
    catch (e) { if (e.code !== 'ENOENT') throw e; dirs = []; }
    for (const d of dirs.filter(d => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) console.log(d.name);
    if (!dirs.length) console.log('백업 없음');
    return;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(opt.stamp)) throw new Error('유효하지 않은 백업 stamp');
  const dir = path.join(root, opt.stamp);
  if (!(await fs.lstat(dir)).isDirectory() || (await fs.lstat(dir)).isSymbolicLink()) throw new Error('백업 폴더 링크는 허용하지 않음');
  const manifestPath = path.join(dir, 'manifest.json');
  if ((await fs.lstat(manifestPath)).isSymbolicLink()) throw new Error('manifest 링크는 허용하지 않음');
  const manifest = JSON.parse(decode(await fs.readFile(manifestPath)));
  if (manifest.version !== 1 || manifest.stamp !== opt.stamp || !Array.isArray(manifest.entries)) throw new Error('잘못된 백업 manifest');
  let failed = false;
  for (const [i, entry] of manifest.entries.entries()) {
    try {
      if (typeof entry.path !== 'string' || !path.isAbsolute(entry.path) || typeof entry.created !== 'boolean'
        || !/^[a-f0-9]{64}$/.test(entry.appliedHash) || !Number.isInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o777
        || !['prepared', 'applied'].includes(entry.state)
        || (entry.created ? entry.backup !== null : entry.backup !== `${i}.original`)) throw new Error('잘못된 백업 항목');
      const current = await snapshot(entry.path);
      if (key(current.real) !== key(entry.path)) throw new Error('복원 대상이 링크로 변경됨; 건너뜀');
      if (!current.bytes || hash(current.bytes) !== entry.appliedHash) throw new Error('적용 후 내용이 바뀌었거나 파일이 없음; 건너뜀');
      let original;
      if (!entry.created) {
        const backup = path.join(dir, entry.backup);
        if ((await fs.lstat(backup)).isSymbolicLink()) throw new Error('백업 파일 링크는 허용하지 않음');
        original = await fs.readFile(backup);
        if (hash(original) !== entry.originalHash) throw new Error('백업 원본 해시 불일치');
      }
      console.log(`${entry.created ? '생성 파일 삭제' : '원본 복원'}: ${safePath(entry.path)}${opt.write ? '' : ' (예행)'}`);
      if (opt.write) {
        await unchanged(entry.path, current);
        if (entry.created) await fs.unlink(entry.path);
        else await atomicWrite(entry.path, original, entry.mode);
      }
    } catch (e) { failed = true; console.error(`복원 항목 ${i + 1}: ${errorText(e)}`); }
  }
  if (failed) process.exitCode = 1;
}

function selftest() {
  const first = upsert('\uFEFF# 지침\r\n', '규칙\n백업');
  assert.ok(first.startsWith('\uFEFF'));
  assert.equal(upsert(first, '규칙\n백업'), first);
  assert.ok(first.includes(`${START}\r\n규칙\r\n백업\r\n${END}`));
  assert.throws(() => upsert(END + '\n' + START, '규칙'));
  assert.throws(() => upsert(START + '\n' + END + '\n' + END, '규칙'));
  assert.deepEqual(sensitiveLines('password=example').map(s => s.kinds), [['password']]);
  console.log('selftest: 통과');
}

export async function main(argv = process.argv.slice(2)) {
  const opt = parse(argv);
  if (opt.command === 'search') await search(opt);
  else if (opt.command === 'scan') await scan(opt);
  else if (opt.command === 'apply') await apply(opt);
  else if (opt.command === 'restore') await restore(opt);
  else selftest();
}

if (process.argv[1] && key(realpathSync(path.resolve(process.argv[1]))) === key(realpathSync(fileURLToPath(import.meta.url)))) {
  main().catch(e => { console.error(`오류: ${e instanceof SyntaxError ? 'JSON 형식 오류' : errorText(e)}`); process.exitCode = 1; });
}

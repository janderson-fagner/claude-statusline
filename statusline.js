#!/usr/bin/env node
// Claude Code Statusline - Standalone (sem GSD)
// Shows: model | effort | current task | directory | branch | context usage | session time

const fs = require('fs');
const path = require('path');
const os = require('os');

function formatTokens(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

// Tempo de trabalho: soma de cada turno (da sua mensagem ate o fim da resposta).
// O tempo parado esperando voce nao conta. Le o transcript de forma incremental,
// guardando o progresso num arquivo temporario por sessao.
const STALL_MS = 10 * 60 * 1000; // turno sem registro novo ha 10 min = interrompido

function isUserPrompt(e) {
  if (e.type !== 'user' || e.isMeta || e.isSidechain || e.isCompactSummary || e.toolUseResult) return false;
  const c = e.message && e.message.content;
  if (typeof c === 'string') return true;
  return Array.isArray(c) && c.length > 0 && !c.some(x => x && x.type === 'tool_result');
}

function getActiveTime(transcriptPath, sessionId) {
  try {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
    const size = fs.statSync(transcriptPath).size;
    const cacheFile = path.join(os.tmpdir(), `claude-statusline-${sessionId || 'x'}.json`);
    let st = { offset: 0, doneMs: 0, turnStart: null, turnLast: null };
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (c && c.path === transcriptPath && c.offset <= size) st = c;
    } catch (e) {}

    if (size > st.offset) {
      const fd = fs.openSync(transcriptPath, 'r');
      const buf = Buffer.alloc(size - st.offset);
      fs.readSync(fd, buf, 0, buf.length, st.offset);
      fs.closeSync(fd);
      const end = buf.lastIndexOf(10); // so linhas completas
      if (end >= 0) {
        for (const line of buf.slice(0, end).toString('utf8').split('\n')) {
          if (!line.trim()) continue;
          let e;
          try { e = JSON.parse(line); } catch (err) { continue; }
          const t = e.timestamp ? Date.parse(e.timestamp) : NaN;
          if (!t) continue;
          if (isUserPrompt(e)) {
            if (st.turnStart != null) st.doneMs += Math.max(0, st.turnLast - st.turnStart);
            st.turnStart = t; st.turnLast = t;
          } else if (st.turnStart != null) {
            if (e.type === 'system' && e.subtype === 'turn_duration') {
              st.doneMs += Math.max(0, t - st.turnStart);
              st.turnStart = null; st.turnLast = null;
            } else {
              st.turnLast = Math.max(st.turnLast, t);
            }
          }
        }
        st.offset += end + 1;
      }
      st.path = transcriptPath;
      try { fs.writeFileSync(cacheFile, JSON.stringify(st)); } catch (e) {}
    }

    let total = st.doneMs;
    if (st.turnStart != null) {
      const now = Date.now();
      total += (now - st.turnLast < STALL_MS) ? now - st.turnStart : st.turnLast - st.turnStart;
    }
    return total;
  } catch (e) {}
  return null;
}

function formatElapsed(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

// Le a branch direto do .git/HEAD (sem spawnar git - statusline roda muito)
function getBranch(startDir) {
  try {
    let dir = path.resolve(startDir);
    for (let i = 0; i < 40; i++) {
      const gitPath = path.join(dir, '.git');
      if (fs.existsSync(gitPath)) {
        let gitDir = gitPath;
        const st = fs.statSync(gitPath);
        if (st.isFile()) {
          // worktree ou submodulo: ".git" e um arquivo "gitdir: <caminho>"
          const m = fs.readFileSync(gitPath, 'utf8').match(/gitdir:\s*(.+)/);
          if (!m) return null;
          gitDir = path.resolve(dir, m[1].trim());
        }
        const headFile = path.join(gitDir, 'HEAD');
        if (!fs.existsSync(headFile)) return null;
        const head = fs.readFileSync(headFile, 'utf8').trim();
        const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
        if (ref) return ref[1];
        return head.slice(0, 7) + ' (detached)';
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch (e) {}
  return null;
}

// Cor por nivel de effort
function effortColor(level) {
  switch (String(level).toLowerCase()) {
    case 'low': return '\x1b[38;5;245m';    // cinza
    case 'medium': return '\x1b[36m';        // ciano
    case 'high': return '\x1b[32m';          // verde
    case 'xhigh': return '\x1b[38;5;208m';   // laranja
    case 'max': return '\x1b[35m';           // magenta
    default: return '\x1b[2m';
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(input);
    const model = data.model?.display_name || 'Claude';
    const dir = data.workspace?.current_dir || process.cwd();
    const session = data.session_id || '';
    const remaining = data.context_window?.remaining_percentage;
    const ctxWindow = data.context_window;

    // Effort (so vem no payload quando o modelo suporta)
    let effortStr = '';
    const effort = data.effort?.level;
    if (effort) {
      effortStr = ` ${effortColor(effort)}\u26A1${effort}\x1b[0m`;
    }

    // Branch git
    let branchStr = '';
    // se estiver num worktree, o payload ja traz a branch pronta
    const wtBranch = data.worktree?.branch;
    const branch = wtBranch || getBranch(dir);
    if (branch) {
      const short = branch.length > 28 ? branch.slice(0, 27) + '\u2026' : branch;
      branchStr = ` \x1b[38;5;140m\u2387 ${short}\x1b[0m`;
    }

    // Contexto: uso real da janela + quanto falta para a compactacao automatica
    let ctx = '';
    if (remaining != null) {
      const windowSize = ctxWindow?.context_window_size || 0;
      const current = ctxWindow?.current_usage;
      const usedPct = ctxWindow?.used_percentage != null
        ? ctxWindow.used_percentage
        : 100 - remaining;

      // Contexto carregado = novos + cache (input_tokens sozinho conta a menos)
      let tokens = (current?.input_tokens || 0)
        + (current?.cache_creation_input_tokens || 0)
        + (current?.cache_read_input_tokens || 0);
      if (tokens < 1000 && windowSize) tokens = Math.round((usedPct / 100) * windowSize);

      // Referencia = limite da compactacao automatica (ou a janela, se desligada)
      const limit = getAutoCompactAt(windowSize, data.model?.id) || windowSize;
      const used = limit
        ? Math.max(0, Math.min(100, Math.round((tokens / limit) * 100)))
        : Math.max(0, Math.min(100, Math.round(usedPct)));
      const filled = Math.floor(used / 10);
      const bar = '\u2588'.repeat(filled) + '\u2591'.repeat(10 - filled);
      const info = limit ? ` (${formatTokens(tokens)}/${formatTokens(limit)})` : '';
      const nearPct = used;

      let color;
      if (nearPct < 60) color = '\x1b[32m';
      else if (nearPct < 80) color = '\x1b[33m';
      else if (nearPct < 95) color = '\x1b[38;5;208m';
      else color = '\x1b[31m';
      ctx = ` ${color}${bar} ${used}%${info}\x1b[0m`;
    }

    // Tempo de sessao
    let timeStr = '';
    const elapsed = getActiveTime(data.transcript_path, session);
    if (elapsed != null) {
      timeStr = ` \u2502 \x1b[2m\u23F0 ${formatElapsed(elapsed)}\x1b[0m`;
    }

    // Current task from todos
    let task = '';
    const todosDir = path.join(os.homedir(), '.claude', 'todos');
    if (session && fs.existsSync(todosDir)) {
      try {
        const files = fs.readdirSync(todosDir)
          .filter(f => f.startsWith(session) && f.includes('-agent-') && f.endsWith('.json'))
          .map(f => ({ name: f, mtime: fs.statSync(path.join(todosDir, f)).mtime }))
          .sort((a, b) => b.mtime - a.mtime);

        if (files.length > 0) {
          const todos = JSON.parse(fs.readFileSync(path.join(todosDir, files[0].name), 'utf8'));
          const inProgress = todos.find(t => t.status === 'in_progress');
          if (inProgress) task = inProgress.activeForm || '';
        }
      } catch (e) {}
    }

    // Output - linha 1
    const dirname = path.basename(dir);
    let line1;
    if (task) {
      line1 = `\x1b[2m${model}\x1b[0m${effortStr} \u2502 \x1b[1m${task}\x1b[0m \u2502 \x1b[2m${dirname}\x1b[0m${branchStr}${ctx}${timeStr}`;
    } else {
      line1 = `\x1b[2m${model}\x1b[0m${effortStr} \u2502 \x1b[2m${dirname}\x1b[0m${branchStr}${ctx}${timeStr}`;
    }

    // Output - linha 2: tok/s + limites de uso
    const parts2 = [];

    const tps = getTokensPerSec(data.transcript_path);
    if (tps != null) parts2.push(`\x1b[38;5;117m\u25B8 ${tps} tok/s\x1b[0m`);

    const rl = data.rate_limits || {};
    if (rl.five_hour && rl.five_hour.used_percentage != null) {
      parts2.push(limitChunk('5h', rl.five_hour.used_percentage, rl.five_hour.resets_at));
    }
    if (rl.seven_day && rl.seven_day.used_percentage != null) {
      parts2.push(limitChunk('7d', rl.seven_day.used_percentage, rl.seven_day.resets_at));
    }
    if (rl.spend_limit && rl.spend_limit.used_percentage != null) {
      parts2.push(limitChunk('$', rl.spend_limit.used_percentage, rl.spend_limit.resets_at));
    }

    const line2 = parts2.join(' \u2502 ');
    process.stdout.write(line2 ? `${line1}\n${line2}` : line1);
  } catch (e) {}
});

// Limite da compactacao automatica, lido do settings.json: primeiro o do modelo em uso
// (modelSettings.<id>.autoCompactWindow), depois o geral. null = compactacao desligada.
function getAutoCompactAt(windowSize, modelId) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    if (cfg.autoCompactEnabled === false) return null;
    const pctOverride = Number(process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE);
    if (pctOverride > 0 && pctOverride <= 100 && windowSize) return Math.round(windowSize * pctOverride / 100);
    const perModel = modelId && cfg.modelSettings && cfg.modelSettings[String(modelId).replace(/\[.*\]$/, '')];
    const w = Number((perModel && perModel.autoCompactWindow) || cfg.autoCompactWindow);
    if (w > 0) return windowSize ? Math.min(w, windowSize) : w;
    return windowSize || null;
  } catch (e) {}
  return windowSize || null;
}

// ---------- linha 2: tok/s e limites ----------

// Cor por percentual de uso (0-100)
function usageColor(pct) {
  if (pct < 50) return '\x1b[32m';        // verde
  if (pct < 75) return '\x1b[33m';        // amarelo
  if (pct < 90) return '\x1b[38;5;208m';  // laranja
  return '\x1b[31m';                      // vermelho
}

function miniBar(pct) {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  return '\u25B0'.repeat(filled) + '\u25B1'.repeat(10 - filled);
}

// Tempo restante ate o reset, ex: "2d03h" / "3h12m" / "45m"
function untilReset(epochSec) {
  if (!epochSec) return '';
  const ms = epochSec * 1000 - Date.now();
  if (ms <= 0) return '';
  const totalMin = Math.floor(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d${String(h).padStart(2, '0')}h`;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  return `${m}m`;
}

function limitChunk(label, pct, resetsAt) {
  const p = Math.max(0, Math.round(pct));
  const c = usageColor(p);
  const left = untilReset(resetsAt);
  const resetStr = left ? ` \x1b[2m(\u21BA ${left})\x1b[0m` : '';
  return `\x1b[2m${label}\x1b[0m ${c}${miniBar(p)} ${p}%\x1b[0m${resetStr}`;
}

// tok/s da ultima resposta do modelo (nao vem no payload, calculado do transcript)
function getTokensPerSec(transcriptPath) {
  try {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
    const stat = fs.statSync(transcriptPath);
    const CHUNK = 400 * 1024;
    const start = Math.max(0, stat.size - CHUNK);
    const len = stat.size - start;
    if (len <= 0) return null;
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    fs.closeSync(fd);

    let text = buf.toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      if (nl < 0) return null;
      text = text.slice(nl + 1);
    }

    const rows = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let e;
      try { e = JSON.parse(line); } catch (err) { continue; }
      if (!e.timestamp) continue;
      const t = Date.parse(e.timestamp);
      if (!t) continue;
      const u = e.message && e.message.usage;
      rows.push({ t: t, type: e.type, reqId: e.requestId, out: u ? u.output_tokens : 0 });
    }
    if (rows.length < 2) return null;

    // ultima resposta do assistant
    let lastIdx = -1;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].type === 'assistant' && rows[i].out > 0) { lastIdx = i; break; }
    }
    if (lastIdx < 1) return null;

    // recua ate o primeiro registro do mesmo requestId (streaming gera varios)
    const reqId = rows[lastIdx].reqId;
    let firstIdx = lastIdx;
    while (firstIdx > 0 && rows[firstIdx - 1].type === 'assistant' && rows[firstIdx - 1].reqId === reqId) firstIdx--;
    if (firstIdx === 0) return null;

    const sec = (rows[lastIdx].t - rows[firstIdx - 1].t) / 1000;
    if (!(sec > 0.3) || sec > 900) return null;

    const tps = rows[lastIdx].out / sec;
    if (!isFinite(tps) || tps <= 0) return null;
    return tps >= 10 ? String(Math.round(tps)) : tps.toFixed(1);
  } catch (e) {}
  return null;
}

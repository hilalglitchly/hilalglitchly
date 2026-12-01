import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const USERNAME = process.env.GITHUB_USERNAME || 'hilalglitchly';
const MONO = "'JetBrains Mono','Fira Code','Cascadia Code',ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const QUERY = `
query($login: String!) {
  user(login: $login) {
    login name bio company location
    avatarUrl(size: 160)
    followers { totalCount }
    repositories(first: 20, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: {field: PUSHED_AT, direction: DESC}) {
      totalCount
      nodes {
        name description url stargazerCount pushedAt
        repositoryTopics(first: 5) { nodes { topic { name } } }
        languages(first: 6, orderBy: {field: SIZE, direction: DESC}) {
          totalSize
          edges { size node { name color } }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`;

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function wrapLines(text, maxChars = 34, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = '';
  let truncated = false;
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) {
      cur = next;
    } else if (lines.length === maxLines - 1) {
      truncated = true;
      break;
    } else {
      if (cur) lines.push(cur);
      cur = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
    }
  }
  if (cur) lines.push(cur);
  if (truncated && lines.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
  }
  return lines;
}

function relativeTime(iso, nowMs = Date.now()) {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function computeStreaks(weeks) {
  const days = weeks.flatMap((w) => w.contributionDays);
  let best = 0;
  let run = 0;
  for (const d of days) {
    if (d.contributionCount > 0) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  let current = 0;
  let i = days.length - 1;
  if (i >= 0 && days[i].contributionCount === 0) i -= 1;
  while (i >= 0 && days[i].contributionCount > 0) {
    current += 1;
    i -= 1;
  }
  return { current, best };
}

function aggregateLanguages(repos) {
  const map = new Map();
  let total = 0;
  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || '#58a6ff';
      const prev = map.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      map.set(name, prev);
      total += edge.size;
    }
  }
  return [...map.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map((l) => ({ ...l, pct: total ? Math.max(1, Math.round((l.size / total) * 100)) : 0 }));
}

function badgeGlyph(lang) {
  const known = {
    TypeScript: 'TS',
    JavaScript: 'JS',
    HTML: 'HT',
    CSS: 'CS',
    PHP: 'PH',
    Blade: 'BL',
    Python: 'PY',
    PLpgSQL: 'PG',
    SQL: 'SQ',
    Vue: 'VU',
    Dockerfile: 'DK',
    Shell: 'SH',
    Go: 'GO',
    Rust: 'RS',
    Java: 'JV',
    'C++': 'C+',
    'C#': 'C#',
  };
  return known[lang] || lang.slice(0, 2).toUpperCase();
}

function renderAboutSvg(user, stats, avatarDataUri, latestRepoName) {
  const caption = [
    user.bio?.trim() ? `${user.bio.trim().replace(/\.$/, '')}.` : '',
    latestRepoName ? `Working on ${latestRepoName} right now.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const meta = [
    user.location,
    user.company,
    `${user.followers.totalCount} followers`,
    `${stats.repoCount} repositories`,
  ]
    .filter(Boolean)
    .join('  ·  ');

  const statItems = [
    { value: stats.commits.toLocaleString('en-US'), label: 'COMMITS' },
    { value: stats.prs.toLocaleString('en-US'), label: 'PULL REQS' },
    { value: stats.stars.toLocaleString('en-US'), label: 'STARS' },
    { value: `${stats.bestStreak}D`, label: 'BEST STREAK' },
  ];

  const statCols = statItems
    .map((s, idx) => {
      const x = 36 + idx * 200;
      return `
    <g transform="translate(${x}, 202)">
      <text x="0" y="34" font-family="${MONO}" font-size="28" font-weight="700" fill="#f0f6fc">${esc(s.value)}</text>
      <text x="0" y="56" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="#8b949e">${esc(s.label)}</text>
    </g>`;
    })
    .join('');

  const promptText = `${user.login}@github:~$`;
  const cursorX = 112 + Math.ceil(promptText.length * 7.25) + 6;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="278" viewBox="0 0 840 278" role="img" aria-label="About ${esc(user.name || user.login)}">
  <defs>
    <clipPath id="avatar-clip"><rect x="698" y="34" width="106" height="106" rx="4"/></clipPath>
    <style>
      @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
      .cursor { animation: blink 1.1s steps(1, end) infinite; }
    </style>
  </defs>

  <!-- Main About Card -->
  <rect x="1" y="1" width="838" height="176" rx="12" fill="#0d1117" stroke="#262f3b" stroke-width="1.2"/>
  <text x="34" y="42" font-family="${MONO}" font-size="13" font-weight="600" letter-spacing="1.6" fill="#3fb950">&gt; ABOUT</text>
  <text x="112" y="42" font-family="${MONO}" font-size="12" fill="#6e7681">${esc(promptText)}</text>
  <rect class="cursor" x="${cursorX}" y="31" width="7" height="13" fill="#3fb950"/>

  <text x="34" y="84" font-family="${SANS}" font-size="29" font-weight="800" fill="#f0f6fc">${esc(user.name || user.login)}</text>
  <text x="34" y="114" font-family="${SANS}" font-size="14.5" fill="#c9d1d9">${esc(caption)}</text>
  <text x="34" y="148" font-family="${MONO}" font-size="12" fill="#8b949e">${esc(meta)}</text>

  <!-- Framed Avatar -->
  <rect x="691" y="27" width="120" height="120" rx="6" fill="#0d1117" stroke="#f0f6fc" stroke-width="2.5"/>
  <rect x="696" y="32" width="110" height="110" rx="4" fill="#161b22" stroke="#30363d" stroke-width="1"/>
  ${avatarDataUri ? `<image href="${avatarDataUri}" x="698" y="34" width="106" height="106" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatar-clip)"/>` : ''}

  <!-- Compact Stats Strip -->
  <rect x="1" y="192" width="838" height="84" rx="12" fill="#0d1117" stroke="#262f3b" stroke-width="1.2"/>
  ${statCols}
</svg>`;
}

function renderDonut(edges, totalSize, cx, cy, r = 24) {
  const C = 2 * Math.PI * r;
  if (!totalSize || !edges.length) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#262f3b" stroke-width="6"/>`;
  }
  let offset = 0;
  const topPct = Math.round((edges[0].size / totalSize) * 100);
  const arcs = edges
    .map((e) => {
      const seg = (e.size / totalSize) * C;
      const arc = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${esc(e.node.color || '#58a6ff')}" stroke-width="6.5" stroke-dasharray="${seg.toFixed(2)} ${(C - seg).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
      offset += seg;
      return arc;
    })
    .join('');

  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#1b2430" stroke-width="6.5"/>
    ${arcs}
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="700" fill="#58a6ff">${topPct}%</text>`;
}

function renderProjectsSvg(repos) {
  const shown = repos.slice(0, 4);
  const rows = Math.max(1, Math.ceil(shown.length / 2));
  const cardW = 388;
  const cardH = 152;
  const gapX = 18;
  const gapY = 16;
  const height = 74 + rows * cardH + (rows - 1) * gapY + 22;

  const cards = shown
    .map((repo, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 23 + col * (cardW + gapX);
      const y = 70 + row * (cardH + gapY);

      const edges = repo.languages?.edges || [];
      const fallbackDesc = edges.length
        ? `${edges.slice(0, 3).map((e) => e.node.name).join(' · ')} repository.`
        : 'Public GitHub repository.';
      const descLines = wrapLines(repo.description || fallbackDesc, 34, 2);

      const topics = (repo.repositoryTopics?.nodes || []).map((t) => t.topic.name);
      const pills = (topics.length ? topics : edges.map((e) => e.node.name.toLowerCase())).slice(0, 3);

      let pillX = 18;
      const pillsSvg = pills
        .map((tag) => {
          const label = tag.length > 13 ? `${tag.slice(0, 12)}…` : tag;
          const w = Math.max(40, label.length * 7.2 + 18);
          if (pillX + w > 286) return '';
          const el = `<g transform="translate(${pillX}, 100)">
            <rect width="${w.toFixed(0)}" height="20" rx="10" fill="#132234" stroke="#224565" stroke-width="1"/>
            <text x="${(w / 2).toFixed(1)}" y="13.5" text-anchor="middle" font-family="${MONO}" font-size="10.5" fill="#58a6ff">${esc(label)}</text>
          </g>`;
          pillX += w + 6;
          return el;
        })
        .join('');

      const shortTitle = repo.name.length > 28 ? `${repo.name.slice(0, 27)}…` : repo.name;

      return `
    <g transform="translate(${x}, ${y})">
      <rect width="${cardW}" height="${cardH}" rx="10" fill="#0d131c" stroke="#1f354d" stroke-width="1.1"/>
      <line x1="0" y1="30" x2="${cardW}" y2="30" stroke="#182738" stroke-width="1"/>
      <circle cx="15" cy="15" r="2.5" fill="#58a6ff"/>
      <text x="24" y="19" font-family="${MONO}" font-size="11" fill="#58a6ff">${esc(shortTitle)}</text>
      <circle cx="${cardW - 15}" cy="15" r="4" fill="#3fb950" fill-opacity="0.85"/>

      <text x="18" y="54" font-family="${MONO}" font-size="14.5" font-weight="700" fill="#79c0ff">${esc(shortTitle)} <tspan fill="#3fb950">_</tspan></text>
      ${descLines.map((ln, li) => `<text x="18" y="${74 + li * 16}" font-family="${SANS}" font-size="12" fill="#9fb0c3">${esc(ln)}</text>`).join('')}

      ${pillsSvg}

      <text x="18" y="138" font-family="${MONO}" font-size="11" fill="#8b949e">★ ${repo.stargazerCount}   updated ${esc(relativeTime(repo.pushedAt))}</text>

      ${renderDonut(edges, repo.languages?.totalSize || 0, cardW - 44, 82, 24)}
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="${height}" viewBox="0 0 840 ${height}" role="img" aria-label="Featured Projects">
  <defs>
    <radialGradient id="term-glow" cx="16%" cy="14%" r="55%">
      <stop offset="0%" stop-color="#1f6feb" stop-opacity="0.22"/>
      <stop offset="45%" stop-color="#3fb950" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#0d1117" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect x="1" y="1" width="838" height="${height - 2}" rx="12" fill="#0d1117" stroke="#22364d" stroke-width="1.2"/>
  <rect x="1" y="1" width="838" height="${height - 2}" rx="12" fill="url(#term-glow)"/>

  <text x="24" y="34" font-family="${MONO}" font-size="12.5" font-weight="700" letter-spacing="2" fill="#58a6ff">PROJECTS.LIST</text>
  <text x="166" y="34" font-family="${MONO}" font-size="12" fill="#8b949e">./projects.sh --all</text>
  <text x="816" y="34" text-anchor="end" font-family="${MONO}" font-size="12" fill="#8b949e">${repos.length} projects</text>
  <line x1="23" y1="50" x2="817" y2="50" stroke="#1e344b" stroke-width="1"/>

  ${cards}
</svg>`;
}

function renderTechStackSvg(langs) {
  const rowH = 38;
  const height = 70 + Math.max(1, langs.length) * rowH + 16;
  const trackX = 210;
  const trackW = 530;
  const maxPct = Math.max(...langs.map((l) => l.pct), 1);

  const rows = langs
    .map((l, idx) => {
      const y = 74 + idx * rowH;
      const fillW = Math.max(18, Math.round((l.pct / maxPct) * trackW));
      return `
    <g transform="translate(0, ${y})">
      <rect x="30" y="-13" width="24" height="24" rx="5" fill="${esc(l.color)}" fill-opacity="0.2" stroke="${esc(l.color)}" stroke-width="1.2"/>
      <text x="42" y="3" text-anchor="middle" font-family="${MONO}" font-size="10" font-weight="700" fill="${esc(l.color)}">${esc(badgeGlyph(l.name))}</text>
      <text x="66" y="4" font-family="${SANS}" font-size="14" font-weight="700" fill="#f0f6fc">${esc(l.name)}</text>
      <rect x="${trackX}" y="-7" width="${trackW}" height="14" rx="7" fill="#1e2530"/>
      <rect x="${trackX}" y="-7" width="${fillW}" height="14" rx="7" fill="${esc(l.color)}"/>
      <text x="808" y="4" text-anchor="end" font-family="${MONO}" font-size="13" fill="#8b949e">${l.pct}%</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="${height}" viewBox="0 0 840 ${height}" role="img" aria-label="Tech Stack">
  <rect x="1" y="1" width="838" height="${height - 2}" rx="12" fill="#0d1117" stroke="#262f3b" stroke-width="1.2"/>
  <text x="30" y="38" font-family="${MONO}" font-size="12.5" font-weight="700" letter-spacing="1.8" fill="#3fb950">&gt; TECH STACK</text>
  <text x="160" y="38" font-family="${MONO}" font-size="12" fill="#6e7681">cat ~/.languages --top=${langs.length}</text>
  ${rows}
</svg>`;
}

function renderActivitySvg(calendar, streaks) {
  const weeks = calendar.weeks.slice(-26);
  const levelColors = {
    NONE: '#161b22',
    FIRST_QUARTILE: '#0e4429',
    SECOND_QUARTILE: '#006d32',
    THIRD_QUARTILE: '#26a641',
    FOURTH_QUARTILE: '#39d353',
  };

  const cell = 14;
  const gap = 4;
  const startX = 34;
  const startY = 66;

  const cells = weeks
    .flatMap((w, wi) =>
      w.contributionDays.map((d, di) => {
        const x = startX + wi * (cell + gap);
        const y = startY + di * (cell + gap);
        const fill = levelColors[d.contributionLevel] || '#161b22';
        return `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${fill}"><title>${esc(d.date)}: ${d.contributionCount}</title></rect>`;
      })
    )
    .join('');

  const rightX = 562;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="222" viewBox="0 0 840 222" role="img" aria-label="Contribution Activity">
  <rect x="1" y="1" width="838" height="220" rx="12" fill="#0d1117" stroke="#262f3b" stroke-width="1.2"/>
  <rect x="1" y="14" width="4" height="194" rx="2" fill="#3fb950"/>

  <text x="34" y="40" font-family="${MONO}" font-size="12" font-weight="700" letter-spacing="2" fill="#3fb950">CONTRIBUTION ACTIVITY · 26 WEEKS</text>

  <!-- Pixel checkerboard terminal glyph -->
  <g transform="translate(778, 22)" fill="#8b949e">
    <rect x="0" y="0" width="7" height="7"/><rect x="14" y="0" width="7" height="7"/><rect x="28" y="0" width="7" height="7"/>
    <rect x="7" y="7" width="7" height="7"/><rect x="21" y="7" width="7" height="7"/>
  </g>

  ${cells}

  <g transform="translate(${rightX}, 72)">
    <text x="0" y="0" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="#8b949e">CURRENT STREAK</text>
    <text x="0" y="24" font-family="${SANS}" font-size="22" font-weight="800" fill="#f0f6fc">${streaks.current} days</text>

    <text x="0" y="54" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="#8b949e">BEST STREAK</text>
    <text x="0" y="78" font-family="${SANS}" font-size="22" font-weight="800" fill="#f0f6fc">${streaks.best} days</text>

    <text x="0" y="108" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="#8b949e">CONTRIBUTIONS THIS YEAR</text>
    <text x="0" y="132" font-family="${SANS}" font-size="22" font-weight="800" fill="#f0f6fc">${calendar.totalContributions.toLocaleString('en-US')}</text>
  </g>
</svg>`;
}

function renderReadme(user, repos) {
  const repoLinks = repos
    .slice(0, 4)
    .map((r) => `<a href="${esc(r.url)}"><code>${esc(r.name)}</code></a>`)
    .join(' · ');

  return `<p align="center">
  <img src="./assets/about.svg" alt="About ${esc(user.name || user.login)}" width="840" />
</p>

<p align="center">
  <img src="./assets/projects.svg" alt="Featured Projects" width="840" />
</p>

<p align="center">
  <sub><code>&gt; open:</code> ${repoLinks}</sub>
</p>

<p align="center">
  <img src="./assets/tech-stack.svg" alt="Tech Stack" width="840" />
</p>

<p align="center">
  <img src="./assets/activity.svg" alt="Contribution Activity" width="840" />
</p>
`;
}

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  const ghBins = ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe'];
  for (const bin of ghBins) {
    try {
      return execFileSync(bin, ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {}
  }
  throw new Error('Set GITHUB_TOKEN or login with gh CLI.');
}

async function fetchAvatarDataUri(url) {
  const res = await fetch(url);
  if (!res.ok) return '';
  const type = res.headers.get('content-type') || 'image/jpeg';
  const b64 = Buffer.from(await res.arrayBuffer()).toString('base64');
  return `data:${type};base64,${b64}`;
}

function runSelfTest() {
  assert.equal(esc('A & <B> "C"'), 'A &amp; &lt;B&gt; &quot;C&quot;');
  assert.deepEqual(wrapLines('one two three four five six', 11, 2), ['one two', 'three four…']);
  assert.deepEqual(
    computeStreaks([
      {
        contributionDays: [
          { contributionCount: 2 },
          { contributionCount: 1 },
          { contributionCount: 0 },
          { contributionCount: 3 },
          { contributionCount: 4 },
          { contributionCount: 1 },
          { contributionCount: 0 },
        ],
      },
    ]),
    { current: 3, best: 3 }
  );
  const sampleRepo = {
    name: 'Demo',
    description: 'LMS & Forum',
    url: 'https://github.com/u/Demo',
    stargazerCount: 2,
    pushedAt: new Date().toISOString(),
    repositoryTopics: { nodes: [] },
    languages: { totalSize: 100, edges: [{ size: 70, node: { name: 'TypeScript', color: '#3178c6' } }] },
  };
  const svg = renderProjectsSvg([sampleRepo]);
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
  assert.ok(svg.includes('LMS &amp; Forum'));
  console.log('Self-test passed.');
}

async function main() {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    return;
  }

  const token = getToken();
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const payload = await res.json();
  if (payload.errors) throw new Error(payload.errors.map((e) => e.message).join('; '));

  const user = payload.data.user;
  const repos = user.repositories.nodes.filter((r) => r.name.toLowerCase() !== user.login.toLowerCase());
  const cc = user.contributionsCollection;
  const streaks = computeStreaks(cc.contributionCalendar.weeks);
  const stars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const stats = {
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prs: cc.totalPullRequestContributions,
    stars,
    bestStreak: streaks.best,
    repoCount: repos.length,
  };
  const langs = aggregateLanguages(repos);
  const avatarDataUri = await fetchAvatarDataUri(user.avatarUrl);

  mkdirSync('assets', { recursive: true });
  writeFileSync('assets/about.svg', renderAboutSvg(user, stats, avatarDataUri, repos[0]?.name));
  writeFileSync('assets/projects.svg', renderProjectsSvg(repos));
  writeFileSync('assets/tech-stack.svg', renderTechStackSvg(langs));
  writeFileSync('assets/activity.svg', renderActivitySvg(cc.contributionCalendar, streaks));
  writeFileSync('README.md', renderReadme(user, repos));
  console.log(`Generated 4 SVGs + README.md for ${user.login}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

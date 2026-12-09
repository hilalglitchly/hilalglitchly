import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const USERNAME = process.env.GITHUB_USERNAME || 'hilalglitchly';
const MONO = "'JetBrains Mono','Fira Code','Cascadia Code',ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

// Unified Terminal / Neofetch CLI palette (Monochrome Gray)
const T = {
  bg: '#111316',
  surface: '#171a1f',
  border: '#2e333b',
  divider: '#23272e',
  accent: '#9ca3af',
  accentBright: '#e5e7eb',
  online: '#3fb950',
  pillBg: '#1e2228',
  pillBorder: '#383e48',
  track: '#22262d',
  text: '#f3f4f6',
  body: '#d1d5db',
  muted: '#9ca3af',
  dim: '#6b7280',
};

const QUERY = `
query($login: String!) {
  user(login: $login) {
    login name bio company location websiteUrl twitterUsername
    avatarUrl(size: 160)
    followers { totalCount }
    socialAccounts(first: 8) { nodes { provider url displayName } }
    repositories(first: 20, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: {field: PUSHED_AT, direction: DESC}) {
      totalCount
      nodes {
        name description homepageUrl url stargazerCount pushedAt
        licenseInfo { spdxId }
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
      const color = edge.node.color || T.accent;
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

const DEVICON_PATHS = {
  HTML: 'html5/html5-original.svg',
  TypeScript: 'typescript/typescript-original.svg',
  Blade: 'laravel/laravel-original.svg',
  PHP: 'php/php-original.svg',
  CSS: 'css3/css3-original.svg',
  JavaScript: 'javascript/javascript-original.svg',
  Python: 'python/python-original.svg',
  PLpgSQL: 'postgresql/postgresql-original.svg',
  SQL: 'mysql/mysql-original.svg',
  Vue: 'vuejs/vuejs-original.svg',
  Dockerfile: 'docker/docker-original.svg',
  Shell: 'bash/bash-original.svg',
  Go: 'go/go-original.svg',
  Rust: 'rust/rust-original.svg',
  Java: 'java/java-original.svg',
  'C++': 'cplusplus/cplusplus-original.svg',
  'C#': 'csharp/csharp-original.svg',
  Kotlin: 'kotlin/kotlin-original.svg',
  Dart: 'dart/dart-original.svg',
  Swift: 'swift/swift-original.svg',
  Ruby: 'ruby/ruby-original.svg',
  Svelte: 'svelte/svelte-original.svg',
  Astro: 'astro/astro-original.svg',
};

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

function renderPulseDot(cx, cy, color, r = 4) {
  return `
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="1.2" opacity="0">
    <animate attributeName="r" values="${r};${r + 5}" dur="2.4s" repeatCount="indefinite"/>
    <animate attributeName="opacity" values="0.65;0" dur="2.4s" repeatCount="indefinite"/>
  </circle>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}">
    <animate attributeName="opacity" values="1;0.45;1" dur="2.4s" repeatCount="indefinite"/>
  </circle>`;
}

function renderCardShell(id, height, title, cmd, rightLabel, { withCursor = false, divider = true } = {}) {
  const titleX = 28;
  const cmdX = titleX + Math.ceil(title.length * 8.6) + 22;
  const cmdW = Math.ceil(cmd.length * 7.35) + 10;
  const cursorX = cmdX + Math.ceil(cmd.length * 7.25) + 6;
  const dotColor = rightLabel === 'online' ? T.online : T.accentBright;

  return `
  <defs>
    <radialGradient id="glow-${id}" cx="14%" cy="10%" r="55%">
      <stop offset="0%" stop-color="${T.accent}" stop-opacity="0.14"/>
      <stop offset="55%" stop-color="${T.accent}" stop-opacity="0.03"/>
      <stop offset="100%" stop-color="${T.bg}" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="type-${id}">
      <rect x="${cmdX}" y="14" width="${cmdW}" height="24">
        <animate attributeName="width" from="0" to="${cmdW}" dur="1.1s" fill="freeze"/>
      </rect>
    </clipPath>
    ${withCursor ? `<style>@keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } } .cursor { animation: blink 1.1s steps(1, end) infinite; }</style>` : ''}
  </defs>
  <rect x="1" y="1" width="838" height="${height - 2}" rx="12" fill="${T.bg}" stroke="${T.border}" stroke-width="1.2"/>
  <rect x="1" y="1" width="838" height="${height - 2}" rx="12" fill="url(#glow-${id})"/>
  <rect x="1" y="14" width="3.5" height="${height - 28}" rx="1.75" fill="${T.accent}" fill-opacity="0.85"/>

  <text x="${titleX}" y="31" font-family="${MONO}" font-size="12" font-weight="700" letter-spacing="1.6" fill="${T.accent}">${esc(title)}</text>
  <text x="${cmdX}" y="31" clip-path="url(#type-${id})" font-family="${MONO}" font-size="12" fill="${T.dim}">${esc(cmd)}</text>
  ${
    withCursor
      ? `<rect class="cursor" x="${cursorX}" y="20" width="7" height="13" fill="${T.accentBright}">
    <animate attributeName="x" from="${cmdX}" to="${cursorX}" dur="1.1s" fill="freeze"/>
  </rect>`
      : ''
  }
  <text x="796" y="31" text-anchor="end" font-family="${MONO}" font-size="11.5" fill="${T.muted}">${esc(rightLabel)}</text>
  ${renderPulseDot(812, 27, dotColor, 3.8)}
  ${divider ? `<line x1="22" y1="46" x2="818" y2="46" stroke="${T.divider}" stroke-width="1"/>` : ''}`;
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
    <g transform="translate(${x}, 216)">
      <text x="0" y="32" font-family="${MONO}" font-size="27" font-weight="700" fill="${T.text}">${esc(s.value)}</text>
      <text x="0" y="54" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="${T.muted}">${esc(s.label)}</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="290" viewBox="0 0 840 290" role="img" aria-label="About ${esc(user.name || user.login)}">
  ${renderCardShell('about', 190, '> ABOUT.SYS', `${user.login}@github:~$ neofetch`, 'online', { withCursor: true })}
  <defs>
    <clipPath id="avatar-clip"><rect x="698" y="64" width="102" height="102" rx="4"/></clipPath>
  </defs>

  <text x="28" y="95" font-family="${SANS}" font-size="28" font-weight="800" fill="${T.text}">${esc(user.name || user.login)}</text>
  <text x="28" y="125" font-family="${SANS}" font-size="14.5" fill="${T.body}">${esc(caption)}</text>
  <text x="28" y="160" font-family="${MONO}" font-size="12" fill="${T.muted}">${esc(meta)}</text>

  <!-- Terminal-framed Avatar -->
  <rect x="692" y="58" width="114" height="114" rx="6" fill="${T.surface}" stroke="${T.accent}" stroke-width="1.6"/>
  <rect x="696" y="62" width="106" height="106" rx="4" fill="${T.track}" stroke="${T.border}" stroke-width="1"/>
  ${avatarDataUri ? `<image href="${avatarDataUri}" x="698" y="64" width="102" height="102" preserveAspectRatio="xMidYMid slice" clip-path="url(#avatar-clip)"/>` : ''}

  <!-- Unified Stats Strip -->
  <rect x="1" y="204" width="838" height="84" rx="12" fill="${T.bg}" stroke="${T.border}" stroke-width="1.2"/>
  <rect x="1" y="216" width="3.5" height="60" rx="1.75" fill="${T.accent}" fill-opacity="0.85"/>
  ${statCols}
</svg>`;
}

function renderDonut(edges, totalSize, cx, cy, r = 24) {
  const C = 2 * Math.PI * r;
  if (!totalSize || !edges.length) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${T.border}" stroke-width="6"/>`;
  }
  let offset = 0;
  const topPct = Math.round((edges[0].size / totalSize) * 100);
  const arcs = edges
    .map((e) => {
      const seg = (e.size / totalSize) * C;
      const finalArray = `${seg.toFixed(2)} ${(C - seg).toFixed(2)}`;
      const finalOffset = (-offset).toFixed(2);
      const arc = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${esc(e.node.color || T.accent)}" stroke-width="6.5" stroke-dasharray="${finalArray}" stroke-dashoffset="${finalOffset}" transform="rotate(-90 ${cx} ${cy})">
      <animate attributeName="stroke-dasharray" from="0 ${C.toFixed(2)}" to="${finalArray}" dur="0.9s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>
      <animate attributeName="stroke-dashoffset" from="0" to="${finalOffset}" dur="0.9s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>
    </circle>`;
      offset += seg;
      return arc;
    })
    .join('');

  return `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${T.track}" stroke-width="6.5"/>
    ${arcs}
    <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="700" fill="${T.accentBright}">${topPct}%</text>`;
}

function renderProjectsHeaderSvg(totalCount) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="52" viewBox="0 0 840 52" role="img" aria-label="Featured Projects Header">
  ${renderCardShell('projects-hdr', 52, '> PROJECTS.LIST', './projects.sh --open', `${totalCount} projects · click card`, { divider: false })}
</svg>`;
}

function renderSingleProjectSvg(repo, index) {
  const cardW = 412;
  const cardH = 156;
  const edges = repo.languages?.edges || [];
  const fallbackDesc = edges.length
    ? `${edges.slice(0, 3).map((e) => e.node.name).join(' · ')} repository.`
    : 'Public GitHub repository.';
  const descLines = wrapLines(repo.description || fallbackDesc, 36, 2);

  const topics = (repo.repositoryTopics?.nodes || []).map((t) => t.topic.name);
  const pills = (topics.length ? topics : edges.map((e) => e.node.name.toLowerCase())).slice(0, 3);

  let pillX = 18;
  const pillsSvg = pills
    .map((tag) => {
      const label = tag.length > 13 ? `${tag.slice(0, 12)}…` : tag;
      const w = Math.max(40, label.length * 7.2 + 18);
      if (pillX + w > 304) return '';
      const el = `<g transform="translate(${pillX}, 102)">
        <rect width="${w.toFixed(0)}" height="20" rx="10" fill="${T.pillBg}" stroke="${T.pillBorder}" stroke-width="1"/>
        <text x="${(w / 2).toFixed(1)}" y="13.5" text-anchor="middle" font-family="${MONO}" font-size="10.5" fill="${T.accentBright}">${esc(label)}</text>
      </g>`;
      pillX += w + 6;
      return el;
    })
    .join('');

  const shortTitle = repo.name.length > 29 ? `${repo.name.slice(0, 28)}…` : repo.name;
  const hasLive = Boolean(repo.homepageUrl?.trim());
  const license = repo.licenseInfo?.spdxId && repo.licenseInfo.spdxId !== 'NOASSERTION' ? `  ·  ${repo.licenseInfo.spdxId}` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cardW}" height="${cardH}" viewBox="0 0 ${cardW} ${cardH}" role="img" aria-label="${esc(repo.name)}">
  <defs>
    <radialGradient id="pglow-${index}" cx="14%" cy="12%" r="60%">
      <stop offset="0%" stop-color="${T.accent}" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="${T.bg}" stop-opacity="0"/>
    </radialGradient>
    <style>
      @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
      .pcursor { animation: blink 1.2s steps(1, end) infinite; }
    </style>
  </defs>

  <rect x="1" y="1" width="${cardW - 2}" height="${cardH - 2}" rx="11" fill="${T.bg}" stroke="${T.border}" stroke-width="1.2"/>
  <rect x="1" y="1" width="${cardW - 2}" height="${cardH - 2}" rx="11" fill="url(#pglow-${index})"/>
  <rect x="1" y="14" width="3" height="${cardH - 28}" rx="1.5" fill="${T.accent}" fill-opacity="0.8"/>

  <line x1="12" y1="31" x2="${cardW - 12}" y2="31" stroke="${T.divider}" stroke-width="1"/>
  <circle cx="18" cy="16" r="2.5" fill="${T.accent}"/>
  <text x="27" y="20" font-family="${MONO}" font-size="11" fill="${T.muted}">./${esc(shortTitle)}</text>
  ${
    hasLive
      ? `<text x="${cardW - 28}" y="20" text-anchor="end" font-family="${MONO}" font-size="10.5" fill="${T.online}">live</text>
         ${renderPulseDot(cardW - 17, 16, T.online, 3.2)}`
      : `<text x="${cardW - 28}" y="20" text-anchor="end" font-family="${MONO}" font-size="10.5" fill="${T.dim}">repo ↗</text>
         <circle cx="${cardW - 17}" cy="16" r="3.2" fill="${T.accent}" fill-opacity="0.7"/>`
  }

  <text x="18" y="55" font-family="${MONO}" font-size="14.5" font-weight="700" fill="${T.text}">${esc(shortTitle)} <tspan class="pcursor" fill="${T.accentBright}">_</tspan></text>
  ${descLines.map((ln, li) => `<text x="18" y="${75 + li * 16}" font-family="${SANS}" font-size="12" fill="${T.body}">${esc(ln)}</text>`).join('')}

  ${pillsSvg}

  <text x="18" y="140" font-family="${MONO}" font-size="11" fill="${T.muted}">★ ${repo.stargazerCount}  ·  updated ${esc(relativeTime(repo.pushedAt))}${esc(license)}</text>

  ${renderDonut(edges, repo.languages?.totalSize || 0, cardW - 46, 85, 24)}
</svg>`;
}

function renderTechStackSvg(langs, iconMap = {}) {
  const rowH = 38;
  const height = 74 + Math.max(1, langs.length) * rowH + 16;
  const trackX = 210;
  const trackW = 530;
  const maxPct = Math.max(...langs.map((l) => l.pct), 1);

  const rows = langs
    .map((l, idx) => {
      const y = 78 + idx * rowH;
      const fillW = Math.max(18, Math.round((l.pct / maxPct) * trackW));
      const iconEl = iconMap[l.name]
        ? `<image href="${iconMap[l.name]}" x="28" y="-13" width="24" height="24"/>`
        : `<rect x="28" y="-13" width="24" height="24" rx="5" fill="${esc(l.color)}" fill-opacity="0.2" stroke="${esc(l.color)}" stroke-width="1.2"/>
      <text x="40" y="3" text-anchor="middle" font-family="${MONO}" font-size="10" font-weight="700" fill="${esc(l.color)}">${esc(badgeGlyph(l.name))}</text>`;
      return `
    <g transform="translate(0, ${y})">
      ${iconEl}
      <text x="64" y="4" font-family="${SANS}" font-size="14" font-weight="700" fill="${T.text}">${esc(l.name)}</text>
      <rect x="${trackX}" y="-7" width="${trackW}" height="14" rx="7" fill="${T.track}"/>
      <rect x="${trackX}" y="-7" width="${fillW}" height="14" rx="7" fill="${esc(l.color)}">
        <animate attributeName="width" from="0" to="${fillW}" dur="0.85s" begin="${(idx * 0.1).toFixed(2)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>
      </rect>
      <text x="810" y="4" text-anchor="end" font-family="${MONO}" font-size="13" fill="${T.muted}">${l.pct}%</text>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="${height}" viewBox="0 0 840 ${height}" role="img" aria-label="Tech Stack">
  ${renderCardShell('stack', height, '> TECH.STACK', `cat ~/.languages --top=${langs.length}`, `top ${langs.length}`)}
  ${rows}
</svg>`;
}

function buildSnakePath(weeks) {
  const targets = [];
  weeks.forEach((w, c) => {
    w.contributionDays.forEach((d, r) => {
      if (d.contributionCount > 0) targets.push({ c, r });
    });
  });

  const remaining = new Map(targets.map((t) => [`${t.c},${t.r}`, t]));
  const eatStep = new Map();
  const startR = targets.length ? targets[0].r : 0;
  let curC = 0;
  let curR = Math.min(startR, Math.max(0, (weeks[0]?.contributionDays.length || 1) - 1));

  const path = [{ c: curC, r: curR }];
  if (remaining.has(`${curC},${curR}`)) {
    path.push({ c: curC, r: curR });
    eatStep.set(`${curC},${curR}`, 1);
    remaining.delete(`${curC},${curR}`);
  }

  while (remaining.size > 0) {
    let bestTarget = null;
    let bestScore = Infinity;
    for (const t of remaining.values()) {
      const dist = Math.abs(t.c - curC) + Math.abs(t.r - curR);
      const score = dist + (t.c < curC ? 1.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestTarget = t;
      }
    }

    while (curC !== bestTarget.c || curR !== bestTarget.r) {
      // Move vertically before entering a shorter final week column so (curC, curR) stays in bounds
      const nextC = curC + Math.sign(bestTarget.c - curC);
      const nextColMaxR = (weeks[nextC]?.contributionDays.length || 7) - 1;
      if (curC !== bestTarget.c && curR <= nextColMaxR) {
        curC = nextC;
      } else if (curR !== bestTarget.r) {
        curR += Math.sign(bestTarget.r - curR);
      } else {
        curC = nextC;
      }
      path.push({ c: curC, r: curR });
      const key = `${curC},${curR}`;
      if (remaining.has(key)) {
        eatStep.set(key, path.length - 1);
        remaining.delete(key);
      }
    }
  }

  if (targets.length === 0) {
    for (let c = 1; c < Math.min(26, weeks.length); c++) {
      if (curR < weeks[c].contributionDays.length) {
        curC = c;
        path.push({ c: curC, r: curR });
      }
    }
  }

  for (let s = 0; s < 4; s++) {
    const maxRHere = (weeks[curC]?.contributionDays.length || 1) - 1;
    if (curC + 1 < weeks.length && curR < weeks[curC + 1].contributionDays.length) {
      curC += 1;
    } else if (curR + 1 <= maxRHere) {
      curR += 1;
    } else if (curR - 1 >= 0) {
      curR -= 1;
    }
    path.push({ c: curC, r: curR });
  }

  const maxEat = Math.max(1, ...eatStep.values());
  const minLen = Math.max(20, path.length + 5, Math.ceil(maxEat / 0.88) + 2);
  while (path.length < minLen) {
    path.push({ c: curC, r: curR });
  }

  return { path, eatStep };
}

function renderActivitySvg(calendar, streaks) {
  const weeks = calendar.weeks.slice(-26);
  const levelColors = {
    NONE: '#1b1f25',
    FIRST_QUARTILE: '#0e4429',
    SECOND_QUARTILE: '#006d32',
    THIRD_QUARTILE: '#26a641',
    FOURTH_QUARTILE: '#39d353',
  };

  const cell = 14;
  const gap = 4;
  const step = cell + gap;
  const startX = 28;
  const startY = 72;

  const { path, eatStep } = buildSnakePath(weeks);
  const L = path.length;
  const dur = Math.max(9, Math.min(24, +(L * 0.11).toFixed(1)));

  const cells = weeks
    .flatMap((w, wi) =>
      w.contributionDays.map((d, di) => {
        const x = startX + wi * step;
        const y = startY + di * step;
        const fill = levelColors[d.contributionLevel] || levelColors.NONE;
        const eatIdx = eatStep.get(`${wi},${di}`);
        const eatAnim =
          eatIdx !== undefined && fill !== levelColors.NONE
            ? `<animate attributeName="fill" values="${fill};${fill};${levelColors.NONE};${levelColors.NONE};${fill}" keyTimes="0;${((eatIdx - 0.35) / (L - 1)).toFixed(4)};${(eatIdx / (L - 1)).toFixed(4)};0.9600;1" dur="${dur}s" repeatCount="indefinite"/>`
            : '';
        return `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${fill}">${eatAnim}<title>${esc(d.date)}: ${d.contributionCount}</title></rect>`;
      })
    )
    .join('');

  const segments = [
    { lag: 4, size: 6, rx: 2, fill: '#006d32', opacity: 0.5, stroke: 'none' },
    { lag: 3, size: 8, rx: 2, fill: '#26a641', opacity: 0.7, stroke: 'none' },
    { lag: 2, size: 9.6, rx: 2.5, fill: '#26a641', opacity: 0.85, stroke: 'none' },
    { lag: 1, size: 11, rx: 3, fill: '#39d353', opacity: 0.95, stroke: 'none' },
    { lag: 0, size: 12.4, rx: 3.5, fill: '#e5e7eb', opacity: 1, stroke: '#39d353' },
  ];

  const snakeParts = segments
    .map((seg) => {
      const inset = +((cell - seg.size) / 2).toFixed(2);
      const xs = path.map((_, i) => startX + path[Math.max(0, i - seg.lag)].c * step + inset).join(';');
      const ys = path.map((_, i) => startY + path[Math.max(0, i - seg.lag)].r * step + inset).join(';');
      const x0 = startX + path[0].c * step + inset;
      const y0 = startY + path[0].r * step + inset;
      const strokeAttr = seg.stroke !== 'none' ? ` stroke="${seg.stroke}" stroke-width="1.4"` : '';
      return `<rect x="${x0}" y="${y0}" width="${seg.size}" height="${seg.size}" rx="${seg.rx}" fill="${seg.fill}" opacity="${seg.opacity}"${strokeAttr}>
      <animate attributeName="x" values="${xs}" dur="${dur}s" repeatCount="indefinite"/>
      <animate attributeName="y" values="${ys}" dur="${dur}s" repeatCount="indefinite"/>
    </rect>`;
    })
    .join('');

  const rightX = 562;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="226" viewBox="0 0 840 226" role="img" aria-label="Contribution Activity">
  ${renderCardShell('activity', 226, '> ACTIVITY.LOG', './snake.sh --weeks=26', '26 weeks')}

  ${cells}

  <g opacity="1">
    <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.03;0.93;0.98" dur="${dur}s" repeatCount="indefinite"/>
    ${snakeParts}
  </g>

  <g transform="translate(${rightX}, 78)">
    <text x="0" y="0" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="${T.muted}">CURRENT STREAK</text>
    <text x="0" y="24" font-family="${MONO}" font-size="22" font-weight="700" fill="${T.text}">${streaks.current} days</text>

    <text x="0" y="54" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="${T.muted}">BEST STREAK</text>
    <text x="0" y="78" font-family="${MONO}" font-size="22" font-weight="700" fill="${T.accentBright}">${streaks.best} days</text>

    <text x="0" y="108" font-family="${MONO}" font-size="11" letter-spacing="1.4" fill="${T.muted}">CONTRIBUTIONS THIS YEAR</text>
    <text x="0" y="132" font-family="${MONO}" font-size="22" font-weight="700" fill="${T.text}">${calendar.totalContributions.toLocaleString('en-US')}</text>
  </g>
</svg>`;
}

function formatProviderName(provider) {
  const map = {
    INSTAGRAM: 'Instagram',
    LINKEDIN: 'LinkedIn',
    YOUTUBE: 'YouTube',
    TWITTER: 'X / Twitter',
    MASTODON: 'Mastodon',
    REDDIT: 'Reddit',
    TWITCH: 'Twitch',
    BLUESKY: 'Bluesky',
  };
  return map[provider] || provider.charAt(0) + provider.slice(1).toLowerCase();
}

function renderReadme(user, repos) {
  const shown = repos.slice(0, 4);
  const projectRows = [];
  for (let i = 0; i < shown.length; i += 2) {
    const pair = shown.slice(i, i + 2);
    const rowHtml = pair
      .map((r, idx) => {
        const n = i + idx + 1;
        return `<a href="${esc(r.url)}"><img src="./assets/project-${n}.svg" alt="${esc(r.name)}" width="49%" /></a>`;
      })
      .join('&nbsp;');
    projectRows.push(`<p align="center">\n  ${rowHtml}\n</p>`);
  }

  const projectInspectorItems = shown
    .map((r) => {
      const edges = r.languages?.edges || [];
      const total = r.languages?.totalSize || 0;
      const langSummary = edges
        .slice(0, 4)
        .map((e) => `\`${e.node.name} ${total ? Math.max(1, Math.round((e.size / total) * 100)) : 0}%\``)
        .join(' · ');
      const liveLink = r.homepageUrl?.trim() ? ` · [**Live Demo ↗**](${r.homepageUrl.trim()})` : '';
      const license = r.licenseInfo?.spdxId && r.licenseInfo.spdxId !== 'NOASSERTION' ? ` · \`${r.licenseInfo.spdxId}\`` : '';
      const desc = r.description?.trim() || 'Public GitHub repository.';
      return `- **[${r.name}](${r.url})**${liveLink}${license}\n  > ${desc}\n  > ${langSummary || '`code`'}`;
    })
    .join('\n\n');

  const contactLines = [`- **GitHub:** [@${user.login}](https://github.com/${user.login})`];
  if (user.websiteUrl?.trim()) {
    const url = user.websiteUrl.trim().startsWith('http') ? user.websiteUrl.trim() : `https://${user.websiteUrl.trim()}`;
    contactLines.push(`- **Website:** [${user.websiteUrl.trim()}](${url})`);
  }
  if (user.twitterUsername?.trim()) {
    contactLines.push(`- **X / Twitter:** [@${user.twitterUsername.trim()}](https://x.com/${user.twitterUsername.trim()})`);
  }
  for (const s of user.socialAccounts?.nodes || []) {
    if (s.url) {
      contactLines.push(`- **${formatProviderName(s.provider)}:** [${s.displayName || s.url}](${s.url})`);
    }
  }
  if (user.company?.trim()) contactLines.push(`- **Affiliation:** \`${user.company.trim()}\``);
  if (user.location?.trim()) contactLines.push(`- **Location:** \`${user.location.trim()}\``);
  contactLines.push(`- **Ping / Message:** [Open a GitHub Issue ↗](https://github.com/${user.login}/${user.login}/issues/new)`);

  return `<p align="center">
  <img src="./assets/about.svg" alt="About ${esc(user.name || user.login)}" width="100%" />
</p>

<p align="center">
  <img src="./assets/projects-header.svg" alt="Featured Projects" width="100%" />
</p>

${projectRows.join('\n')}

<p align="center">
  <img src="./assets/tech-stack.svg" alt="Tech Stack" width="100%" />
</p>

<p align="center">
  <img src="./assets/activity.svg" alt="Contribution Activity" width="100%" />
</p>

<details>
  <summary><code>&gt; ./inspect-projects.sh --verbose</code> — Detail Proyek &amp; Live Demo</summary>

${projectInspectorItems}

</details>

<details>
  <summary><code>&gt; ./connect.sh --links</code> — Kontak &amp; Sosial Media</summary>

${contactLines.join('\n')}

</details>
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

async function fetchDataUri(url, defaultMime = 'image/jpeg') {
  try {
    const res = await fetch(url);
    if (!res.ok) return '';
    const type = (res.headers.get('content-type') || defaultMime).split(';')[0].trim();
    const b64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    return `data:${type};base64,${b64}`;
  } catch {
    return '';
  }
}

async function fetchTechIcons(langs) {
  const entries = await Promise.all(
    langs.map(async (l) => {
      const path = DEVICON_PATHS[l.name];
      if (!path) return [l.name, ''];
      const uri = await fetchDataUri(
        `https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/${path}`,
        'image/svg+xml'
      );
      return [l.name, uri];
    })
  );
  return Object.fromEntries(entries.filter(([, uri]) => Boolean(uri)));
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
    homepageUrl: 'https://demo.example.com',
    url: 'https://github.com/u/Demo',
    stargazerCount: 2,
    pushedAt: new Date().toISOString(),
    licenseInfo: { spdxId: 'MIT' },
    repositoryTopics: { nodes: [] },
    languages: { totalSize: 100, edges: [{ size: 70, node: { name: 'TypeScript', color: '#3178c6' } }] },
  };
  const cardSvg = renderSingleProjectSvg(sampleRepo, 1);
  assert.ok(cardSvg.startsWith('<svg ') && cardSvg.endsWith('</svg>'));
  assert.ok(cardSvg.includes('LMS &amp; Forum'));
  assert.ok(cardSvg.includes('>live<'));
  assert.ok(cardSvg.includes('<animate attributeName="stroke-dasharray"'));

  const hdrSvg = renderProjectsHeaderSvg(4);
  assert.ok(hdrSvg.includes('<animate attributeName="width"'));

  const mockWeeks = [
    {
      contributionDays: [
        { date: '2026-12-01', contributionCount: 3, contributionLevel: 'SECOND_QUARTILE' },
        { date: '2026-12-02', contributionCount: 0, contributionLevel: 'NONE' },
        { date: '2026-12-03', contributionCount: 5, contributionLevel: 'THIRD_QUARTILE' },
      ],
    },
    {
      contributionDays: [
        { date: '2026-12-08', contributionCount: 0, contributionLevel: 'NONE' },
        { date: '2026-12-09', contributionCount: 2, contributionLevel: 'FIRST_QUARTILE' },
      ],
    },
  ];
  const { path: sp, eatStep } = buildSnakePath(mockWeeks);
  assert.equal(eatStep.size, 3);
  for (let i = 1; i < sp.length; i++) {
    assert.ok(Math.abs(sp[i].c - sp[i - 1].c) + Math.abs(sp[i].r - sp[i - 1].r) <= 1);
    assert.ok(sp[i].r < mockWeeks[sp[i].c].contributionDays.length);
  }
  const actSvg = renderActivitySvg({ totalContributions: 10, weeks: mockWeeks }, { current: 1, best: 2 });
  assert.ok(actSvg.includes('./snake.sh --weeks=26'));
  assert.ok(actSvg.includes('attributeName="fill"'));

  const readme = renderReadme(
    { login: 'u', name: 'User', company: 'Unilak', location: 'ID', socialAccounts: { nodes: [{ provider: 'INSTAGRAM', url: 'https://instagram.com/x', displayName: '@x' }] } },
    [sampleRepo]
  );
  assert.ok(readme.includes('<a href="https://github.com/u/Demo"><img src="./assets/project-1.svg"'));
  assert.ok(readme.includes('<details>'));
  assert.ok(readme.includes('Live Demo ↗'));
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
  const shownRepos = repos.slice(0, 4);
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
  const [avatarDataUri, iconMap] = await Promise.all([
    fetchDataUri(user.avatarUrl, 'image/jpeg'),
    fetchTechIcons(langs),
  ]);

  rmSync('assets', { recursive: true, force: true });
  mkdirSync('assets', { recursive: true });
  writeFileSync('assets/about.svg', renderAboutSvg(user, stats, avatarDataUri, repos[0]?.name));
  writeFileSync('assets/projects-header.svg', renderProjectsHeaderSvg(repos.length));
  shownRepos.forEach((repo, i) => {
    writeFileSync(`assets/project-${i + 1}.svg`, renderSingleProjectSvg(repo, i + 1));
  });
  writeFileSync('assets/tech-stack.svg', renderTechStackSvg(langs, iconMap));
  writeFileSync('assets/activity.svg', renderActivitySvg(cc.contributionCalendar, streaks));
  writeFileSync('README.md', renderReadme(user, repos));
  console.log(`Generated ${4 + shownRepos.length} interactive SVGs + README.md for ${user.login}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

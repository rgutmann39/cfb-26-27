(() => {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSpread = (n) => (n > 0 ? `+${n}` : n === 0 ? "PK" : `${n}`).replace(".0", "");
  const RESULT_TEXT = {
    win: "Covered ✓", loss: "Didn't cover ✗", push: "Push",
    "live-win": "Live: covering", "live-loss": "Live: not covering", "live-push": "Live: on the number",
    pending: "Upcoming", void: "Game canceled", none: "No pick",
  };
  const MARK = { win: "✓", loss: "✗", push: "P", "live-win": "✓", "live-loss": "✗", "live-push": "P" };

  function logo(team, cls = "logo") {
    if (!team || !team.logo) return `<span class="logo-fallback">${esc(team?.abbr || "?")}</span>`;
    // Dark-background logo variant first; fall back to the standard logo, then to the abbreviation.
    return `<img class="${cls}" src="${esc(team.logo_dark || team.logo)}" alt="${esc(team.name)}" loading="lazy"
      data-fallback="${esc(team.logo)}" data-abbr="${esc(team.abbr || "")}">`;
  }

  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset) return;
    if (img.dataset.fallback && img.src !== img.dataset.fallback) {
      img.src = img.dataset.fallback;
      img.dataset.fallback = "";
    } else {
      const span = document.createElement("span");
      span.className = "logo-fallback";
      span.textContent = img.dataset.abbr || "?";
      img.replaceWith(span);
    }
  }, true);

  function shortName(name, all) {
    const parts = name.split(/\s+/);
    if (parts.length < 2) return name;
    const candidate = `${parts[0]} ${parts[parts.length - 1][0]}.`;
    const clash = all.filter((n) => n !== name && n.split(/\s+/)[0] === parts[0] && n.split(/\s+/).pop()[0] === parts[parts.length - 1][0]);
    return clash.length ? name : candidate;
  }

  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const stampFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

  function renderScoreboard(data) {
    const games = data.games;
    const final = games.filter((g) => g.state === "post").length;
    const live = games.filter((g) => g.state === "in").length;
    const awarded = games.filter((g) => g.state === "post").reduce((s, g) => s + g.points, 0);
    const next = games.find((g) => g.state === "pre");
    const leader = data.players[0];
    const leaders = data.players.filter((p) => p.rank === 1);
    const cells = [
      ["Games final", `${final}<small> / ${games.length}</small>`],
      ["Live now", `${live}`],
      ["Points decided", `${awarded}<small> / ${data.total_points}</small>`],
      ["Leader", leader ? (leaders.length > 1 ? `${leaders.length}-way tie` : esc(leader.name.split(" ")[0])) : "—"],
      ["Next kickoff", next ? `${dayFmt.format(new Date(next.date)).replace(/^\w+, /, "")}<small> ${timeFmt.format(new Date(next.date))}</small>` : "—"],
    ];
    $("#scoreboard").innerHTML = cells
      .map(([k, v]) => `<div class="sb-cell"><div class="k">${k}</div><div class="v">${v}</div></div>`)
      .join("");
  }

  function renderLeaderboard(data) {
    const max = Math.max(1, ...data.players.map((p) => p.max_points));
    const head = `<li class="lb-row head" aria-hidden="true"><span>Rank</span><span>Player</span><span class="h-bar">Progress</span><span style="text-align:right">Pts</span><span style="text-align:right">W–L–P</span><span class="h-pct" style="text-align:right">Win %</span></li>`;
    const rows = data.players.map((p) => {
      const r = p.record;
      const pct = p.pct == null ? "—" : (p.pct * 100).toFixed(0) + "%";
      const rankCls = p.rank <= 3 ? ` r${p.rank}` : "";
      return `<li class="lb-row${p.rank === 1 ? " leader" : ""}">
        <span class="rank${rankCls}" aria-label="Rank ${p.rank}">${p.tied ? "T" : ""}${p.rank}</span>
        <span class="lb-name" title="${esc(p.name)}">${esc(p.name)}</span>
        <div class="bar" role="img" aria-label="${p.points} points earned, up to ${p.max_points} possible">
          <div class="possible" style="width:${(p.max_points / max) * 100}%"></div>
          <div class="earned" style="width:${(p.points / max) * 100}%"></div>
        </div>
        <span class="lb-pts">${p.points}<small>max ${p.max_points}</small></span>
        <span class="lb-rec"><span class="w">${r.win}</span>–<span class="l">${r.loss}</span>–${r.push}</span>
        <span class="lb-pct">${pct}</span>
      </li>`;
    });
    $("#leaderboard").innerHTML = head + rows.join("");
  }

  function gameCell(g) {
    const [a, b] = g.teams;
    const scored = g.state === "in" || g.state === "post";
    const side = (t) => {
      const cls = g.state === "post" && g.cover ? (g.cover === t.name ? " covered" : g.cover === "push" ? "" : " lost") : "";
      const rank = t.rank ? `<span class="vs">${t.rank}</span> ` : "";
      return `<span class="side${cls}">${logo(t)}${rank}<span class="nm">${esc(t.abbr || t.name)}</span>${scored ? `<span class="sc">${t.score}</span>` : ""}</span>`;
    };
    let status;
    if (g.state === "post") status = `<span class="final">FINAL</span>`;
    else if (g.state === "in") status = `<span class="live-tag">LIVE</span> ${esc(g.detail)}`;
    else if (g.state === "void") status = `<span class="final">CANCELED</span>`;
    else status = timeFmt.format(new Date(g.date));
    const line = g.line ? `<span class="line">${esc(g.line.favorite)} ${fmtSpread(g.line.spread)}</span>` : "";
    return `<div class="game">
      <div class="bowl" title="${esc(g.bowl)}">${esc(g.bowl)}</div>
      <span class="pts-badge" title="Worth ${g.points} point${g.points === 1 ? "" : "s"}">${g.points} pt${g.points === 1 ? "" : "s"}</span>
      <div class="matchup">${side(a)}<span class="vs">vs</span>${side(b)}</div>
      <div class="status">${status}${line}</div>
    </div>`;
  }

  function renderGrid(data) {
    const players = data.players;
    const names = players.map((p) => p.name);
    let html = `<thead><tr><th class="game-h" scope="col">Game · line · points</th>${players
      .map((p) => `<th scope="col" title="${esc(p.name)}">${esc(shortName(p.name, names))}<span class="pl-pts">${p.points}</span></th>`)
      .join("")}</tr></thead><tbody>`;

    let lastDay = "";
    for (const g of data.games) {
      const day = dayFmt.format(new Date(g.date));
      if (day !== lastDay) {
        html += `<tr class="day"><td colspan="${players.length + 1}">${esc(day)}</td></tr>`;
        lastDay = day;
      }
      html += `<tr class="${g.state === "post" ? "is-final" : ""}"><th scope="row">${gameCell(g)}</th>`;
      for (const p of players) {
        const pick = p.picks[g.id] || { result: "none" };
        const team = g.teams.find((t) => t.name === pick.team);
        const mark = MARK[pick.result] ? `<span class="mark" aria-hidden="true">${MARK[pick.result]}</span>` : "";
        html += `<td class="cell"><div class="pick ${pick.result}" tabindex="0" data-player="${esc(p.name)}" data-game="${esc(g.id)}"
          aria-label="${esc(p.name)}: ${esc(pick.team || "no pick")} ${pick.spread != null ? fmtSpread(pick.spread) : ""}, ${RESULT_TEXT[pick.result] || ""}">
          ${team ? logo(team) : "—"}${mark}</div></td>`;
      }
      html += "</tr>";
    }
    $("#grid").innerHTML = html + "</tbody>";
  }

  let current = null;

  function wireTooltip() {
    const tip = $("#tooltip");

    const show = (el, x, y) => {
      const g = current.games.find((x) => x.id === el.dataset.game);
      const p = current.players.find((x) => x.name === el.dataset.player);
      if (!g || !p) return;
      const pick = p.picks[g.id] || { result: "none" };
      const res = pick.result.replace("live-", "");
      const pts = pick.result === "win" ? `+${g.points}` : pick.result === "loss" || pick.result === "push" ? "+0" : `${g.points} pt${g.points === 1 ? "" : "s"} at stake`;
      const [a, b] = g.teams;
      const score = g.state === "pre" ? dayFmt.format(new Date(g.date)) + " · " + timeFmt.format(new Date(g.date)) : `${a.abbr} ${a.score} – ${b.score} ${b.abbr} · ${esc(g.detail)}`;
      tip.innerHTML = `<b>${esc(p.name)}</b>
        ${pick.team ? `${esc(pick.team)} ${fmtSpread(pick.spread)}` : "No pick"}<br>
        <span class="r-${esc(res)}">${RESULT_TEXT[pick.result] || ""}</span> <span class="muted">(${pts})</span><br>
        <span class="muted">${esc(g.bowl)}<br>${score}</span>`;
      tip.hidden = false;
      const r = tip.getBoundingClientRect();
      const left = Math.min(window.innerWidth - r.width - 8, x + 14);
      const top = y + r.height + 20 > window.innerHeight ? y - r.height - 12 : y + 16;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${Math.max(8, top)}px`;
    };
    const grid = $("#grid");
    grid.addEventListener("mousemove", (e) => {
      const el = e.target.closest(".pick");
      if (el) show(el, e.clientX, e.clientY); else tip.hidden = true;
    });
    grid.addEventListener("mouseleave", () => (tip.hidden = true));
    grid.addEventListener("focusin", (e) => {
      const el = e.target.closest(".pick");
      if (!el) return;
      const r = el.getBoundingClientRect();
      show(el, r.right, r.bottom);
    });
    grid.addEventListener("focusout", () => (tip.hidden = true));
  }

  function scrollToNow(data) {
    // Start the grid near the most recent / live games so the newest results are in view.
    const idx = data.games.findIndex((g) => g.state !== "post");
    if (idx <= 2) return;
    const wrap = $("#grid-wrap");
    const rows = [...wrap.querySelectorAll("tbody tr:not(.day)")];
    const row = rows[Math.max(0, idx - 2)];
    if (row) wrap.scrollTop = row.offsetTop - wrap.querySelector("thead").offsetHeight - 30;
  }

  async function load() {
    const res = await fetch(`data.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`data.json: HTTP ${res.status}`);
    return res.json();
  }

  async function render(first) {
    try {
      const data = await load();
      current = data;
      renderScoreboard(data);
      renderLeaderboard(data);
      renderGrid(data);
      if (first) {
        wireTooltip();
        scrollToNow(data);
      }
      $("#updated").textContent = `Scores last updated ${stampFmt.format(new Date(data.generated_at))}.`;
    } catch (err) {
      console.error(err);
      $("#updated").textContent = "Couldn't load the latest data. Try refreshing in a minute.";
    }
  }

  render(true);
  // Pick up new deploys while the tab stays open.
  setInterval(() => render(false), 5 * 60 * 1000);
})();

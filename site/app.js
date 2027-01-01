(() => {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSpread = (n) => (n > 0 ? `+${n}` : n === 0 ? "PK" : `${n}`).replace(".0", "").replace("-", "−");
  const plural = (n) => `${n} pt${n === 1 ? "" : "s"}`;
  // Only final games are graded; upcoming and in-progress picks stay neutral.
  const RESULT_TEXT = { win: "Covered ✓", loss: "Didn't cover ✗", push: "Push", pending: "Not final yet", void: "Game canceled", none: "No pick", open: "Picks not in yet" };
  const MARK = { win: "✓", loss: "✗", push: "P" };

  function logo(team, cls = "logo") {
    if (team && !team.espn_id) return `<span class="logo-fallback" aria-hidden="true">?</span>`; // team not decided yet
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

  /** Short, unique initials per player: "Jacob William Stotzky" → "JWS", "Sam N" → "SN". */
  function initialsFor(names) {
    const words = (n) => n.split(/\s+/).filter(Boolean);
    const out = {};
    const tryKeys = [
      (w) => w.map((x) => x[0]).join("").slice(0, 3),
      (w) => w[0].slice(0, 2) + (w.length > 1 ? w[w.length - 1][0] : ""),
      (w) => w[0].slice(0, 3),
    ];
    for (const f of tryKeys) {
      const pending = names.filter((n) => !out[n]);
      const keys = pending.map((n) => f(words(n)).toUpperCase());
      pending.forEach((n, i) => {
        const k = keys[i];
        const clash = keys.filter((x) => x === k).length > 1 || Object.values(out).includes(k);
        if (!clash) out[n] = k;
      });
    }
    names.forEach((n, i) => { if (!out[n]) out[n] = words(n)[0].slice(0, 2).toUpperCase() + (i + 1); });
    return out;
  }

  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const stampFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

  function renderScoreboard(data) {
    const games = data.games;
    const final = games.filter((g) => g.state === "post").length;
    const awarded = games.filter((g) => g.state === "post").reduce((s, g) => s + g.points, 0);
    const next = games.find((g) => g.state === "pre");
    const leaders = data.players.filter((p) => p.rank === 1);
    const cells = [
      ["Games final", `${final}<small> / ${games.length}</small>`],
      ["Points decided", `${awarded}<small> / ${data.total_points}</small>`],
      ["Leader", leaders.length > 1 ? `${leaders.length}-way tie` : leaders.length ? esc(leaders[0].name.split(" ")[0]) : "—"],
      ["Next kickoff", next ? `${dayFmt.format(new Date(next.date)).replace(/^\w+, /, "")}<small> ${timeFmt.format(new Date(next.date))}</small>` : "—"],
    ];
    $("#scoreboard").innerHTML = cells
      .map(([k, v]) => `<div class="sb-cell"><div class="k">${k}</div><div class="v">${v}</div></div>`)
      .join("");
  }

  function renderLeaderboard(data, initials) {
    const max = Math.max(1, ...data.players.map((p) => p.max_points));
    const head = `<li class="lb-row head" aria-hidden="true"><span>#</span><span>Player</span><span class="h-bar">Progress</span><span class="num">Pts</span><span class="num">W–L–P</span><span class="h-pct num">Win %</span></li>`;
    const rows = data.players.map((p) => {
      const r = p.record;
      const pct = p.pct == null ? "—" : (p.pct * 100).toFixed(0) + "%";
      const rankCls = p.rank <= 3 ? ` r${p.rank}` : "";
      return `<li class="lb-row${p.rank === 1 ? " leader" : ""}">
        <span class="rank${rankCls}" aria-label="Rank ${p.rank}">${p.tied ? "T" : ""}${p.rank}</span>
        <span class="lb-name" title="${esc(p.name)}"><span class="ini" aria-hidden="true">${esc(initials[p.name])}</span>${esc(p.name)}</span>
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
    const showScore = g.state === "post" || g.state === "in";
    const row = (t) => {
      const cls = g.state === "post" && g.cover && g.cover !== "push" ? (g.cover === t.name ? " covered" : " lost") : "";
      return `<div class="t${cls}">${logo(t)}<span class="ab">${esc(t.abbr || t.name)}</span>${showScore && t.score != null ? `<span class="sc">${t.score}</span>` : ""}</div>`;
    };
    const fav = g.line ? g.teams.find((t) => t.name === g.line.favorite) : null;
    const line = g.line ? `${esc(fav?.abbr || g.line.favorite)} ${fmtSpread(g.line.spread)}` : "";
    let status = "";
    if (g.state === "in") status = `<div class="st live"><span class="dot" aria-hidden="true"></span>${esc(g.detail || "Live")}</div>`;
    else if (g.state === "post") status = `<div class="st">Final</div>`;
    else if (g.state === "void") status = `<div class="st">Canceled</div>`;
    else status = `<div class="st">${timeFmt.format(new Date(g.date))}</div>`;
    return `<div class="g" data-game="${esc(g.id)}">
      <div class="bowl">${esc(g.bowl)}</div>
      ${row(g.teams[0])}${row(g.teams[1])}
      <div class="meta"><span>${line}</span><span class="pts" title="Worth ${plural(g.points)}">${g.points}pt</span></div>
      ${status}
    </div>`;
  }

  function renderGrid(data, initials) {
    // Same order as the leaderboard: rank 1 in the far-left player column.
    const players = data.players;
    let html = `<colgroup><col class="c-game">${players.map(() => "<col>").join("")}</colgroup>
      <thead><tr><th class="game-h" scope="col">Game</th>${players
        .map((p) => `<th scope="col" class="ph${p.rank === 1 ? " lead" : ""}" title="${esc(p.name)} · ${plural(p.points)}"><span class="pi">${esc(initials[p.name])}</span><span class="pp">${p.points}</span></th>`)
        .join("")}</tr></thead><tbody>`;

    let lastDay = "";
    for (const g of data.games) {
      const day = dayFmt.format(new Date(g.date));
      if (day !== lastDay) {
        html += `<tr class="day"><td colspan="${players.length + 1}">${esc(day)}</td></tr>`;
        lastDay = day;
      }
      html += `<tr class="${g.state === "post" ? "is-final" : g.state === "in" ? "is-live" : ""}"><th scope="row">${gameCell(g)}</th>`;
      for (const p of players) {
        const pick = p.picks[g.id] || { result: "none" };
        const team = g.teams.find((t) => t.name === pick.team);
        const mark = MARK[pick.result] ? `<span class="mark" aria-hidden="true">${MARK[pick.result]}</span>` : "";
        html += `<td class="cell"><div class="pick ${pick.result}" tabindex="0" data-player="${esc(p.name)}" data-game="${esc(g.id)}"
          aria-label="${esc(p.name)}: ${pick.team ? `${esc(pick.team)} ${fmtSpread(pick.spread)}, ` : ""}${RESULT_TEXT[pick.result] || ""}">${team ? logo(team) : "—"}${mark}</div></td>`;
      }
      html += "</tr>";
    }
    $("#grid").innerHTML = html + "</tbody>";
  }

  let current = null;

  function scoreLine(g) {
    const [a, b] = g.teams;
    if (g.state === "post" || g.state === "in") return `${esc(a.abbr)} ${a.score} – ${b.score} ${esc(b.abbr)} · ${esc(g.detail || (g.state === "post" ? "Final" : "Live"))}`;
    return `${dayFmt.format(new Date(g.date))} · ${timeFmt.format(new Date(g.date))}`;
  }

  function wireTooltip() {
    const tip = $("#tooltip");
    let pinned = null;

    const place = (x, y) => {
      tip.hidden = false;
      const r = tip.getBoundingClientRect();
      const left = Math.min(window.innerWidth - r.width - 8, x + 12);
      const top = y + r.height + 20 > window.innerHeight ? y - r.height - 12 : y + 14;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${Math.max(8, top)}px`;
    };

    const contentFor = (el) => {
      const g = current.games.find((x) => x.id === el.dataset.game);
      if (!g) return null;
      const lineTxt = g.line ? `${esc(g.line.favorite)} ${fmtSpread(g.line.spread)}` : "TBD";
      if (!el.dataset.player) {
        return `<b>${esc(g.bowl)}</b>${esc(g.teams[0].name)} vs ${esc(g.teams[1].name)}<br>
          <span class="muted">Line: ${lineTxt} · worth ${plural(g.points)}<br>${scoreLine(g)}</span>`;
      }
      const p = current.players.find((x) => x.name === el.dataset.player);
      if (!p) return null;
      const pick = p.picks[g.id] || { result: "none" };
      const pts = pick.result === "win" ? `+${g.points}` : pick.result === "loss" || pick.result === "push" ? "+0" : `${plural(g.points)} at stake`;
      return `<b>${esc(p.name)}</b>
        ${pick.team ? `${esc(pick.team)} ${fmtSpread(pick.spread)}` : RESULT_TEXT[pick.result]}<br>
        <span class="r-${esc(pick.result)}">${pick.team ? RESULT_TEXT[pick.result] || "" : ""}</span> <span class="muted">(${pts})</span><br>
        <span class="muted">${esc(g.bowl)}<br>${scoreLine(g)}</span>`;
    };

    const target = (e) => e.target.closest(".pick, .g");
    const show = (el, x, y) => {
      const html = contentFor(el);
      if (!html) return;
      tip.innerHTML = html;
      place(x, y);
    };

    const grid = $("#grid");
    grid.addEventListener("mousemove", (e) => {
      if (pinned) return;
      const el = target(e);
      if (el) show(el, e.clientX, e.clientY); else tip.hidden = true;
    });
    grid.addEventListener("mouseleave", () => { if (!pinned) tip.hidden = true; });
    // Tap (phones) pins the tooltip; tapping again or elsewhere closes it.
    document.addEventListener("click", (e) => {
      const el = e.target.closest && target(e);
      if (el && el !== pinned) {
        pinned = el;
        const r = el.getBoundingClientRect();
        show(el, Math.min(r.left, window.innerWidth - 240), r.bottom);
      } else {
        pinned = null;
        tip.hidden = true;
      }
    });
    window.addEventListener("scroll", () => { if (pinned) { pinned = null; tip.hidden = true; } }, { passive: true });
    grid.addEventListener("focusin", (e) => {
      const el = e.target.closest(".pick");
      if (!el) return;
      const r = el.getBoundingClientRect();
      show(el, r.left, r.bottom);
    });
    grid.addEventListener("focusout", () => { if (!pinned) tip.hidden = true; });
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
      const initials = initialsFor(data.players.map((p) => p.name));
      renderScoreboard(data);
      renderLeaderboard(data, initials);
      renderGrid(data, initials);
      if (first) wireTooltip();
      $("#updated").textContent = data.season_over
        ? `Season complete. These are the final standings (last updated ${stampFmt.format(new Date(data.generated_at))}).`
        : `Scores last updated ${stampFmt.format(new Date(data.generated_at))}. Checks for new scores every 10 minutes.`;
    } catch (err) {
      console.error(err);
      $("#updated").textContent = "Couldn't load the latest data. Try refreshing in a minute.";
    }
  }

  render(true);
  // Pick up new deploys while the tab stays open.
  setInterval(() => render(false), 5 * 60 * 1000);
})();

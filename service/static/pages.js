/* Overview, activity and password pages. */
"use strict";

state.chart = "year";
state.latency = [];
state.kind = "";
state.logQuery = "";

const STOPS = [
  ["Commit", "Code, manifests and user stories live in one GitHub repository. Work is planned as 11 stories across 3 sprints."],
  ["Checks", "GitHub Actions lints with flake8 and runs the unit tests against PostgreSQL on every push and pull request to main."],
  ["Image", "The Dockerfile builds a slim Python 3.9 image that runs as a non-root user and serves with gunicorn."],
  ["Cluster", "Kubernetes runs the service and its database. The Tekton pipeline run of 29 October 2026 passed all 6 tasks."],
  ["Live", "This is the service you are using now. The dot shows the answer from its health check."],
];

/* ---------- health ---------- */
function drawLatency() {
  const holder = document.getElementById("spark");
  if (!holder || !state.latency.length) return;
  const most = Math.max(10, ...state.latency);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 290 60");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("points", state.latency.map((ms, i) => `${i * 10},${56 - (ms / most) * 50}`).join(" "));
  svg.append(line);
  holder.replaceChildren(svg);
  const last = state.latency[state.latency.length - 1];
  const average = Math.round(state.latency.reduce((sum, ms) => sum + ms, 0) / state.latency.length);
  document.getElementById("spark-text").textContent = `Last answer ${last} ms. Average of ${state.latency.length}: ${average} ms.`;
}

async function checkHealth() {
  const result = await call("/health");
  state.healthy = result.ok;
  if (result.ok) state.latency = [...state.latency, result.ms].slice(-30);
  const dot = document.getElementById("live-dot");
  if (dot) dot.className = `dot ${result.ok ? "up" : "down"}`;
  const word = document.getElementById("live-word");
  if (word) word.textContent = result.ok ? "Live: healthy" : "Live: not answering";
  drawLatency();
}

setInterval(() => { if (document.getElementById("live-dot") && !document.hidden) checkHealth(); }, 3000);

/* ---------- overview ---------- */
function deliveryLine() {
  const detail = h("p", { class: "panel" }, STOPS[state.stop][1]);
  const buttons = STOPS.map(([name], index) => h("button", {
    class: "stop", "aria-pressed": String(index === state.stop),
    onclick: () => {
      state.stop = index;
      detail.textContent = STOPS[index][1];
      buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    },
  },
  h("span", { class: "dot", id: index === 4 ? "live-dot" : null }),
  h("span", { id: index === 4 ? "live-word" : null }, name)));
  return h("section", { class: "block" }, h("h2", {}, "How a change reaches this service"), h("div", { class: "route" }, buttons), detail);
}

/* Click a bar to see the accounts behind it */
function chart() {
  const holder = h("div", { class: "panel" });
  const draw = () => {
    const byYear = state.chart === "year";
    const counts = {};
    state.accounts.forEach((a) => {
      const key = byYear ? a.date_joined.slice(0, 4) : a.email.split("@").pop().toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    });
    const keys = byYear ? Object.keys(counts).sort() : Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 8);
    const most = Math.max(1, ...Object.values(counts));
    const bars = keys.map((key) => {
      const fill = h("i", {});
      fill.style.height = `${Math.round((counts[key] / most) * 130)}px`;
      return h("button", { class: "bar", title: `Show ${plural(counts[key], "account")}`, onclick: () => {
        state.query = byYear ? "" : `@${key}`;
        state.year = byYear ? key : "";
        state.phone = "";
        state.page = 0;
        location.hash = "#accounts";
      } }, String(counts[key]), fill, key);
    });
    const toggle = [["year", "Year joined"], ["domain", "Email domain"]].map(([id, label]) =>
      h("button", { "aria-pressed": String(state.chart === id), onclick: () => { state.chart = id; draw(); } }, label));
    holder.replaceChildren(h("div", { class: "head" }, h("h2", {}, "Accounts by"), h("div", { class: "chips" }, toggle)),
      bars.length ? h("div", { class: "bars" }, bars) : h("p", { class: "muted" }, "Add an account to see the chart."),
      h("p", { class: "muted" }, bars.length ? "Select a bar to see those accounts." : ""));
  };
  draw();
  return holder;
}

function sharedEmails() {
  const seen = {};
  state.accounts.forEach((a) => { const key = a.email.toLowerCase(); seen[key] = (seen[key] || 0) + 1; });
  return Object.keys(seen).filter((key) => seen[key] > 1);
}

async function overview() {
  await loadAccounts();
  const year = String(new Date().getFullYear());
  const joined = state.accounts.filter((a) => a.date_joined.startsWith(year)).length;
  const phones = state.accounts.filter((a) => a.phone_number).length;
  const newest = [...state.accounts].sort((a, b) => b.id - a.id).slice(0, 5);
  const shared = sharedEmails();
  setTimeout(checkHealth, 0);
  return [
    h("div", { class: "head" }, h("h1", {}, "Overview"), isAdmin() ? h("button", { class: "primary", onclick: () => editAccount() }, "New account") : null),
    h("p", { class: "lede" }, state.accounts.length
      ? `${plural(state.accounts.length, "customer account")}. ${joined} joined in ${year}, and ${phones} gave a phone number.`
      : "No customer accounts yet."),
    shared.length ? h("p", { class: "notice" }, `${plural(shared.length, "email address")} used by more than one account. `,
      h("button", { class: "link", onclick: () => { state.query = shared[0]; state.year = state.phone = ""; location.hash = "#accounts"; } }, "Review the first")) : null,
    deliveryLine(),
    h("div", { class: "split" }, chart(),
      h("div", { class: "panel" }, h("h2", {}, "Newest accounts"),
        newest.length ? h("ul", { class: "plain" }, newest.map((a) => h("li", {},
          h("button", { class: "link", onclick: () => showAccount(a) }, a.name), h("div", { class: "muted" }, a.email))))
          : h("p", { class: "muted" }, "Nothing here yet."))),
    h("section", { class: "block panel" }, h("h2", {}, "Health check response time"),
      h("div", { id: "spark", class: "spark" }), h("p", { id: "spark-text", class: "muted" }, "Measuring every 3 seconds.")),
  ];
}

/* ---------- activity ---------- */
const KINDS = [["", "Everything"], ["created", "Created"], ["updated", "Updated"], ["deleted", "Deleted"], ["signed", "Sign-ins"], ["user", "Users and passwords"]];
const kindOf = (action) => (/user|password|setup/.test(action) ? "user" : action.split(" ")[0]);

async function activity() {
  const result = await api("/api/activity", "GET");
  const events = result.ok ? result.data.events : [];
  const holder = h("div", {});
  const chips = h("div", { class: "chips" });
  const draw = () => {
    chips.replaceChildren(...KINDS.map(([id, label]) => h("button", { "aria-pressed": String(state.kind === id),
      onclick: () => { state.kind = id; draw(); } }, label)));
    const needle = state.logQuery.toLowerCase();
    const rows = events.filter((e) => (!state.kind || kindOf(e.action) === state.kind) && `${e.actor} ${e.detail}`.toLowerCase().includes(needle));
    holder.replaceChildren(rows.length ? h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "When"), h("th", {}, "Who"), h("th", {}, "What happened"))),
      h("tbody", {}, rows.map((e) => h("tr", {}, h("td", {}, new Date(e.at).toLocaleString()), h("td", {}, e.actor), h("td", {}, e.detail))))))
      : h("div", { class: "scroll empty" }, events.length ? "Nothing matches these filters." : "Nothing has happened yet. Create an account and it appears here."));
  };
  draw();
  return [
    h("div", { class: "head" }, h("h1", {}, "Activity"), h("button", { onclick: render }, "Refresh")),
    h("p", { class: "lede" }, "The last 100 sign-ins and account changes."),
    h("div", { class: "toolbar" }, chips, h("input", { type: "search", "aria-label": "Search activity", placeholder: "Search by person or account",
      value: state.logQuery, oninput: (e) => { state.logQuery = e.target.value; draw(); } })),
    holder,
  ];
}

/* ---------- my password ---------- */
async function profile() {
  const current = h("input", { id: "cur", type: "password", required: true, autocomplete: "current-password" });
  const next = h("input", { id: "new", type: "password", required: true, minlength: 8, autocomplete: "new-password" });
  const again = h("input", { id: "again", type: "password", required: true, minlength: 8, autocomplete: "new-password" });
  const meter = h("p", { class: "muted" }, "At least 8 characters.");
  next.addEventListener("input", () => {
    const length = next.value.length;
    meter.textContent = length < 8 ? `${8 - length} more characters needed.` : length < 14 ? "Good. A longer phrase is stronger." : "Strong length.";
  });
  const save = async (event) => {
    event.preventDefault();
    if (next.value !== again.value) return toast("The two new passwords differ", true);
    const result = await api("/api/password", "POST", { current: current.value, password: next.value });
    if (!result.ok) return toast(why(result), true);
    state.session = result.data;
    event.target.reset();
    return toast("Password changed. Your other sessions are signed out.");
  };
  return [
    h("div", { class: "head" }, h("h1", {}, "My password")),
    h("form", { class: "panel narrow", onsubmit: save },
      h("div", { class: "field" }, h("label", { for: "cur" }, "Current password"), current),
      h("div", { class: "field" }, h("label", { for: "new" }, "New password"), next, meter),
      h("div", { class: "field" }, h("label", { for: "again" }, "New password again"), again),
      h("button", { class: "primary", type: "submit" }, "Change password")),
  ];
}

Object.assign(VIEWS, { overview, activity, profile });

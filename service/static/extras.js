/* Command palette, keyboard shortcuts and the guided tour. */
"use strict";

/* ---------- command palette ---------- */
function commands() {
  const pages = PAGES.filter(([id]) => canSee(id)).map(([id, label]) => ({ label: `Go to ${label}`, run: () => { location.hash = `#${id}`; } }));
  const actions = [
    isAdmin() ? { label: "New account", run: () => editAccount() } : null,
    isAdmin() ? { label: "Import accounts from CSV", run: importCsv } : null,
    { label: "Export all accounts to CSV", run: async () => { await loadAccounts(); exportCsv(state.accounts); } },
    { label: "Switch theme", run: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") },
    { label: "Start the guided tour", run: startTour },
    { label: "Show keyboard shortcuts", run: showShortcuts },
    state.session.auth_required ? { label: "Sign out", run: signOut } : null,
  ].filter(Boolean);
  const people = state.accounts.map((a) => ({ label: a.name, hint: a.email, run: () => showAccount(a) }));
  return { base: [...pages, ...actions], people };
}

async function openPalette() {
  if (!state.session.user || document.querySelector("dialog")) return;
  await loadAccounts();
  if (document.querySelector("dialog")) return;
  const { base, people } = commands();
  let found = [];
  let at = 0;
  const list = h("ul", { class: "plain results", role: "listbox" });
  const input = h("input", { type: "text", "aria-label": "Search pages, actions and accounts", placeholder: "Type a page, an action or a name", autocomplete: "off" });
  const box = h("dialog", { class: "palette" }, input, list);
  const run = (item) => { box.close(); box.remove(); item.run(); };
  const draw = () => {
    list.replaceChildren(...(found.length ? found.map((item, i) => h("li", { role: "option", "aria-selected": String(i === at),
      onclick: () => run(item) }, item.label, item.hint ? h("span", { class: "muted" }, ` ${item.hint}`) : null))
      : [h("li", { class: "muted" }, "Nothing matches. Try a page name or part of a customer's name.")]));
  };
  const filter = () => {
    const needle = input.value.trim().toLowerCase();
    found = (needle ? [...base, ...people] : base).filter((item) => `${item.label} ${item.hint || ""}`.toLowerCase().includes(needle)).slice(0, 9);
    at = 0;
    draw();
  };
  input.addEventListener("input", filter);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % Math.max(1, found.length);
      draw();
    } else if (e.key === "Enter" && found[at]) { e.preventDefault(); run(found[at]); }
  });
  box.addEventListener("close", () => box.remove());
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  document.body.append(box);
  box.showModal();
  filter();
  input.focus();
}

/* ---------- shortcuts ---------- */
function showShortcuts() {
  const keys = [["⌘K or Ctrl K", "Search and jump anywhere"], ["/", "Search accounts"], ["n", "New account"], ["t", "Start the guided tour"],
    ["?", "This list"], ["Esc", "Close a panel"]];
  const box = drawer(h("h2", {}, "Keyboard shortcuts"), h("dl", {}, keys.map(([key, text]) => [h("dt", {}, h("kbd", {}, key)), h("dd", {}, text)])),
    h("div", { class: "actions" }, h("button", { onclick: () => box.close() }, "Close")));
}

/* ---------- guided tour, for showing the project ---------- */
const TOUR = [
  ["overview", "The service at a glance", "Totals, the path from commit to running service, and a live health check. Select a stop on the line or a bar in the chart."],
  ["accounts", "Managing accounts", "The five operations of the REST API: create, read, update, delete and list. Search, filter, select rows, or import a CSV."],
  ["explorer", "The raw API", "Send a real request and read the status, headers and JSON. Copy it as a cURL command."],
  ["security", "Security", "Headers added by Flask-Talisman and Flask-Cors, read from a live response, plus how sign-in is protected."],
  ["delivery", "Delivery", "The Tekton pipeline and sprint plan. Replay the run to see lint and tests work side by side."],
  ["activity", "Accountability", "Each sign-in and account change is recorded with who did it and when."],
];
let tourStep = 0;

function endTour() {
  const card = document.getElementById("tour");
  if (card) card.remove();
}

function showStep(step) {
  tourStep = step;
  const [page, title, text] = TOUR[step];
  endTour();
  location.hash = `#${page}`;
  document.body.append(h("div", { id: "tour", class: "tour", role: "region", "aria-label": "Guided tour" },
    h("p", { class: "muted" }, `Step ${step + 1} of ${TOUR.length}`), h("h2", {}, title), h("p", {}, text),
    h("div", { class: "actions" },
      h("button", { disabled: step === 0, onclick: () => showStep(step - 1) }, "Back"),
      h("button", { class: "primary", onclick: () => (step === TOUR.length - 1 ? endTour() : showStep(step + 1)) }, step === TOUR.length - 1 ? "Finish" : "Next"),
      h("button", { class: "link", onclick: endTour }, "End tour"))));
}

function startTour() { showStep(0); }

/* ---------- keys ---------- */
window.addEventListener("keydown", (event) => {
  if (!state.session || !state.session.user) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); openPalette(); return; }
  if (document.querySelector("dialog") || event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
  if (event.key === "/" && route() === "accounts") { event.preventDefault(); document.getElementById("search").focus(); }
  if (event.key === "n" && isAdmin()) { event.preventDefault(); editAccount(); }
  if (event.key === "t") startTour();
  if (event.key === "?") showShortcuts();
});

/* Accounts Desk: the web interface for the Accounts service.
   All data is written with textContent, never innerHTML. */
"use strict";

const root = document.getElementById("root");
const state = { session: null, accounts: [], query: "", sort: "name", up: true, page: 0, stop: 4, healthy: null };
const PAGE_SIZE = 10;
const REPO = "https://github.com/The-Creative-Developer/devops-capstone-project";

/* ---------- helpers ---------- */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "value") el.dataset.initial = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  if (props && props.value !== undefined) el.value = props.value;
  return el;
}

function toast(message, bad) {
  const note = h("div", { class: bad ? "toast bad" : "toast" }, message);
  document.getElementById("toasts").append(note);
  setTimeout(() => note.remove(), 3500);
}

async function call(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && state.session && state.session.csrf) headers["X-CSRF-Token"] = state.session.csrf;
  const started = performance.now();
  let response;
  try {
    response = await fetch(path, { method, headers, body, credentials: "same-origin" });
  } catch (error) {
    return { ok: false, status: 0, data: { message: "The service did not answer. Check that it is running." }, headers: [], text: "", ms: 0 };
  }
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch (error) { data = null; }
  return { ok: response.ok, status: response.status, data, text, headers: [...response.headers], ms: Math.round(performance.now() - started) };
}

/* Calls the API and handles an expired session */
async function api(path, method, payload) {
  const result = await call(path, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
  if (result.status === 401 && state.session && state.session.user && path !== "/api/login") {
    toast("Your session ended. Sign in again.", true);
    await boot();
  }
  return result;
}

const why = (result) => (result.data && result.data.message) || `Request failed (${result.status})`;
const isAdmin = () => state.session.user.role === "admin";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ---------- sign in and first-run setup ---------- */
function gate() {
  const setup = state.session.setup_needed;
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const username = h("input", { id: "username", autocomplete: "username", required: true, minlength: 3, maxlength: 64 });
  const password = h("input", { id: "password", type: "password", required: true, minlength: setup ? 8 : null,
    autocomplete: setup ? "new-password" : "current-password" });
  const submit = async (event) => {
    event.preventDefault();
    const result = await api(setup ? "/api/setup" : "/api/login", "POST", { username: username.value, password: password.value });
    if (!result.ok) {
      error.textContent = why(result);
      error.hidden = false;
      return;
    }
    state.session = result.data;
    render();
  };
  root.replaceChildren(h("div", { class: "gate" },
    h("div", { class: "gate-side" },
      h("h1", {}, "Accounts Desk"),
      h("p", {}, "Customer accounts, and the path every change takes to reach them."),
      h("ul", { class: "gate-route" }, ["Commit to GitHub", "Lint and test", "Build a container image", "Deploy to Kubernetes", "Serve accounts"]
        .map((step) => h("li", {}, step)))),
    h("form", { class: "gate-form", onsubmit: submit },
      h("h2", {}, setup ? "Create the first admin" : "Sign in"),
      h("p", { class: "muted" }, setup ? "No one can sign in yet. Choose a username and a password of at least 8 characters."
        : "Use the account an admin gave you."),
      error,
      h("div", { class: "field" }, h("label", { for: "username" }, "Username"), username),
      h("div", { class: "field" }, h("label", { for: "password" }, "Password"), password),
      h("button", { class: "primary", type: "submit" }, setup ? "Create admin and sign in" : "Sign in"))));
  username.focus();
}

/* ---------- shell ---------- */
const PAGES = [["overview", "Overview"], ["accounts", "Accounts"], ["explorer", "API explorer"], ["security", "Security"],
  ["delivery", "Delivery"], ["activity", "Activity"], ["team", "Team"], ["profile", "My password"]];

/* Team is for admins; passwords only exist when sign-in is on */
const canSee = (id) => (id === "team" ? state.session.auth_required && isAdmin() : id !== "profile" || state.session.auth_required);

const route = () => {
  const name = location.hash.slice(1);
  const known = PAGES.some(([id]) => id === name) && canSee(name);
  return known ? name : "overview";
};

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("theme", theme); } catch (error) { /* private window */ }
}

function savedTheme() {
  try {
    const saved = localStorage.getItem("theme");
    if (saved) return saved;
  } catch (error) { /* private window */ }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

async function signOut() {
  await api("/api/logout", "POST", {});
  endTour();
  state.selected.clear();
  history.replaceState(null, "", location.pathname); // no hashchange, so nothing reloads while signed out
  await boot();
}

async function render() {
  if (!state.session.user) return gate();
  const page = route();
  const main = h("main", {}, h("p", { class: "muted" }, "Loading"));
  const links = PAGES.filter(([id]) => canSee(id))
    .map(([id, label]) => h("a", { href: `#${id}`, "aria-current": id === page ? "page" : null }, label));
  root.replaceChildren(h("div", { class: "shell" },
    h("nav", { class: "rail", "aria-label": "Sections" },
      h("div", { class: "brand" }, "Accounts Desk"),
      h("button", { class: "find", onclick: () => openPalette() }, "Search or jump to", h("kbd", {}, "\u2318K")),
      links,
      h("button", { class: "find", onclick: () => startTour() }, "Guided tour"),
      h("div", { class: "who" },
        h("strong", {}, state.session.user.username),
        state.session.auth_required ? (isAdmin() ? "Admin: can change accounts" : "Viewer: read only") : "Sign-in is off",
        h("div", {},
          h("button", { onclick: () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark") }, "Switch theme"),
          state.session.auth_required ? h("button", { onclick: signOut }, "Sign out") : null))),
    main));
  const content = await VIEWS[page]();
  if (page === route()) main.replaceChildren(...content.filter(Boolean)); // optional parts are null
}

/* ---------- API explorer ---------- */
const EXAMPLE = JSON.stringify({ name: "Demo User", email: "demo@example.com", address: "1 Main Street" }, null, 2);
const PRESETS = [["Service info", "GET", "/"], ["Health", "GET", "/health"], ["List", "GET", "/accounts"], ["Read", "GET", "/accounts/1"],
  ["Create", "POST", "/accounts", EXAMPLE], ["Update", "PUT", "/accounts/1", EXAMPLE], ["Delete", "DELETE", "/accounts/1"],
  ["Not found", "GET", "/accounts/9999"]];

async function explorer() {
  const method = h("select", { "aria-label": "Method" }, ["GET", "POST", "PUT", "DELETE"].map((m) => h("option", {}, m)));
  const path = h("input", { "aria-label": "Path", value: "/accounts" });
  const body = h("textarea", { id: "body", spellcheck: "false" });
  const output = h("div", { class: "panel" }, h("p", { class: "muted" }, "Send a request to see the status, headers and body."));
  const send = async (event) => {
    event.preventDefault();
    if (!path.value.startsWith("/") || path.value.startsWith("//")) return toast("The path must start with a single /", true);
    const sends = method.value === "POST" || method.value === "PUT";
    const result = await call(path.value, { method: method.value, body: sends ? body.value : undefined });
    const shown = result.data ? JSON.stringify(result.data, null, 2) : result.text || "(empty body)";
    return output.replaceChildren(
      h("span", { class: result.ok ? "status" : "status bad" }, `Status ${result.status}`), h("span", { class: "muted" }, ` in ${result.ms} ms`),
      h("pre", {}, shown),
      h("pre", {}, result.headers.map(([k, v]) => `${k}: ${v}`).join("\n")));
  };
  const copy = async () => {
    const sends = method.value === "POST" || method.value === "PUT";
    const quote = (text) => `'${text.replace(/'/g, "'\\''")}'`;
    const data = sends ? ` -H 'Content-Type: application/json' -d ${quote(body.value)}` : "";
    const text = `curl -i -X ${method.value} ${quote(location.origin + path.value)}${data}`;
    try { await navigator.clipboard.writeText(text); toast("Copied as cURL"); } catch (error) { toast("The browser blocked copying", true); }
  };
  const presets = PRESETS.map(([label, m, p, b]) => h("button", { onclick: () => { method.value = m; path.value = p; body.value = b || ""; } }, label));
  return [
    h("div", { class: "head" }, h("h1", {}, "API explorer")),
    h("p", { class: "lede" }, "Requests go to the running service and change real data."),
    h("div", { class: "actions" }, presets),
    h("div", { class: "explorer" },
      h("form", { class: "panel", onsubmit: send },
        h("div", { class: "line-input" }, method, path),
        h("div", { class: "field" }, h("label", { for: "body" }, "JSON body (POST and PUT)"), body),
        h("div", { class: "actions" }, h("button", { class: "primary", type: "submit" }, "Send request"),
          h("button", { type: "button", onclick: copy }, "Copy as cURL"))),
      output),
  ];
}

/* ---------- security ---------- */
const HEADERS = [["strict-transport-security", "Keeps browsers on HTTPS. Only sent over HTTPS, so it is missing on a local HTTP run."],
  ["x-frame-options", "Stops other sites framing this one (clickjacking)."], ["x-content-type-options", "Stops browsers guessing file types."],
  ["content-security-policy", "Only scripts and styles from this service may run."], ["referrer-policy", "Limits the address sent to other sites."],
  ["access-control-allow-origin", "Lets other web origins read responses that need no sign-in."]];

async function security() {
  const result = await call("/health");
  const got = new Map(result.headers);
  const session = state.session.auth_required
    ? "Sign-in is on. The session cookie is HttpOnly and SameSite=Strict, changes need a CSRF token, and 5 wrong passwords pause sign-in for 5 minutes."
    : "Sign-in is off, so anyone who reaches the API can change accounts. Start the service with AUTH_REQUIRED=true to switch it on.";
  return [
    h("div", { class: "head" }, h("h1", {}, "Security")),
    h("p", { class: "lede" }, session),
    h("h2", {}, "Headers on a response from this service, read just now"),
    h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Header"), h("th", {}, "Value"), h("th", {}, "What it does"))),
      h("tbody", {}, HEADERS.map(([name, text]) => h("tr", {}, h("td", {}, name),
        h("td", { class: got.has(name) ? "ok" : "no" }, got.get(name) || "Not sent"), h("td", {}, text)))))),
  ];
}

/* ---------- delivery ---------- */
const TEKTON = [[["init", 35, "Clear the workspace"]], [["clone", 14, "Fetch from GitHub"]],
  [["lint", 19, "flake8"], ["tests", 32, "nose"]], [["build", 88, "buildah, push image"]], [["deploy", 79, "Apply manifests"]]];
const SPRINTS = [["Sprint 1", "Environment and account operations", ["Setting up the development environment", "Create an account", "Read an account",
  "Update an account", "Delete an account", "List all accounts"]],
["Sprint 2", "Automation and security", ["Continuous integration checks", "Security headers and CORS"]],
["Sprint 3", "Packaging and delivery", ["Docker container", "Kubernetes deployment", "CD pipeline"]]];

async function delivery() {
  const cards = {};
  const lanes = TEKTON.map((lane) => h("div", { class: "lane" }, lane.map(([name, seconds, what]) => {
    cards[name] = h("div", { class: "task done" }, h("b", {}, name), what, h("div", { class: "muted" }, `${seconds} s`));
    return cards[name];
  })));
  const replay = h("button", { class: "primary", onclick: async () => {
    replay.disabled = true;
    Object.values(cards).forEach((card) => { card.className = "task"; });
    const speed = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 20;
    for (const lane of TEKTON) {
      await Promise.all(lane.map(([name, seconds]) => new Promise((done) => {
        cards[name].className = "task running";
        setTimeout(() => { cards[name].className = "task done"; done(); }, seconds * speed);
      })));
    }
    replay.disabled = false;
  } }, "Replay the run");
  return [
    h("div", { class: "head" }, h("h1", {}, "Delivery")),
    h("p", { class: "lede" }, "How the service is planned, checked, packaged and deployed."),
    h("div", { class: "head" }, h("h2", {}, "Tekton pipeline"), replay),
    h("p", { class: "muted" }, "A replay of the run on 29 October 2026 (4 min 8 s) on a local cluster. It does not start a new run."),
    h("div", { class: "tasks" }, lanes),
    h("section", { class: "block" }, h("h2", {}, "Sprint plan"),
      h("div", { class: "scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "Sprint"), h("th", {}, "Goal"), h("th", {}, "Stories (3 points each)"))),
        h("tbody", {}, SPRINTS.map(([name, goal, stories]) => h("tr", {}, h("td", {}, name), h("td", {}, goal), h("td", {}, stories.join(", ")))))))),
    h("section", { class: "block" }, h("h2", {}, "Read the source"),
      h("ul", { class: "plain" }, [["GitHub Actions workflow", "/blob/main/.github/workflows/ci-build.yaml"], ["Dockerfile", "/blob/main/Dockerfile"],
        ["Kubernetes manifests", "/tree/main/deploy"], ["Tekton tasks and pipeline", "/tree/main/tekton"], ["User stories", "/issues"]]
        .map(([label, link]) => h("li", {}, h("a", { href: REPO + link, target: "_blank", rel: "noopener noreferrer" }, label))))),
  ];
}

/* ---------- team ---------- */
async function team() {
  const result = await api("/api/users", "GET");
  const users = result.ok ? result.data.users : [];
  const username = h("input", { id: "new-user", required: true, minlength: 3, maxlength: 64, autocomplete: "off" });
  const password = h("input", { id: "new-pass", type: "password", required: true, minlength: 8, autocomplete: "new-password" });
  const role = h("select", { id: "new-role" }, h("option", { value: "viewer" }, "Viewer: read only"), h("option", { value: "admin" }, "Admin: can change"));
  const add = async (event) => {
    event.preventDefault();
    const added = await api("/api/users", "POST", { username: username.value, password: password.value, role: role.value });
    if (!added.ok) return toast(why(added), true);
    toast("User added");
    return render();
  };
  const remove = (user) => {
    let armed = false;
    const button = h("button", { class: "danger", onclick: async () => {
      if (!armed) { armed = true; button.textContent = "Confirm remove"; return; }
      const removed = await api(`/api/users/${user.id}`, "DELETE");
      if (!removed.ok) return toast(why(removed), true);
      toast("User removed");
      return render();
    } }, "Remove");
    return user.username === state.session.user.username ? "You" : button;
  };
  return [
    h("div", { class: "head" }, h("h1", {}, "Team")),
    h("p", { class: "lede" }, "Who can sign in, and what they can do."),
    h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Username"), h("th", {}, "Role"), h("th", {}, ""))),
      h("tbody", {}, users.map((u) => h("tr", {}, h("td", {}, u.username), h("td", {}, u.role), h("td", {}, remove(u))))))),
    h("section", { class: "block" }, h("h2", {}, "Add a user"),
      h("form", { class: "panel", onsubmit: add },
        h("div", { class: "field" }, h("label", { for: "new-user" }, "Username"), username),
        h("div", { class: "field" }, h("label", { for: "new-pass" }, "Password (at least 8 characters)"), password),
        h("div", { class: "field" }, h("label", { for: "new-role" }, "Role"), role),
        h("button", { class: "primary", type: "submit" }, "Add user"))),
  ];
}

const VIEWS = { explorer, security, delivery, team }; // the other files add their pages

/* ---------- start ---------- */
async function boot() {
  const result = await call("/api/session");
  if (!result.ok) {
    root.replaceChildren(h("p", { class: "empty" }, "The service did not answer. Start it, then reload this page."));
    return;
  }
  state.session = result.data;
  document.querySelectorAll("dialog").forEach((box) => box.remove());
  render();
}

window.addEventListener("hashchange", () => { if (state.session && state.session.user) render(); });

setTheme(savedTheme());
// after every script has loaded
document.addEventListener("DOMContentLoaded", boot);

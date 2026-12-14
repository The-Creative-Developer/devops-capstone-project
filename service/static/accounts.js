/* Accounts page: filters, selection, bulk actions, CSV import and export, history. */
"use strict";

state.year = "";
state.phone = "";
state.size = 10;
state.selected = new Set();

async function loadAccounts() {
  const result = await api("/accounts", "GET");
  if (!result.ok) { toast(why(result), true); return; }
  state.accounts = result.data;
  const ids = new Set(state.accounts.map((a) => a.id));
  state.selected.forEach((id) => { if (!ids.has(id)) state.selected.delete(id); });
}

function drawer(...children) {
  const box = h("dialog", {}, children);
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

/* A message with a button, kept long enough to use */
function offer(message, label, action) {
  const note = h("div", { class: "toast" }, `${message} `, h("button", { onclick: () => { note.remove(); action(); } }, label));
  document.getElementById("toasts").append(note);
  setTimeout(() => note.remove(), 9000);
}

const fieldsOf = (a) => ({ name: a.name, email: a.email, address: a.address, phone_number: a.phone_number, date_joined: a.date_joined });

/* Creates one account after another and reports how many worked */
async function createMany(list, progress) {
  let made = 0;
  for (const body of list) {
    const result = await api("/accounts", "POST", body);
    if (!result.ok) { toast(`Stopped after ${made}: ${why(result)}`, true); break; }
    made += 1;
    if (progress) progress(made);
  }
  return made;
}

async function deleteAccounts(list) {
  const gone = [];
  for (const account of list) {
    const result = await api(`/accounts/${account.id}`, "DELETE");
    if (!result.ok) { toast(why(result), true); break; }
    gone.push(account);
    state.selected.delete(account.id);
  }
  if (!gone.length) return;
  await render();
  offer(`Deleted ${plural(gone.length, "account")}.`, "Undo", async () => {
    const made = await createMany(gone.map(fieldsOf));
    toast(`Restored ${plural(made, "account")} with new account numbers`);
    render();
  });
}

/* A button that asks once before acting */
function confirmButton(label, confirmLabel, action) {
  let armed = false;
  const button = h("button", { class: "danger", onclick: () => {
    if (!armed) { armed = true; button.textContent = confirmLabel; return; }
    action();
  } }, label);
  return button;
}

function showAccount(account) {
  const pairs = [["Account", `#${account.id}`], ["Email", account.email], ["Address", account.address],
    ["Phone", account.phone_number || "Not given"], ["Joined", account.date_joined]];
  const history = h("ul", { class: "plain" }, h("li", { class: "muted" }, "Loading"));
  const box = drawer(
    h("h2", {}, account.name),
    h("dl", {}, pairs.map(([term, value]) => [h("dt", {}, term), h("dd", {}, value)])),
    h("div", { class: "actions" },
      isAdmin() ? h("button", { class: "primary", onclick: () => { box.close(); editAccount(account); } }, "Edit account") : null,
      isAdmin() ? h("button", { onclick: () => { box.close(); editAccount(null, fieldsOf(account)); } }, "Duplicate") : null,
      isAdmin() ? confirmButton("Delete account", "Confirm delete", () => { box.close(); deleteAccounts([account]); }) : null,
      h("button", { onclick: () => box.close() }, "Close")),
    h("h2", { class: "spaced" }, "History"), history);
  api(`/api/activity?account=${account.id}`, "GET").then((result) => {
    const events = result.ok ? result.data.events : [];
    history.replaceChildren(...(events.length ? events.map((e) => h("li", {}, `${e.action} by ${e.actor}`,
      h("div", { class: "muted" }, new Date(e.at).toLocaleString()))) : [h("li", { class: "muted" }, "No recorded changes.")]));
  });
}

/* account: edit it. Without one, a new account, optionally prefilled from a copy. */
function editAccount(account, copy) {
  const source = account || copy || {};
  const fields = [["name", "Name", { required: true, maxlength: 64 }], ["email", "Email", { type: "email", required: true, maxlength: 64 }],
    ["address", "Address", { required: true, maxlength: 256 }], ["phone_number", "Phone (optional)", { type: "tel", maxlength: 32 }],
    ["date_joined", "Date joined", { type: "date" }]];
  const inputs = {};
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const warning = h("p", { class: "warn", role: "status", hidden: true });
  const save = async (event) => {
    event.preventDefault();
    const body = {};
    Object.entries(inputs).forEach(([key, input]) => { body[key] = input.value.trim(); });
    if (!body.phone_number) body.phone_number = null;
    const result = await api(account ? `/accounts/${account.id}` : "/accounts", account ? "PUT" : "POST", body);
    if (!result.ok) { error.textContent = why(result); error.hidden = false; return; }
    box.close();
    toast(account ? "Changes saved" : "Account created");
    render();
  };
  const form = h("form", { onsubmit: save }, error,
    fields.map(([key, label, props]) => {
      inputs[key] = h("input", { id: key, ...props, value: source[key] || "" });
      return h("div", { class: "field" }, h("label", { for: key }, label), inputs[key]);
    }),
    warning,
    h("div", { class: "actions" },
      h("button", { class: "primary", type: "submit" }, account ? "Save changes" : "Create account"),
      h("button", { type: "button", onclick: () => box.close() }, "Cancel")));
  const check = () => {
    const email = inputs.email.value.trim().toLowerCase();
    const other = state.accounts.find((a) => a.email.toLowerCase() === email && (!account || a.id !== account.id));
    warning.hidden = !other;
    if (other) warning.textContent = `${other.name} (#${other.id}) already uses this email. You can still save.`;
  };
  inputs.email.addEventListener("input", check);
  const box = drawer(h("h2", {}, account ? "Edit account" : "New account"), form);
  check();
}

/* ---------- CSV ---------- */
const COLUMNS = ["id", "name", "email", "address", "phone_number", "date_joined"];

function exportCsv(rows) {
  const cell = (value) => {
    let text = String(value === null || value === undefined ? "" : value);
    // stop spreadsheets reading a value as a formula; plain phone numbers are left alone
    if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d\s().x-]+$/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const lines = [COLUMNS.join(","), ...rows.map((a) => COLUMNS.map((c) => cell(a[c])).join(","))];
  const link = h("a", { href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })), download: "accounts.csv" });
  link.click();
  URL.revokeObjectURL(link.href);
  toast(`Exported ${plural(rows.length, "account")}`);
}

/* Handles quoted fields, doubled quotes and line breaks inside quotes */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i += 1; } else if (c === '"') quoted = false; else value += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(value); value = ""; } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(value); rows.push(row); row = []; value = "";
    } else value += c;
  }
  if (value || row.length) { row.push(value); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

function readImport(text) {
  const [head, ...lines] = parseCsv(text.replace(/^﻿/, ""));
  const names = (head || []).map((n) => n.trim().toLowerCase());
  const missing = ["name", "email", "address"].filter((n) => !names.includes(n));
  if (missing.length) return { problem: `The first line needs these column names: ${missing.join(", ")}.` };
  const rows = lines.map((line) => {
    const get = (key) => (line[names.indexOf(key)] || "").trim();
    const body = { name: get("name"), email: get("email"), address: get("address"), phone_number: get("phone_number") || null };
    if (get("date_joined")) body.date_joined = get("date_joined");
    let issue = "";
    if (!body.name || !body.email || !body.address) issue = "Missing name, email or address";
    else if (!/^\S+@\S+\.\S+$/.test(body.email)) issue = "Email does not look right";
    else if (body.name.length > 64 || body.email.length > 64 || body.address.length > 256 || (body.phone_number || "").length > 32) issue = "A value is too long";
    else if (body.date_joined && !/^\d{4}-\d{2}-\d{2}$/.test(body.date_joined)) issue = "Date must be YYYY-MM-DD";
    return { body, issue };
  });
  return { rows };
}

function importCsv() {
  const preview = h("div", {});
  const show = (text) => {
    const { rows, problem } = readImport(text);
    if (problem) return preview.replaceChildren(h("p", { class: "error" }, problem));
    const good = rows.filter((r) => !r.issue);
    const go = h("button", { class: "primary", disabled: !good.length, onclick: async () => {
      go.disabled = true;
      const made = await createMany(good.map((r) => r.body), (n) => { go.textContent = `Importing ${n} of ${good.length}`; });
      box.close();
      toast(`Imported ${plural(made, "account")}`);
      render();
    } }, `Import ${plural(good.length, "account")}`);
    return preview.replaceChildren(
      h("p", {}, `${plural(good.length, "row")} ready, ${rows.length - good.length} skipped.`),
      h("ul", { class: "plain preview" }, rows.slice(0, 50).map((r) => h("li", {}, `${r.body.name || "(no name)"}, ${r.body.email || "(no email)"}`,
        r.issue ? h("div", { class: "no" }, r.issue) : null))),
      h("div", { class: "actions" }, go));
  };
  const file = h("input", { id: "csv-file", type: "file", accept: ".csv,text/csv",
    onchange: async (e) => { if (e.target.files[0]) show(await e.target.files[0].text()); } });
  const paste = h("textarea", { id: "csv-text", spellcheck: "false", placeholder: "name,email,address\nAsha Nair,asha@example.com,4 Palm Road",
    oninput: (e) => show(e.target.value) });
  const box = drawer(h("h2", {}, "Import accounts from CSV"),
    h("div", { class: "field" }, h("label", { for: "csv-file" }, "Choose a file"), file),
    h("div", { class: "field" }, h("label", { for: "csv-text" }, "Or paste the text"), paste),
    preview, h("div", { class: "actions" }, h("button", { onclick: () => box.close() }, "Close")));
}

/* ---------- sample data ---------- */
const SAMPLES = [["Alice Johnson", "12 Elm Street", "2022-03-15", "555-0101"], ["Bob Smith", "34 Oak Avenue", "2023-07-01", "555-0102"],
  ["Chitra Rao", "8 Lake View Road", "2023-11-20", "555-0103"], ["Daniel Okafor", "77 Harbour Lane", "2024-01-09", null],
  ["Elena Petrova", "5 Birch Close", "2024-05-30", "555-0105"], ["Farid Haddad", "210 Market Street", "2024-09-12", "555-0106"],
  ["Grace Lin", "19 Cedar Court", "2025-02-02", null], ["Hugo Alvarez", "3 Mill Road", "2025-06-18", "555-0108"],
  ["Imani Clarke", "41 Station Parade", "2025-10-05", "555-0109"], ["Jonas Weber", "66 Garden Walk", "2026-01-27", null],
  ["Keiko Tanaka", "9 Quay Side", "2026-04-14", "555-0111"], ["Liam Murphy", "150 Hill Rise", "2026-08-23", "555-0112"]];

async function addSamples() {
  const made = await createMany(SAMPLES.map(([name, address, joined, phone]) => ({
    name, address, date_joined: joined, phone_number: phone, email: `${name.toLowerCase().replace(/ /g, ".")}@example.com` })));
  toast(`Added ${plural(made, "sample account")}`);
  return render();
}

/* ---------- the page ---------- */
function matching() {
  const needle = state.query.toLowerCase();
  const rows = state.accounts.filter((a) => [a.name, a.email, a.address, a.phone_number || ""].join(" ").toLowerCase().includes(needle)
    && (!state.year || a.date_joined.startsWith(state.year))
    && (!state.phone || Boolean(a.phone_number) === (state.phone === "yes")));
  rows.sort((a, b) => String(a[state.sort] || "").localeCompare(String(b[state.sort] || ""), undefined, { numeric: true }));
  return state.up ? rows : rows.reverse();
}

async function accounts() {
  await loadAccounts();
  const holder = h("div", {});
  const pick = (label, value, options, change) => h("select", { "aria-label": label, value, onchange: (e) => { change(e.target.value); state.page = 0; draw(); } },
    options.map(([v, text]) => h("option", { value: v }, text)));
  const years = [...new Set(state.accounts.map((a) => a.date_joined.slice(0, 4)))].sort().reverse();
  const search = h("input", { id: "search", type: "search", "aria-label": "Search accounts", placeholder: "Search name, email, address or phone",
    value: state.query, oninput: (e) => { state.query = e.target.value; state.page = 0; draw(); } });
  const yearPick = pick("Year joined", state.year, [["", "Any year"], ...years.map((y) => [y, `Joined ${y}`])], (v) => { state.year = v; });
  const phonePick = pick("Phone", state.phone, [["", "Phone or not"], ["yes", "Has a phone"], ["no", "No phone"]], (v) => { state.phone = v; });
  const sizePick = pick("Rows per page", String(state.size), [["10", "10 rows"], ["25", "25 rows"], ["100", "100 rows"]], (v) => { state.size = Number(v); });
  const clear = () => {
    state.query = state.year = state.phone = "";
    search.value = yearPick.value = phonePick.value = "";
    state.page = 0;
    draw();
  };

  function draw() {
    const rows = matching();
    const pages = Math.max(1, Math.ceil(rows.length / state.size));
    state.page = Math.min(state.page, pages - 1);
    const shown = rows.slice(state.page * state.size, (state.page + 1) * state.size);
    const chosen = state.accounts.filter((a) => state.selected.has(a.id));
    const all = h("input", { type: "checkbox", "aria-label": "Select every row on this page",
      onchange: (e) => { shown.forEach((a) => (e.target.checked ? state.selected.add(a.id) : state.selected.delete(a.id))); draw(); } });
    all.checked = shown.length > 0 && shown.every((a) => state.selected.has(a.id));
    const head = [["name", "Name"], ["email", "Email"], ["phone_number", "Phone"], ["date_joined", "Joined"]].map(([key, label]) =>
      h("th", { "aria-sort": state.sort === key ? (state.up ? "ascending" : "descending") : null },
        h("button", { onclick: () => { state.up = state.sort === key ? !state.up : true; state.sort = key; draw(); } },
          state.sort === key ? `${label} ${state.up ? "↑" : "↓"}` : label)));
    const body = shown.map((a) => {
      const box = h("input", { type: "checkbox", "aria-label": `Select ${a.name}`, onclick: (e) => e.stopPropagation(),
        onchange: (e) => { if (e.target.checked) state.selected.add(a.id); else state.selected.delete(a.id); draw(); } });
      box.checked = state.selected.has(a.id);
      return h("tr", { class: box.checked ? "pick chosen" : "pick", tabindex: 0, onclick: () => showAccount(a),
        onkeydown: (e) => { if (e.key === "Enter") showAccount(a); } },
      h("td", { class: "tick", onclick: (e) => e.stopPropagation() }, box),
      h("td", {}, a.name), h("td", {}, a.email), h("td", {}, a.phone_number || ""), h("td", {}, a.date_joined));
    });
    let table = h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", { class: "tick" }, all), head)), h("tbody", {}, body)));
    if (!rows.length) {
      table = h("div", { class: "scroll empty" },
        h("p", {}, state.accounts.length ? "No account matches. Change the search or clear the filters." : "There are no accounts yet."),
        h("div", { class: "actions" }, state.accounts.length ? h("button", { onclick: clear }, "Clear filters") : null,
          !state.accounts.length && isAdmin() ? [h("button", { class: "primary", onclick: () => editAccount() }, "New account"),
            h("button", { onclick: addSamples }, "Add sample accounts")] : null));
    }
    const bulk = chosen.length ? h("div", { class: "bulk" }, h("strong", {}, `${chosen.length} selected`),
      h("button", { onclick: () => exportCsv(chosen) }, "Export selected"),
      isAdmin() ? confirmButton("Delete selected", `Confirm delete ${chosen.length}`, () => deleteAccounts(chosen)) : null,
      h("button", { onclick: () => { state.selected.clear(); draw(); } }, "Clear selection")) : null;
    holder.replaceChildren(...[bulk, table, h("div", { class: "pager" },
      h("button", { disabled: state.page === 0, onclick: () => { state.page -= 1; draw(); } }, "Previous"),
      h("button", { disabled: state.page >= pages - 1, onclick: () => { state.page += 1; draw(); } }, "Next"),
      h("span", { class: "muted" }, `Page ${state.page + 1} of ${pages}, ${plural(rows.length, "account")}`))].filter(Boolean));
  }
  draw();
  return [
    h("div", { class: "head" }, h("h1", {}, "Accounts"), h("div", { class: "actions" },
      isAdmin() ? h("button", { onclick: importCsv }, "Import CSV") : null,
      h("button", { onclick: () => exportCsv(matching()), disabled: !state.accounts.length }, "Export CSV"),
      isAdmin() ? h("button", { class: "primary", onclick: () => editAccount() }, "New account") : null)),
    h("div", { class: "toolbar" }, search, yearPick, phonePick, sizePick, h("button", { class: "link", onclick: clear }, "Clear")),
    holder,
  ];
}

VIEWS.accounts = accounts;

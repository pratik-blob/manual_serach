const api = (path, opts) =>
  fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts?.headers || {}) },
    ...opts,
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || data.detail || r.statusText);
    return data;
  });

const state = {
  view: "home",
  addStep: 1,
  appliances: [],
  appliance: null,
  manual: null,
  chatId: null,
  messages: [],
  history: [],
  evidence: null,
  busy: false,
  upload: null,
  modelMatch: null,
  draft: { name: "", model: "", problem: "", productId: null },
};

const el = document.getElementById("app");
let modelTimer = null;

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v === false || v == null) continue;
    else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(c));
  return n;
}

async function loadAppliances() {
  state.appliances = (await api("/api/appliances")).appliances;
}

function compactModel(s) {
  return String(s || "").toUpperCase().replace(/[-\s]/g, "");
}

async function lookupModel(model) {
  const q = String(model || "").trim();
  if (q.length < 4) {
    state.modelMatch = null;
    state.draft.productId = null;
    return;
  }
  const { products } = await api("/api/products?q=" + encodeURIComponent(q) + "&limit=5");
  const want = compactModel(q);
  const hit = products.find((p) => compactModel(p.model) === want)
    || products.find((p) => compactModel(p.model).includes(want) && want.length >= 5);
  if (hit) {
    state.modelMatch = hit;
    state.draft.productId = hit.id;
  } else {
    state.modelMatch = null;
    state.draft.productId = null;
  }
}

async function openAppliance(id, chatId = null, autoAsk = true) {
  const data = await api("/api/appliances/" + id);
  state.appliance = data.appliance;
  state.manual = data.manual;
  state.view = "chat";
  state.chatId = chatId;
  state.messages = [];
  state.evidence = null;
  state.upload = null;
  if (chatId) {
    const c = await api("/api/chats/" + chatId);
    state.messages = c.messages.map(normalizeStoredMessage);
  }
  render();
  if (!chatId && autoAsk && data.appliance.problem && data.manual) {
    await ask(data.appliance.problem);
  }
}

function normalizeStoredMessage(m) {
  if (m.role !== "assistant") return m;
  return {
    ...m,
    content: formatAnswer(m.meta && Object.keys(m.meta).length ? m.meta : { status: m.status, message: m.content, headline: null }),
  };
}

async function ask(question) {
  if (!state.appliance || state.busy) return;
  const q = question.trim();
  if (!q) return;
  state.busy = true;
  state.messages.push({ role: "user", content: q });
  render();
  try {
    const res = await api("/api/appliances/" + state.appliance.id + "/ask", {
      method: "POST",
      body: JSON.stringify({ question: q, chatId: state.chatId, useLlm: true }),
    });
    state.chatId = res.chatId;
    state.messages.push({
      role: "assistant",
      content: formatAnswer(res.answer),
      status: res.answer.status,
      citations: res.citations || [],
      meta: res.answer,
      _playAnim: true,
    });
  } catch (err) {
    state.messages.push({
      role: "assistant",
      content: "Something went wrong. Please try again.",
      status: "error",
      citations: [],
      meta: { headline: "Could not get an answer", message: err.message },
      _playAnim: true,
    });
  }
  state.busy = false;
  render();
}

function formatAnswer(a) {
  if (!a) return "Nothing related was found in this manual.";
  // Structured answers are rendered from meta.steps in the UI.
  if (a.headline) return a.headline;
  if (a.status === "not_found") return a.headline || "Nothing related in this manual";
  if (a.status === "pro_only") return a.headline || "This needs a licensed technician";
  if (a.message && !/do not guess|NC-\d+|OCTAVE BAND/i.test(a.message)) return a.message;
  return "Nothing related was found in this manual.";
}

async function showEvidence(page) {
  if (!state.manual) return;
  try {
    const p = await api(`/api/manuals/${state.manual.id}/pages/${page}`);
    state.evidence = { page, text: p.text.slice(0, 1400) };
  } catch {
    state.evidence = { page, text: "Page text not available." };
  }
  render();
}

function startAdd() {
  state.view = "add";
  state.addStep = 1;
  state.modelMatch = null;
  state.draft = { name: "", model: "", problem: "", productId: null };
  render();
}

async function submitAdd() {
  const d = state.draft;
  if (!d.name.trim()) return alert("Give this appliance a name.");
  if (!d.model.trim()) return alert("Enter the model number from the label.");
  if (!d.problem.trim()) return alert("Describe the problem so chat can start.");
  state.busy = true;
  render();
  try {
    const res = await api("/api/appliances", {
      method: "POST",
      body: JSON.stringify({
        name: d.name.trim(),
        model: d.model.trim(),
        problem: d.problem.trim(),
        productId: d.productId,
      }),
    });
    await loadAppliances();
    await openAppliance(res.appliance.id, null, true);
  } catch (err) {
    alert(err.message);
    state.busy = false;
    render();
  }
}

function topBar() {
  return h("header", { class: "top" },
    h("button", {
      class: "logo", type: "button",
      onclick: async () => { state.view = "home"; await loadAppliances(); render(); },
    }, h("span", { class: "logo-mark" }), h("span", { class: "logo-name" }, "FixManual")),
    h("div", { class: "top-actions" },
      state.view === "chat" || state.view === "history"
        ? h("button", {
            class: "btn ghost", type: "button",
            onclick: async () => {
              state.history = (await api("/api/appliances/" + state.appliance.id + "/history")).chats;
              state.view = "history";
              render();
            },
          }, "History")
        : null,
      h("button", { class: "btn primary", type: "button", onclick: startAdd }, "Add appliance")
    )
  );
}

function homeView() {
  const empty = state.appliances.length === 0;
  return h("div", { class: "shell" },
    empty
      ? h("div", { class: "hero" },
          h("h1", {}, "What’s broken at home?"),
          h("p", {}, "Add the appliance, describe the problem, and get answers only from its manual."),
          h("button", { class: "btn primary lg", type: "button", onclick: startAdd }, "Add your first appliance")
        )
      : h("div", {},
          h("div", { class: "hero home-list" },
            h("h1", {}, "Your appliances"),
            h("p", {}, "Open one to continue, or add another and start from the problem.")
          ),
          h("button", { class: "btn primary lg block", type: "button", style: "margin-bottom:14px", onclick: startAdd }, "Add appliance"),
          h("div", { class: "appliances" },
            state.appliances.map((a) =>
              h("button", {
                class: "app-card", type: "button",
                onclick: () => openAppliance(a.id, null, false),
              },
                h("strong", {}, a.name),
                h("small", {}, [a.brand, a.model || a.model_raw].filter(Boolean).join(" · ") || a.model_raw || "Model saved"),
                a.problem ? h("div", { class: "problem" }, a.problem) : null
              )
            )
          )
        )
  );
}

function addView() {
  const d = state.draft;
  const step = state.addStep;
  return h("div", { class: "shell" },
    h("div", { class: "panel" },
      h("div", { class: "steps" },
        h("div", { class: "step-dot" + (step >= 1 ? " on" : "") }),
        h("div", { class: "step-dot" + (step >= 2 ? " on" : "") })
      ),
      step === 1
        ? h("div", {},
            h("h2", {}, "Which appliance?"),
            h("p", { class: "muted lead" }, "A home name and the model on the label are enough."),
            h("div", { class: "fields" },
              field("Name in your home", h("input", {
                value: d.name, placeholder: "Living room AC", autofocus: true,
                oninput: (e) => { d.name = e.target.value; },
              })),
              field("Model number", h("input", {
                value: d.model, placeholder: "e.g. MSZ-G09SV",
                oninput: (e) => {
                  d.model = e.target.value;
                  clearTimeout(modelTimer);
                  modelTimer = setTimeout(async () => {
                    await lookupModel(d.model);
                    render();
                  }, 280);
                },
              })),
              state.modelMatch
                ? h("div", { class: "match" + (state.modelMatch.manual_id ? "" : " warn") },
                    state.modelMatch.manual_id
                      ? `Found ${state.modelMatch.brand} ${state.modelMatch.model} — manual ready`
                      : `Found ${state.modelMatch.brand} ${state.modelMatch.model} — you’ll need to upload a manual`)
                : null
            ),
            h("div", { class: "actions" },
              h("button", {
                class: "btn ghost", type: "button",
                onclick: async () => { state.view = "home"; await loadAppliances(); render(); },
              }, "Cancel"),
              h("button", {
                class: "btn primary", type: "button",
                onclick: () => {
                  if (!d.name.trim() || !d.model.trim()) return alert("Name and model are required.");
                  state.addStep = 2;
                  render();
                  setTimeout(() => document.querySelector("textarea")?.focus(), 30);
                },
              }, "Continue")
            )
          )
        : h("div", {},
            h("h2", {}, "What’s the problem?"),
            h("p", { class: "muted lead" }, "This starts the chat. Say what you see or hear."),
            h("div", { class: "fields" },
              field("Problem", h("textarea", {
                value: d.problem,
                placeholder: "The indoor light blinks 3 times and it won’t cool.",
                oninput: (e) => { d.problem = e.target.value; },
              }))
            ),
            h("div", { class: "actions" },
              h("button", { class: "btn ghost", type: "button", onclick: () => { state.addStep = 1; render(); } }, "Back"),
              h("button", {
                class: "btn primary", type: "button", disabled: state.busy,
                onclick: submitAdd,
              }, state.busy ? "Starting…" : "Start chat")
            )
          )
    )
  );
}

let pdfjsPromise = null;
function loadPdfjs() {
  pdfjsPromise ||= import("/vendor/pdfjs/pdf.min.mjs").then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
    return lib;
  });
  return pdfjsPromise;
}

// Same line-grouping as the server's extract.mjs so retrieval behaves identically.
function textFromContent(content) {
  const lines = new Map();
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const y = Math.round(item.transform[5]);
    lines.set(y, (lines.get(y) || "") + (lines.get(y) ? " " : "") + item.str);
  }
  return [...lines.entries()]
    .sort((x, y) => y[0] - x[0])
    .map(([, t]) => t.trim())
    .filter(Boolean)
    .join("\n");
}

async function extractPdfInBrowser(file, onProgress) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableFontFace: true, isEvalSupported: false }).promise;
  const pages = [];
  try {
    onProgress(0, doc.numPages);
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      pages.push({ page: i, text: textFromContent(await page.getTextContent()) });
      page.cleanup();
      onProgress(i, doc.numPages);
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

async function uploadTextInBrowser(a, file) {
  let pages;
  try {
    state.upload = { ...state.upload, status: "processing", phase: "reading" };
    pages = await extractPdfInBrowser(file, (done, total) => {
      state.upload = { ...state.upload, done, total };
      updateUploadProgress();
    });
  } catch (err) {
    console.warn("Browser PDF read failed, using server upload:", err);
    return false;
  }
  state.upload = { ...state.upload, phase: "saving" };
  updateUploadProgress();
  const r = await fetch("/api/appliances/" + a.id + "/upload-manual-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: file.name, pages }),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 422) throw new Error(data.detail);
  if (!r.ok) {
    console.warn("Text upload failed, using server upload:", data);
    return false;
  }
  return true;
}

async function uploadFileToServer(a, file) {
  const fd = new FormData();
  fd.append("file", file);
  state.upload = { status: "uploading", done: 0, total: 0, fileName: file.name };
  updateUploadProgress();
  const r = await fetch("/api/appliances/" + a.id + "/upload-manual", { method: "POST", body: fd });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || data.error || "Upload failed");

  while (true) {
    await sleep(800);
    if (state.appliance?.id !== a.id) return;
    const job = await api("/api/appliances/" + a.id + "/upload-status");
    if (job.status === "error") throw new Error(job.error || "Could not read this manual");
    state.upload = { ...state.upload, ...job };
    updateUploadProgress();
    if (job.status === "ready") break;
  }
}

async function uploadManual(a, file) {
  state.upload = { status: "processing", phase: "reading", done: 0, total: 0, fileName: file.name };
  render();
  try {
    const sentText = await uploadTextInBrowser(a, file);
    if (!sentText) await uploadFileToServer(a, file);
    if (state.appliance?.id !== a.id) return;

    const fresh = await api("/api/appliances/" + a.id);
    state.manual = fresh.manual;
    state.upload = null;
    render();
    if (a.problem) await ask(a.problem);
  } catch (err) {
    state.upload = null;
    render();
    alert(err.message);
  }
}

function uploadLabel(u) {
  if (u.status === "uploading") return "Uploading " + (u.fileName || "manual") + "…";
  if (u.phase === "saving") return "Saving pages…";
  if (u.total) return `Reading manual — page ${u.done} of ${u.total}`;
  return "Reading manual…";
}

function uploadPercent(u) {
  if (u.status === "uploading") return 4;
  if (u.phase === "saving" || u.status === "ready") return 100;
  return u.total ? Math.max(6, Math.round((u.done / u.total) * 96)) : 6;
}

function uploadProgressView(u) {
  return h("div", { class: "upload-line uploading", id: "upload-progress" },
    h("div", { class: "upload-progress-text" },
      h("strong", { "data-upload": "label" }, uploadLabel(u)),
      h("div", { class: "muted" }, "Big manuals can take a minute. You can keep this page open.")
    ),
    h("div", { class: "progress" },
      h("div", { class: "progress-bar", "data-upload": "bar", style: `width:${uploadPercent(u)}%` })
    )
  );
}

function updateUploadProgress() {
  const root = document.getElementById("upload-progress");
  if (!root || !state.upload) return render();
  root.querySelector("[data-upload=label]").textContent = uploadLabel(state.upload);
  root.querySelector("[data-upload=bar]").style.width = uploadPercent(state.upload) + "%";
}

function field(label, input) {
  return h("label", { class: "field" }, h("span", {}, label), input);
}

function chatView() {
  const a = state.appliance;
  const hasManual = Boolean(state.manual);
  return h("div", { class: "chat-layout" },
    h("div", { class: "chat-main" },
      h("div", { class: "chat-head" },
        h("div", {},
          h("div", { class: "kicker" }, "Current appliance"),
          h("h1", {}, a.name),
          h("div", { class: "muted" }, [a.brand, a.model || a.model_raw].filter(Boolean).join(" · ") || a.model_raw || "")
        ),
        hasManual ? h("span", { class: "badge ok" }, "Manual linked") : h("span", { class: "badge warn" }, "Manual needed")
      ),
      !hasManual && state.upload
        ? uploadProgressView(state.upload)
        : !hasManual
        ? h("div", { class: "upload-line" },
            h("div", {},
              h("strong", {}, "Upload a manual to continue"),
              h("div", { class: "muted" }, "This model has no linked manual yet.")
            ),
            h("label", { class: "btn primary" },
              "Upload PDF",
              h("input", {
                type: "file", accept: "application/pdf", style: "display:none",
                onchange: (e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadManual(a, file);
                },
              })
            )
          )
        : null,
      h("div", { class: "thread", id: "thread" },
        state.messages.length === 0 && !state.busy
          ? h("div", { class: "thread-empty" },
              h("strong", {}, hasManual ? "Ready when you are" : "Waiting for a manual"),
              h("p", {}, hasManual
                ? "Ask what you see, or wait if we are looking up the problem you entered."
                : "Upload the official PDF for this model to start.")
            )
          : state.messages.map(messageView),
        state.busy ? loadingSkeleton() : null,
        state.evidence
          ? h("div", { class: "evidence", id: "evidence-panel" },
              h("div", { class: "evidence-top" },
                h("strong", {}, `Page ${state.evidence.page}`),
                h("button", { class: "btn ghost", type: "button", onclick: () => { state.evidence = null; render(); } }, "Close")
              ),
              state.evidence.text
            )
          : null
      ),
      h("form", {
        class: "composer",
        onsubmit: async (e) => {
          e.preventDefault();
          const input = e.target.querySelector("input");
          const q = input.value;
          input.value = "";
          await ask(q);
        },
      },
        h("input", {
          placeholder: hasManual ? "Ask another question…" : "Upload a manual first",
          disabled: state.busy || !hasManual,
        }),
        h("button", { class: "btn primary", disabled: state.busy || !hasManual }, state.busy ? "Reading…" : "Ask")
      )
    )
  );
}

function loadingSkeleton() {
  return h("div", { class: "bubble-bot skeleton-card", "aria-busy": "true", "aria-live": "polite" },
    h("div", { class: "skeleton-row" },
      h("span", { class: "skel skel-badge" }),
      h("span", { class: "skeleton-label" }, "Reading the manual…")
    ),
    h("div", { class: "skel skel-title" }),
    h("div", { class: "skel skel-line" }),
    h("div", { class: "skel skel-line short" }),
    h("div", { class: "skel skel-step" }),
    h("div", { class: "skel skel-step" }),
    h("div", { class: "skel skel-step short" })
  );
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Fast line/chunk typing into an element. */
async function typeInto(el, text, { chunk = 4, delay = 10 } = {}) {
  if (!el) return;
  const full = String(text || "");
  el.textContent = "";
  el.classList.add("is-typing");
  for (let i = 0; i < full.length; i += chunk) {
    el.textContent = full.slice(0, i + chunk);
    const thread = document.getElementById("thread");
    if (thread) thread.scrollTop = thread.scrollHeight;
    await sleep(delay);
  }
  el.textContent = full;
  el.classList.remove("is-typing");
}

function filterGeneralSteps(steps = []) {
  const disclaimerRe = /not (found )?in (this|your|the) (linked )?manual|not verified against|general AI suggestions? only/i;
  return steps.filter((s) => !disclaimerRe.test(s.text || "") && !disclaimerRe.test(s.detail || ""));
}

async function playAnswerAnimation(root, m) {
  if (!root || !m) return;
  const meta = m.meta || {};
  const generalAdvice = Boolean(meta.generalAdvice || meta.warning);
  const headline = meta.headline || String(m.content || "").split("\n")[0] || "";
  const summary = meta.summary || meta.message || "";
  const detail = meta.detail || "";
  const steps = generalAdvice ? filterGeneralSteps(meta.steps || []) : (meta.steps || []);

  const titleEl = root.querySelector("[data-anim=title]");
  const bodyEl = root.querySelector("[data-anim=body]");
  const detailEl = root.querySelector("[data-anim=detail]");
  const stepsEl = root.querySelector("[data-anim=steps]");
  const bannerEl = root.querySelector("[data-anim=banner]");

  if (bannerEl) {
    bannerEl.classList.add("reveal-in");
    await sleep(120);
  }
  if (titleEl) {
    titleEl.classList.add("reveal-in");
    await typeInto(titleEl, headline, { chunk: 5, delay: 8 });
  }
  if (bodyEl && summary) {
    bodyEl.classList.add("reveal-in");
    await typeInto(bodyEl, summary, { chunk: 6, delay: 7 });
  }
  if (detailEl && detail) {
    detailEl.classList.add("reveal-in");
    await typeInto(detailEl, detail, { chunk: 7, delay: 6 });
  }
  if (stepsEl) {
    for (const s of steps) {
      const li = h("li", { class: "step-enter" },
        h("div", { class: "step-main" },
          s.tag ? h("span", { class: "tag tag-" + s.tag }, s.tag) : null,
          h("span", { class: "step-text" }),
          s.page
            ? h("button", {
                class: "cite", type: "button",
                onclick: () => showEvidence(s.page),
              }, "p." + s.page)
            : null
        ),
        s.detail ? h("div", { class: "step-detail" }) : null
      );
      stepsEl.append(li);
      const thread = document.getElementById("thread");
      if (thread) thread.scrollTop = thread.scrollHeight;
      await typeInto(li.querySelector(".step-text"), s.text, { chunk: 5, delay: 7 });
      if (s.detail) {
        const d = li.querySelector(".step-detail");
        if (d) await typeInto(d, s.detail, { chunk: 6, delay: 6 });
      }
      await sleep(40);
    }
  }

  // Cite buttons for non-step answers
  const citesEl = root.querySelector("[data-anim=cites]");
  if (citesEl && !steps.length && (m.citations || []).length) {
    citesEl.classList.add("reveal-in");
    for (const c of m.citations) {
      citesEl.append(
        h("button", { class: "cite", type: "button", onclick: () => showEvidence(c.page) }, "Page " + c.page)
      );
    }
  }

  m._playAnim = false;
  root.classList.remove("is-animating");
}

function messageView(m) {
  if (m.role === "user") return h("div", { class: "bubble-user" }, m.content);
  const meta = m.meta || {};
  const status = m.status || meta.status;
  const generalAdvice = Boolean(meta.generalAdvice || meta.warning);
  const playAnim = Boolean(m._playAnim);
  const title =
    status === "pro_only" ? "Needs a technician"
    : status === "not_found" && generalAdvice ? "Not in manual · general tips"
    : status === "not_found" ? "Not in this manual"
    : status === "found" || status === "retrieval_only" ? "From the manual"
    : status === "error" ? "Something went wrong"
    : "Answer";
  const badgeClass =
    status === "pro_only" || status === "error" ? "stop"
    : status === "not_found" || generalAdvice ? "warn"
    : "ok";
  const headline = meta.headline || String(m.content || "").split("\n")[0];
  const summary = meta.summary || meta.message || "";
  const detail = meta.detail || "";
  const steps = generalAdvice ? filterGeneralSteps(meta.steps || []) : (meta.steps || []);

  if (playAnim) {
    return h("div", { class: "bubble-bot is-animating", id: "anim-answer" },
      h("span", { class: "badge " + badgeClass }, title),
      generalAdvice
        ? h("div", { class: "source-banner warn anim-block", "data-anim": "banner" },
            meta.warning || "Not from your manual — general AI tips only.")
        : null,
      h("div", { class: "answer-title anim-block", "data-anim": "title" }),
      summary ? h("div", { class: "answer-body anim-block", "data-anim": "body" }) : null,
      detail ? h("div", { class: "answer-detail anim-block", "data-anim": "detail" }) : null,
      h("ol", { class: "answer-steps", "data-anim": "steps" }),
      !steps.length && (m.citations || []).length
        ? h("div", { class: "cites anim-block", "data-anim": "cites" })
        : null
    );
  }

  const stepNodes = steps.length
    ? h("ol", { class: "answer-steps" },
        steps.map((s) =>
          h("li", {},
            h("div", { class: "step-main" },
              s.tag ? h("span", { class: "tag tag-" + s.tag }, s.tag) : null,
              h("span", { class: "step-text" }, s.text),
              s.page
                ? h("button", {
                    class: "cite", type: "button",
                    onclick: () => showEvidence(s.page),
                  }, "p." + s.page)
                : null
            ),
            s.detail ? h("div", { class: "step-detail" }, s.detail) : null
          )
        )
      )
    : null;

  return h("div", { class: "bubble-bot" },
    h("span", { class: "badge " + badgeClass }, title),
    generalAdvice
      ? h("div", { class: "source-banner warn" },
          meta.warning || "Not from your manual — general AI tips only.")
      : null,
    h("div", { class: "answer-title" }, headline),
    summary ? h("div", { class: "answer-body" }, summary) : null,
    detail ? h("div", { class: "answer-detail" }, detail) : null,
    stepNodes,
    !steps.length && (m.citations || []).length
      ? h("div", { class: "cites" }, ...(m.citations || []).map((c) =>
          h("button", { class: "cite", type: "button", onclick: () => showEvidence(c.page) }, "Page " + c.page)
        ))
      : null
  );
}

function historyView() {
  return h("div", { class: "shell" },
    h("div", { class: "panel" },
      h("h2", {}, "Chat history"),
      h("p", { class: "muted lead" }, state.appliance?.name || ""),
      state.history.length
        ? h("div", { class: "list" }, state.history.map((c) =>
            h("button", {
              class: "item", type: "button",
              onclick: () => openAppliance(state.appliance.id, c.id, false),
            },
              h("strong", {}, c.first_question || c.title || "Chat"),
              h("small", {}, `${c.message_count} messages`)
            )
          ))
        : h("p", { class: "muted" }, "No earlier chats yet."),
      h("div", { class: "actions" },
        h("button", { class: "btn", type: "button", onclick: () => { state.view = "chat"; render(); } }, "Back to chat")
      )
    )
  );
}

function render() {
  const animating = state.messages.find((m) => m._playAnim);
  el.replaceChildren(
    topBar(),
    state.view === "home" ? homeView()
      : state.view === "add" ? addView()
      : state.view === "history" ? historyView()
      : chatView()
  );
  const thread = document.getElementById("thread");
  if (!thread) return;
  const evidence = document.getElementById("evidence-panel");
  if (evidence) evidence.scrollIntoView({ block: "nearest", behavior: "instant" });
  else thread.scrollTop = thread.scrollHeight;

  if (animating) {
    const root = document.getElementById("anim-answer");
    if (root) playAnswerAnimation(root, animating);
  }
}

await loadAppliances();
render();

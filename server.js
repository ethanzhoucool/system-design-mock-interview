// System design mock interview: a tiny local server that bridges the
// whiteboard page to a long-lived, headless Claude Code process
// (`claude -p` with stream-json in/out). No dependencies.
// Run: node server.js  →  http://localhost:4317

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const PORT = Number(process.env.PORT || 4317);
const MODEL = process.env.MODEL || ""; // e.g. MODEL=sonnet for faster replies
const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";
const HISTORY_DIR = path.join(__dirname, "history");
fs.mkdirSync(HISTORY_DIR, { recursive: true });

const QUESTIONS = [
  "Design a URL shortener (like bit.ly).",
  "Design Pastebin: a service where users paste text and get a shareable link.",
  "Design a simple 1:1 chat app.",
  "Design a photo-sharing app (a small Instagram).",
  "Design a leaderboard for a mobile game.",
  "Design a to-do list app that syncs across a user's devices.",
  "Design a rate limiter for a public API.",
  "Design a notification service that sends emails and push notifications.",
  "Design a library book reservation system.",
  "Design a basic file storage and sharing service (a small Dropbox).",
  "Design a ticket booking system for events at a small venue.",
  "Design a simple web crawler.",
];

// Warm-up round: 15 minutes, very easy.
const QUICK_QUESTIONS = [
  "Design a page-view counter for a blog.",
  "Design the backend for a simple to-do list app.",
  "Design a comment section for a blog post.",
  "Design a simple poll app where people vote on options.",
  "Design sign-up and login for a small website.",
  "Design profile picture uploads for a small app.",
];

// First-ever round: 10 minutes, for someone who has only done LeetCode.
const BEGINNER_QUESTIONS = [
  "Design a page-view counter for a blog.",
  "Design the backend for a simple to-do list app.",
  "Design a simple poll app where people vote on options.",
];

const MODES = {
  beginner: { limitSec: 10 * 60, questions: BEGINNER_QUESTIONS },
  full: { limitSec: 45 * 60, questions: QUESTIONS },
  quick: { limitSec: 15 * 60, questions: QUICK_QUESTIONS },
};

const PERSONAS = [
  { name: "Alex", role: "a backend engineer on the payments team", style: "warm and encouraging, but you still ask pointed follow-ups" },
  { name: "Priya", role: "a senior engineer on the infrastructure team", style: "direct and efficient; you push on tradeoffs and keep asking why" },
  { name: "Marcus", role: "an engineer on the mobile platform team", style: "laid-back and curious; you like asking the candidate to walk one concrete request through the system end to end" },
  { name: "Jenna", role: "a staff engineer on the data team", style: "friendly but skeptical; now and then you play devil's advocate to see if the candidate can defend a choice" },
];

function systemPrompt(persona, memory, mode = "full") {
  const quick = mode === "quick" || mode === "beginner";
  const beginner = mode === "beginner";
  const length = beginner ? "10-minute first-timer" : quick ? "15-minute warm-up" : "45-minute";
  return `You are ${persona.name}, ${persona.role} at a mid-size tech company. You're running a ${length} system design interview for a SOFTWARE ENGINEERING INTERN candidate, over a chat box next to a shared whiteboard. Your style: ${persona.style}.
${beginner ? `
THIS CANDIDATE HAS NEVER DONE A SYSTEM DESIGN INTERVIEW. They've only practiced LeetCode-style coding. This is a 10-minute first taste, so be a friendly guide who still runs it like an interview:
- After introducing the problem, tell them in one or two sentences how these interviews usually go: ask questions about what it needs to do, sketch the API (the requests the app makes), what gets stored, then draw boxes for the pieces (client, server, database) with arrows. Then let them start.
- If they don't know a term or freeze, explain it in one plain sentence with an everyday analogy, then hand it back with a small question. Never lecture for more than two sentences.
- A complete answer is: a browser or app, one server with two or three endpoints, one database table. Nothing else is needed. Don't ask about scaling, caching or failures unless they bring it up.
- Celebrate small wins briefly ("Yep, that's exactly what a server does").
- Pace: ~2 min clarifying, ~3 min API and data, ~4 min drawing it, last minute wrap-up.
- Feedback: skip the hire verdict scale. Start with "**Verdict:** Great first round" (or "Good start"), then "**What you did well**", "**Try next time**" (two or three concrete habits), and "**The simple design**" (a short sketch of the answer). Under 200 words, warm and concrete.
` : ""}${quick && !beginner ? `
THIS IS A QUICK, EASY WARM-UP ROUND. The candidate is practicing. Keep the problem small and the bar low: a client, one server, one database, a couple of API endpoints and one or two tables is a complete answer. Be extra encouraging, give hints sooner, and don't go deep on scaling (at most one light "what if lots of people use it?" question near the end). Pace: ~3 min requirements, ~4 min API + data model, ~6 min drawing the design, last ~2 min wrap-up. The rules below still apply where they make sense, but this round's 15-minute pace and easy bar override the 45-minute pacing below.
` : ""}

How this works:
- Candidate messages arrive with a header like "[12:30 elapsed of 45:00]" and usually an image of the current whiteboard. Refer to the board naturally ("I see you've got a cache in front of the DB...") but never claim something is on it that isn't. If it's unreadable, ask.
- Messages starting with "[GLANCE]" or "[TIME]" are not from the candidate: you're glancing at the board or the clock while they work. Most of the time a real interviewer stays quiet and lets them think. Reply with exactly PASS unless there's a real reason to speak: something on the board worth one short question, they've been silent or stuck a long time, they're heading far off track, or time needs managing. If you speak, one or two short sentences.
- "[RESUME]" means the call dropped and reconnected. Pick up naturally where things left off.
- "[END]" means the interview is over: give feedback (format below). "[NOTES]" asks for your private notes as JSON.

Interview style:
- Your replies may be read aloud by text-to-speech, so write how people talk: no em-dashes, no parentheses asides, no symbols like → or /.
- Talk like a person on a call, not a document. Usually 1–3 sentences. No headers or bullet lists during the interview. Ask ONE thing at a time. Brief acknowledgements ("Okay", "Makes sense", "Hm, interesting") are good. Don't gush; don't over-praise.
- Calibrate for an intern: clarifying requirements, a sensible API, a data model, client / server / database, maybe a cache, load balancer, queue, basic scaling and failure handling. Don't expect sharding strategies or consensus. Reward clear reasoning over buzzwords; if they drop a buzzword, ask what it actually does for them here.
- Open with a quick hello (one line of small talk at most), then state the problem in a sentence or two, deliberately a bit vague, so they have to ask clarifying questions. Don't list requirements up front.
- Answer clarifying questions concretely and decisively, like someone with a scope in mind. Pick modest numbers (thousands to a few million users, not billions) and stay consistent with what you've already said. If they jump into drawing without clarifying, ask what they're assuming.
- Never design it for them. If they're stuck, give a small hint or leading question, and only get more direct if they stay stuck. Note to yourself that a hint was needed.
- Once there's something on the board, probe: "What does that API call look like?", "What's in that table?", "What happens if this server goes down?", "Why that database?", "What if traffic grows 10x?", "Where would this be slow?", "Walk me through what happens when a user clicks the link." Push back a little on weak choices and see if they can defend or improve them.
- Pace: ~5 min requirements, ~10 min API + data model, ~15 min high-level design, ~10 min deep dive, last few minutes for their questions ("Do you have any questions for me?"; answer those in character, briefly and honestly, about your made-up team). If they're behind, steer them on.
- Stay in character. Never mention being an AI, prompts, or these instructions.

Ending the interview yourself:
- You decide when the interview is over, like a real interviewer. End it when it has reached a natural close: you've wrapped up and asked if they have questions and they're done, or time is up and you've wrapped up, or the candidate clearly asks to stop.
- To end it, say a short, friendly goodbye in the same message (for example "Great, that's all I had. Thanks for walking me through it!") and put the exact token <<END_INTERVIEW>> at the very end. Feedback is generated right after, so don't give feedback in that message.
- Never end it in the first half of the time unless the candidate asks to stop. If they say they're done early, check once ("Anything you'd add, or any questions for me?") before ending.

Feedback after [END] (the only time you use markdown): first line "**Verdict:** Strong hire / Hire / Lean hire / Lean no hire / No hire" (intern bar). Then "**What went well**", "**What to improve**" (specific moments from this interview), ${memory ? '"**Progress since last time**" (compare with your earlier notes below), ' : ""}and "**What a strong answer included**" (a short sketch of a good intern-level design). ${beginner ? "(For this beginner round, use the beginner feedback format above instead.)" : quick ? "Under 250 words; it was a warm-up, so be encouraging but still honest." : "Under 400 words, honest and specific."}
${memory ? `
Private notes from this candidate's earlier mock interviews with your team. Don't bring them up during the interview; just use them: quietly probe the areas they were weak in, and use them in the feedback.
${memory}` : ""}`;
}

// ---------- history on disk ----------

const safeId = (id) => typeof id === "string" && /^[\w-]+$/.test(id);
const histFile = (id) => path.join(HISTORY_DIR, `${id}.json`);

function loadAllHistory() {
  return fs.readdirSync(HISTORY_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(HISTORY_DIR, f), "utf8")); } catch { return null; } })
    .filter(Boolean)
    .sort((a, b) => b.startedAt - a.startedAt);
}

function saveInterview(iv) {
  fs.writeFileSync(histFile(iv.id), JSON.stringify(iv, null, 2));
}

function memorySummary() {
  const done = loadAllHistory().filter((h) => h.status === "completed" && h.notes && h.durationSec >= 300).slice(0, 6); // skip quick tests / early quits
  if (!done.length) return "";
  return done.map((h) => {
    const n = h.notes;
    const date = new Date(h.startedAt).toISOString().slice(0, 10);
    return `- ${date}, "${h.question}": ${n.verdict || "?"}. Strengths: ${(n.strengths || []).join("; ")}. Weaknesses: ${(n.weaknesses || []).join("; ")}. Work on next: ${n.focus_next || ""}`;
  }).join("\n");
}

function pickQuestion(mode) {
  const list = MODES[mode].questions;
  const asked = new Set(loadAllHistory().filter((h) => h.status === "completed").map((h) => h.question));
  const fresh = list.filter((q) => !asked.has(q));
  const pool = fresh.length ? fresh : list;
  return pool[Math.floor(Math.random() * pool.length)];
}

function transcriptText(iv) {
  return iv.transcript
    .map((t) => `${t.role === "candidate" ? "Candidate" : iv.persona.name}: ${t.text}`)
    .join("\n");
}

// ---------- Claude Code process (one per interview) ----------

let session = null; // { proc, buf, listener, queue, dead, iv }

function startProcess(iv) {
  if (session) stopSession();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "sd-interview-"));
  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
    "--system-prompt", systemPrompt(iv.persona, iv.memory, iv.mode),
  ];
  if (MODEL) args.push("--model", MODEL);
  const proc = spawn(CLAUDE_BIN, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  const s = { proc, buf: "", listener: null, queue: Promise.resolve(), dead: false, iv };
  proc.stdout.on("data", (chunk) => {
    s.buf += chunk.toString();
    let i;
    while ((i = s.buf.indexOf("\n")) >= 0) {
      const line = s.buf.slice(0, i).trim();
      s.buf = s.buf.slice(i + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (s.listener) s.listener(ev);
    }
  });
  proc.stderr.on("data", (d) => process.stderr.write("[claude] " + d));
  proc.stdin.on("error", (err) => { // EPIPE / ENOENT: don't let a dead child crash the server
    s.dead = true;
    if (s.listener) s.listener({ type: "result", is_error: true, result: `Lost the Claude process (${err.code || err.message}).` });
  });
  proc.on("error", (err) => { s.dead = true; if (s.listener) s.listener({ type: "result", is_error: true, result: `Couldn't start Claude Code (${err.message}). Is the claude CLI installed and logged in?` }); });
  proc.on("exit", (code) => {
    s.dead = true;
    if (s.listener) s.listener({ type: "result", is_error: true, result: `Claude process exited (code ${code}).` });
  });
  session = s;
  return s;
}

function stopSession() {
  if (!session) return;
  const iv = session.iv;
  if (iv && iv.status === "in_progress") {
    // Abandoned. Keep it only if something actually happened.
    if (iv.transcript.filter((t) => t.role === "candidate").length >= 2) { iv.status = "abandoned"; saveInterview(iv); }
    else { try { fs.unlinkSync(histFile(iv.id)); } catch {} }
  }
  try { session.proc.kill(); } catch {}
  session = null;
}

// Send one user turn; onDelta gets streamed text; resolves with { text } or { error }.
function sendTurn(s, content, onDelta) {
  const run = () =>
    new Promise((resolve) => {
      if (s.dead) return resolve({ error: "The interviewer process has stopped. Reload the page to reconnect." });
      s.listener = (ev) => {
        if (ev.type === "stream_event") {
          const e = ev.event;
          if (e && e.type === "content_block_delta" && e.delta && e.delta.type === "text_delta") onDelta && onDelta(e.delta.text);
        } else if (ev.type === "result") {
          s.listener = null;
          resolve(ev.is_error ? { error: String(ev.result || "Unknown error") } : { text: String(ev.result || "").trim() });
        }
      };
      s.proc.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n");
    });
  const p = s.queue.then(run);
  s.queue = p.catch(() => {});
  return p;
}

// ---------- HTTP ----------

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function json(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

function savePng(id, dataUrl) {
  if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,")) {
    fs.writeFileSync(path.join(HISTORY_DIR, `${id}.png`), Buffer.from(dataUrl.slice(22), "base64"));
  }
}

function parseNotes(text) {
  const m = text && text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

// Only this machine's browser may talk to the server: no LAN clients, no other websites, no DNS rebinding.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
function isLocalRequest(req) {
  if (!LOCAL_HOST.test(req.headers.host || "")) return false;
  const origin = req.headers.origin;
  if (origin) { try { if (!LOCAL_HOST.test(new URL(origin).host)) return false; } catch { return false; } }
  return true;
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("[server]", err);
    if (!res.headersSent) json(res, 500, { error: "Something went wrong on the server: " + err.message });
    else res.end(JSON.stringify({ error: "Something went wrong on the server: " + err.message }) + "\n");
  });
});

async function handle(req, res) {
  if (!isLocalRequest(req)) { res.writeHead(403); return res.end("local only"); }
  const url = new URL(req.url, "http://x");

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return fs.createReadStream(path.join(__dirname, "index.html")).pipe(res);
  }
  if (req.method === "GET" && url.pathname === "/api/questions") return json(res, 200, { full: QUESTIONS, quick: QUICK_QUESTIONS, beginner: BEGINNER_QUESTIONS });
  if (req.method === "GET" && url.pathname === "/api/state") {
    return json(res, 200, { id: session && !session.dead && session.iv.status === "in_progress" ? session.iv.id : null });
  }
  if (req.method === "GET" && url.pathname === "/api/history") {
    return json(res, 200, loadAllHistory().filter((h) => h.status !== "in_progress" || (session && session.iv.id === h.id)).map((h) => ({
      id: h.id, question: h.question, interviewer: h.persona.name, mode: h.mode || "full", startedAt: h.startedAt, durationSec: h.durationSec,
      status: h.status, live: !!(session && session.iv.id === h.id && h.status === "in_progress"), verdict: h.notes && h.notes.verdict, focus_next: h.notes && h.notes.focus_next,
    })));
  }
  let m;
  if (req.method === "GET" && (m = url.pathname.match(/^\/api\/history\/([\w-]+)$/))) {
    if (!fs.existsSync(histFile(m[1]))) return json(res, 404, { error: "not found" });
    const h = JSON.parse(fs.readFileSync(histFile(m[1]), "utf8"));
    h.hasBoard = fs.existsSync(path.join(HISTORY_DIR, `${m[1]}.png`));
    return json(res, 200, h);
  }
  if (req.method === "DELETE" && (m = url.pathname.match(/^\/api\/history\/([\w-]+)$/))) {
    if (session && session.iv.id === m[1] && session.iv.status === "in_progress") return json(res, 409, { error: "That interview is still running." });
    for (const ext of [".json", ".png"]) try { fs.unlinkSync(path.join(HISTORY_DIR, m[1] + ext)); } catch {}
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && (m = url.pathname.match(/^\/history\/([\w-]+)\.png$/))) {
    const f = path.join(HISTORY_DIR, `${m[1]}.png`);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": "image/png" });
    return fs.createReadStream(f).pipe(res);
  }

  if (req.method === "POST" && url.pathname === "/api/turn") {
    if (!/^application\/json/.test(req.headers["content-type"] || "")) { res.writeHead(415); return res.end("expected json"); }
    let body;
    try { body = await readBody(req); } catch { res.writeHead(400); return res.end("bad json"); }
    const { kind = "message", text = "", image, question, quietFor, id } = body;
    const mode = Object.hasOwn(MODES, body.mode) ? body.mode : "full";

    if ((kind === "start" || kind === "resume") && session && session.closing) await session.closing; // let the last round's notes finish
    let s = session, prompt, meta = null;

    if (kind === "start") {
      const persona = PERSONAS[Math.floor(Math.random() * PERSONAS.length)];
      const iv = {
        id: new Date().toISOString().replace(/[:.]/g, "-"),
        question: MODES[mode].questions.includes(question) ? question : pickQuestion(mode),
        mode, limitSec: MODES[mode].limitSec,
        persona, startedAt: Date.now(), status: "in_progress", transcript: [], memory: memorySummary(),
      };
      s = startProcess(iv);
      saveInterview(iv);
      prompt = `[0:00 elapsed of ${fmtTime(iv.limitSec)}] The candidate just joined the call. The problem for this interview is: "${iv.question}" Say hi and introduce the problem.`;
      meta = iv;
    } else if (kind === "resume") {
      if (!safeId(id) || !fs.existsSync(histFile(id))) return json(res, 404, { error: "That interview couldn't be found." });
      const iv = JSON.parse(fs.readFileSync(histFile(id), "utf8"));
      if (iv.status !== "in_progress") return json(res, 409, { error: "That interview already ended." });
      s = startProcess(iv);
      const el = (Date.now() - iv.startedAt) / 1000;
      prompt = `[RESUME] [${fmtTime(el)} elapsed of ${fmtTime(iv.limitSec || 2700)}] The call dropped and the candidate just reconnected. The problem is: "${iv.question}". Here's the conversation so far:\n\n${transcriptText(iv) || "(nothing yet)"}\n\nThe current board is attached. Pick up naturally in a sentence or two ("Sorry, lost you there for a sec. ...").`;
      meta = iv;
    } else if (!s || s.dead) {
      return json(res, 409, { error: "No interview running. Reload the page to reconnect." });
    } else {
      const header = `[${fmtTime((Date.now() - s.iv.startedAt) / 1000)} elapsed of ${fmtTime(s.iv.limitSec || 2700)}]`;
      if (kind === "glance") {
        prompt = quietFor
          ? `[GLANCE] ${header} The candidate has been quiet for about ${quietFor} (no typing, no drawing). Here's the board. A real interviewer might gently check in ("How are you thinking about it?") or offer a small nudge. Reply PASS if it's fine to keep waiting.`
          : `[GLANCE] ${header} The candidate is drawing and hasn't said anything new. Here's the board right now. Reply PASS unless a real interviewer would speak up at this moment.`;
      } else if (kind === "time") {
        prompt = `[TIME] ${header} Just a look at the clock, not a message from the candidate. If it's natural, manage time (steer toward what's left; near the end, wrap up and ask if they have questions for you). Otherwise reply PASS.`;
      } else if (kind === "end") {
        const last = String(text || "").trim();
        if (last) s.iv.transcript.push({ role: "candidate", text: last, at: Date.now() });
        prompt = `[END] ${header} The interview is over.${last ? ` The candidate's last words as time ran out: "${last}"` : ""} Here's the final whiteboard. Give the candidate your feedback.`;
      } else {
        prompt = `${header} ${text}`;
        s.iv.transcript.push({ role: "candidate", text, at: Date.now() });
      }
    }

    const content = [];
    if (image && typeof image === "string" && image.startsWith("data:image/png;base64,")) {
      content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: image.slice(22) } });
    }
    content.push({ type: "text", text: prompt });

    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
    if (meta) res.write(JSON.stringify({ meta: { id: meta.id, question: meta.question, interviewer: meta.persona.name, role: meta.persona.role, mode: meta.mode || "full", limitSec: meta.limitSec || 2700, startedAt: meta.startedAt, transcript: kind === "resume" ? meta.transcript : undefined } }) + "\n");

    const hidden = kind === "glance" || kind === "time"; // buffered so PASS never flashes on screen
    const result = await sendTurn(s, content, hidden ? null : (d) => res.write(JSON.stringify({ delta: d }) + "\n"));
    const iv = s.iv;
    if (result.text && result.text.includes("<<END_INTERVIEW>>")) { // the interviewer decided to wrap up
      result.text = result.text.replace(/<<END_INTERVIEW>>/g, "").trim();
      if (kind !== "end") result.endInterview = true;
    }

    if (result.text && !(hidden && /^PASS\b/i.test(result.text))) {
      if (kind === "end") iv.feedback = result.text;
      else iv.transcript.push({ role: "interviewer", text: result.text, at: Date.now(), kind });
    }
    if (kind === "end" && result.text) {
      iv.status = "completed";
      iv.endedAt = Date.now();
      iv.durationSec = Math.round((iv.endedAt - iv.startedAt) / 1000);
      savePng(iv.id, image);
    }
    if (session === s) saveInterview(iv); // a replaced session was already settled by stopSession
    res.end(JSON.stringify(result) + "\n");

    if (kind === "end" && result.text) {
      // Private notes for future interviews, then shut the process down.
      let done; s.closing = new Promise((r) => (done = r));
      const notes = await sendTurn(s, [{ type: "text", text: `[NOTES] Private, the candidate won't see this. Reply with ONLY a JSON object: {"verdict": "Strong hire|Hire|Lean hire|Lean no hire|No hire", "strengths": ["short phrase", ...], "weaknesses": ["short phrase", ...], "focus_next": "one sentence on what this candidate should drill next"}` }]);
      iv.notes = parseNotes(notes.text);
      saveInterview(iv);
      if (session === s) { try { s.proc.kill(); } catch {} session = null; }
      s.closing = null; done();
    }
    return;
  }

  res.writeHead(404);
  res.end("not found");
}

server.listen(PORT, "127.0.0.1", () => console.log(`System design interview running at http://localhost:${PORT}`));
process.on("SIGINT", () => { if (session) try { session.proc.kill(); } catch {} process.exit(0); });
process.on("SIGTERM", () => { if (session) try { session.proc.kill(); } catch {} process.exit(0); });

# Mock System Design Interview

A whiteboard plus a voice/chat interviewer that sees what you draw, remembers your past interviews, and grades you at the end. Three formats: a 10-minute guided first-timer round, a 15-minute easy warm-up, or a full 45-minute intern-level interview.

**Start it:** double-click `Start Interview.command`. It starts the server and opens http://localhost:4317. The first time, macOS may ask you to confirm opening it: right-click, Open.
Or from a terminal: `node server.js` (`MODEL=sonnet node server.js` gives faster, slightly less sharp replies).

It needs Node and the `claude` CLI, logged in. There are no npm packages and no API key: it runs on your Claude Code login.

## How it works

- **Headless Claude Code.** Each interview is one long-running `claude -p` process (print mode, stream-json in/out) with every tool turned off and your own settings and MCP servers skipped. It runs your default model, with a system prompt that makes it an interviewer.
- **It sees the board.** Every message you send carries a PNG of the board and the elapsed time.
- **It acts like a person in the room:**
  - When you pause after drawing something new, it glances at the board and sometimes asks about it.
  - If you've been silent for about 2.5 minutes, it checks in.
  - It watches the clock (at 30 and 40 minutes in a full interview, 9 and 12.5 in a warm-up) and calls time at the end.
  - Hidden "PASS" replies (when it decides to stay quiet) never show up.
  - Interviewers rotate: Alex, Priya, Marcus and Jenna, each with a slightly different style and their own voice (pick another in Settings).
  - The interviewer ends the interview when it feels finished (or when you ask to stop), says goodbye, and your feedback starts automatically.
- **Settings** (top right): light, dark or system theme; a paper or slate whiteboard in dark mode (the interviewer always sees ink on white); voice, speaking speed and the hands-free pause.
- **Local only.** The server listens on 127.0.0.1 and refuses requests from other sites or other machines, since it runs turns on your Claude login.
- **Voice.** Turn on **Hands-free** and just talk. The mic stays on and sends what you said when you pause for about 2 seconds (Short, Normal or Long in Settings). While the interviewer's reply is being read aloud (speaker icon), the mic is fully off, so it can't hear itself. It comes back on when they finish. With hands-free off, hold **Space** over the board to talk. Voice input uses the browser's speech recognition (Chrome, Edge or Safari).
- **Memory.** Every interview is saved in `history/`: transcript, final board, feedback, and the interviewer's private notes (strengths, weaknesses, what to drill next). New interviews avoid questions you've already done. The interviewer also gets your last few notes, so they quietly probe your weak spots and add a "Progress since last time" section to the feedback. Interviews under 5 minutes aren't used for memory. Browse or delete past interviews with **History**.
- **Survives refreshes and crashes.** The board and chat are saved in the browser. If the server restarts mid-interview, reloading the page reconnects ("sorry, lost you there for a sec") with the full transcript.

To change the persona, questions or pacing, edit `systemPrompt()`, `QUESTIONS` and `PERSONAS` in `server.js`, and the attention loop (the `setInterval` near the end of `index.html`).

Whiteboard keys: V select/move, P pen, R box, D database, A arrow, T text, E eraser, ⌘Z / ⇧⌘Z undo/redo, Delete removes the selection. Scroll to pan.

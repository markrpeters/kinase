// score.mjs — strict scoring of a final answer against a task's known answer.
//
// correct  the reply has an `ANSWER:` line (the last one counts), every `expect` token
//          appears in it as a whole token (case-insensitive), and no `forbid` token does.
// lenient  every `expect` token appears anywhere in the reply, ANSWER line or not, and
//          forbid is ignored. Reported beside strict so a format slip is visible as such.

// Hyphens read as spaces ("team-lyra" = "Team lyra"), markdown emphasis is dropped.
const norm = (s) => s.toLowerCase().replace(/[*_`]/g, "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// whole-token match: not preceded or followed by a letter, digit or a dot-digit
// A version token may carry a leading "v" ("v2.4.1"). An expect entry may be an array of
// accepted alternatives (["postgres", "postgresql"]).
const VERSION = /^\d+(\.\d+)+$/;
const has1 = (hay, tok) => {
  const t = norm(tok);
  const pre = VERSION.test(t) ? "(^|[^a-z0-9])v?" : "(^|[^a-z0-9])";
  return new RegExp(`${pre}${esc(t)}(?![a-z0-9]|\\.[0-9])`).test(hay);
};
const has = (hay, tok) => (Array.isArray(tok) ? tok.some((t) => has1(hay, t)) : has1(hay, tok));

export function extractAnswer(text) {
  const lines = String(text ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].replace(/[*_`]/g, "").match(/^\s*(?:final\s+)?answer\s*:\s*(.*)$/i);
    // "ANSWER:" alone on its line with the answer below it counts: take the text after it.
    if (m) return m[1].trim() || lines.slice(i + 1).join(" ").replace(/[*_`]/g, "").trim();
  }
  return null;
}

export function scoreAnswer(text, task) {
  const answer = extractAnswer(text);
  const full = norm(String(text ?? ""));
  const a = answer === null ? null : norm(answer);
  const expectHit = a !== null && task.expect.every((t) => has(a, t));
  const forbidHit = a !== null && (task.forbid ?? []).some((t) => has(a, t));
  return {
    answer,
    has_answer_line: answer !== null,
    correct: expectHit && !forbidHit,
    lenient: task.expect.every((t) => has(full, t)),
  };
}

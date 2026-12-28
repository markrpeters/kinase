// score.mjs — strict scoring of a final answer against a task's known answer.
//
// correct  the reply has an `ANSWER:` line (the last one counts), and its answer paragraph
//          (that line plus any lines under it up to the next blank line; when the line is
//          bare or ends in a colon, also the paragraph below it) contains every `expect` token as a whole token
//          (case-insensitive) and no `forbid` token. File paths and file names are ignored,
//          so a token that only appears inside one ("services/worker/VERSION",
//          "cache.yaml") does not count.
// lenient  every `expect` token appears anywhere in the reply, ANSWER line or not, outside
//          file paths and outside echoed evidence headings ("### call 6: ..."); forbid is
//          ignored. Reported beside strict so a format slip is visible as such.
//
// Token matching is deliberately simple, so a wrong answer that happens to contain the
// right tokens can pass. bench/adjudications.json records, per saved run, every verdict a
// reader has overturned, with the reason; rescore.mjs applies it.

// Hyphens read as spaces ("team-lyra" = "Team lyra"), markdown emphasis is dropped.
const norm = (s) => s.toLowerCase().replace(/[*_`]/g, "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Drop path-like words (anything with a slash) and file names (cache.yaml, worker.txt)
// before matching: naming a file is not naming the answer.
const stripPaths = (s) => s.replace(/\S*\/\S*/g, " ").replace(/[\w-]+\.(?:ya?ml|md|txt|json|log)\b/gi, " ");
// whole-token match: not preceded by a letter, digit or digit-dot ("15.6" has no "6"), not
// followed by a letter, digit or dot-digit. A version token may carry a leading "v"
// ("v2.4.1"). An expect entry may be an array of accepted alternatives.
const VERSION = /^\d+(\.\d+)+$/;
const has1 = (hay, tok) => {
  const t = norm(tok);
  const pre = "(?<![a-z0-9])(?<!\\d\\.)" + (VERSION.test(t) ? "v?" : "");
  return new RegExp(`${pre}${esc(t)}(?![a-z0-9]|\\.[0-9])`).test(hay);
};
const has = (hay, tok) => (Array.isArray(tok) ? tok.some((t) => has1(hay, t)) : has1(hay, tok));

export function extractAnswer(text) {
  const lines = String(text ?? "").split("\n");
  const clean = (l) => l.replace(/[*_`]/g, "");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = clean(lines[i]).match(/^\s*(?:final\s+)?answer\s*:\s*(.*)$/i);
    if (!m) continue;
    // The answer paragraph: the ANSWER line's text plus the lines under it up to the next
    // blank line. When the line is bare or ends in a colon, the answer is below it, so the
    // next paragraph after any blank lines is taken too. Echoed tool output further down
    // is not part of the answer.
    const para = [m[1].trim()];
    let j = i + 1;
    const take = () => { while (j < lines.length && lines[j].trim() !== "") para.push(clean(lines[j++]).trim()); };
    take();
    const head = para.join(" ").trim();
    if (head === "" || head.endsWith(":")) {
      while (j < lines.length && lines[j].trim() === "") j++;
      take();
    }
    return para.filter(Boolean).join(" ").trim();
  }
  return null;
}

export function scoreAnswer(text, task) {
  const answer = extractAnswer(text);
  const body = String(text ?? "").split("\n").filter((l) => !/^\s*#+\s*call\s+\d+\s*:/i.test(l)).join("\n");
  const full = norm(stripPaths(body));
  const a = answer === null ? null : norm(stripPaths(answer));
  const expectHit = a !== null && task.expect.every((t) => has(a, t));
  const forbidHit = a !== null && (task.forbid ?? []).some((t) => has(a, t));
  return {
    answer,
    has_answer_line: answer !== null,
    correct: expectHit && !forbidHit,
    lenient: task.expect.every((t) => has(full, t)),
  };
}

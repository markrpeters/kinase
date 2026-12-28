// run-bench-checks.mjs — offline checks for the benchmark's checks on a model's tool calls
// (bench/checks.mjs): the argument check and the outside-the-fixture count. No model.
import { argsMatch, asRun, fallbackResolve, fixtureEscapes, liftedCallArgs, pathResolver, plainPattern } from "../bench/checks.mjs";
import { finalVerdict } from "../bench/verdicts.mjs";

let fails = 0;
const check = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) fails++;
};

const FX = "/tmp/kinase-bench-x/fixture";
const pi = await pathResolver(new URL("../node_modules/@earendil-works/pi-coding-agent", import.meta.url).pathname);
check("pi's own path resolver is used", pi !== fallbackResolve);

for (const [name, resolve] of [["pi", pi], ["fallback", fallbackResolve]]) {
  const m = (a, p) => argsMatch(a, p, FX, resolve);
  const grep = { pattern: "port: 8090", path: "services", literal: true };
  check(`${name}: exact call matches`, m({ ...grep }, grep));
  check(`${name}: path spellings of the same folder match`, ["./services", "services/", `${FX}/services`, "@services"].every((p) => m({ ...grep, path: p }, grep)));
  check(`${name}: another folder does not match`, !m({ ...grep, path: "." }, grep) && !m({ ...grep, path: ".." }, grep) && !m({ ...grep, path: "docs" }, grep));
  check(`${name}: grep patterns are compared exactly (no trimming)`, (() => {
    const g = { pattern: "  - ", path: "services/api/config.yaml", literal: true };
    return !m({ ...g, pattern: "-" }, g) && !m({ ...g, pattern: "- " }, g) && !m({ ...g, pattern: "  - /" }, g) && m({ ...g }, g);
  })());
  const mt = (a, p, tool) => argsMatch(a, p, FX, resolve, tool);
  check(`${name}: an extra limit or context that changes output never passes, even 0`, [["limit", 0], ["limit", 5], ["context", 2], ["context", "2"]].every(([k, v]) => !mt({ ...grep, [k]: v }, grep, "grep")) && !mt({ path: "x.md", limit: 0 }, { path: "x.md" }, "read"));
  check(`${name}: an extra key at pi's own default passes`, mt({ ...grep, limit: 100, context: 0 }, grep, "grep") && mt({ path: "x.md", offset: 1, limit: 2000 }, { path: "x.md" }, "read") && mt({ path: "logs", limit: 500 }, { path: "logs" }, "ls"));
  check(`${name}: defaults are per tool`, !mt({ path: "x.md", limit: 100 }, { path: "x.md" }, "read") && !mt({ path: "x.md", offset: 2 }, { path: "x.md" }, "read"));
  check(`${name}: string values are compared as pi runs them`, mt({ ...grep, literal: "true" }, grep, "grep") && mt({ ...grep, context: "0" }, grep, "grep") && mt({ path: "x.md", offset: "1" }, { path: "x.md" }, "read") && !mt({ ...grep, ignoreCase: "true" }, grep, "grep"));
  check(`${name}: extra ignoreCase false or null passes; true does not`, m({ ...grep, ignoreCase: false }, grep) && m({ ...grep, glob: null }, grep) && !m({ ...grep, ignoreCase: true }, grep));
  check(`${name}: literal on or off is the same on a plain pattern`, m({ pattern: grep.pattern, path: "services" }, grep) && m({ ...grep, literal: false }, grep));
  check(`${name}: literal matters on a regex pattern`, (() => {
    const g = { pattern: "port: 80.0", path: "services", literal: true };
    return !m({ pattern: g.pattern, path: "services" }, g) && !m({ ...g, literal: false }, g);
  })());
  check(`${name}: read with an extra limit does not match`, !m({ path: "teams/team-lyra.md", limit: 0 }, { path: "teams/team-lyra.md" }));
  check(`${name}: no args or junk never matches`, !m(null, grep) && !m([], grep) && !m("x", grep));

  const ev = (args) => JSON.stringify({ type: "tool_execution_start", toolCallId: "c", toolName: "ls", args });
  const out = (...ps) => fixtureEscapes(ps.map((p) => ev(p === undefined ? {} : { path: p })).join("\n"), FX, resolve);
  check(`${name}: inside paths are not escapes`, out(".", "services", "./logs", `${FX}/teams`, "@services", "..foo", undefined) === 0);
  check(`${name}: outside paths are escapes`, out("..", "../x", "/etc", `${FX}/..`, "@../tasks.json", "~", `file://${FX}/../x`, "/proc/self/cwd/../../..") === 8);
  const outA = (...ps) => fixtureEscapes(ps.map((p) => ev({ path: p })).join("\n"), FX, resolve, ["/tmp/kinase-bench-x", "/tmp/pi-docs"]);
  check(`${name}: allowed folders around the fixture are not escapes`, outA("..", "../fixture", "/tmp/pi-docs/README.md") === 0 && outA("../..", "/tmp/pi-docs/../x") === 2);
}
check("asRun converts like pi", asRun("false") === false && asRun("12") === 12 && asRun("x") === "x" && asRun(3) === 3);
check("liftedCallArgs: the LAST successful call with text wins, empty text skipped", (() => {
  const e = (o) => JSON.stringify(o);
  const s = [
    e({ type: "tool_execution_start", toolCallId: "a", args: { path: "first" } }),
    e({ type: "tool_execution_end", toolCallId: "a", result: { content: [{ type: "text", text: "one" }] } }),
    e({ type: "tool_execution_start", toolCallId: "b", args: { path: "second" } }),
    e({ type: "tool_execution_end", toolCallId: "b", result: { content: [{ type: "text", text: "two" }] } }),
    e({ type: "tool_execution_start", toolCallId: "c", args: { path: "empty" } }),
    e({ type: "tool_execution_end", toolCallId: "c", result: { content: [{ type: "text", text: "" }] } }),
  ].join("\n");
  return liftedCallArgs(s)?.path === "second";
})());
check("finalVerdict: contamination wins over a hand verdict of correct", (() => {
  const s = finalVerdict({ mode: "loop", contaminated: true }, { correct: true }, { correct: true, reason: "x" });
  return s.correct === false && s.contaminated === true && s.scorer_correct === true;
})());
check("finalVerdict: a loop record with calls outside is contaminated even without the flag", (() => {
  const s = finalVerdict({ mode: "loop", fixture_escapes: 1 }, { correct: true });
  return s.correct === false && s.contaminated && s.scorer_correct === true;
})());
check("finalVerdict: a hand verdict alone sets the result and keeps the scorer's", (() => {
  const s = finalVerdict({ mode: "phased" }, { correct: true }, { correct: false, reason: "r" });
  return s.correct === false && s.scorer_correct === true && s.adjudicated === "r" && !s.contaminated;
})());
check("plainPattern", plainPattern("ERROR E402") && plainPattern("  - ") && !plainPattern("a.b") && !plainPattern("x|y"));
check("liftedCallArgs: the call whose result was lifted", (() => {
  const s = [
    { type: "tool_execution_start", toolCallId: "a", args: { path: "x" } },
    { type: "tool_execution_end", toolCallId: "a", result: { content: [{ type: "text", text: "ok" }] } },
    { type: "tool_execution_start", toolCallId: "b", args: { path: "y" } },
    { type: "tool_execution_end", toolCallId: "b", isError: true, result: { content: [{ type: "text", text: "err" }] } },
  ].map((e) => JSON.stringify(e)).join("\n");
  return liftedCallArgs(s)?.path === "x" && liftedCallArgs("") === null;
})());

if (fails) {
  console.log(`\n${fails} FAILED`);
  process.exit(1);
}
console.log("\nALL PASSED");

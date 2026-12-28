// run-bench-checks.mjs — offline checks for the benchmark's checks on a model's tool calls
// (bench/checks.mjs): the argument check and the outside-the-fixture count. No model.
import { argsMatch, fallbackResolve, fixtureEscapes, liftedCallArgs, pathResolver, plainPattern } from "../bench/checks.mjs";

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
  check(`${name}: extra limit, context or offset never passes, even 0`, ["limit", "context", "offset"].every((k) => !m({ ...grep, [k]: 0 }, grep) && !m({ ...grep, [k]: 5 }, grep)));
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
  check(`${name}: outside paths are escapes`, out("..", "../x", "/etc", `${FX}/..`, "@../tasks.json", "~", `file://${FX}/../x`) === 7);
}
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

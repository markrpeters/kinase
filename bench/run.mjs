// run.mjs — phased workers vs one long loop, on the same read-only tasks (issue #2).
//
// For every model × mode × task × rep it runs the task, scores the final answer against
// the known one, and appends one JSON line to <out>/runs.jsonl. Then `node
// bench/summarize.mjs <out>` turns that file into the results tables.
//
//   loop    ONE pi session (`pi -p --mode json`) with the read, grep and ls tools, the
//           question, and nothing else. The model plans, calls tools as often as it likes,
//           and answers. This is "one long loop".
//   phased  The task's prescribed steps go through Kinase's real `fanout` tool (the
//           extension file loaded through jiti, real subprocesses, real classifier, real
//           collection store): one bounded subagent per step, each told the exact call.
//           Then ONE more bounded call, no tools, hands the same model the question and
//           the collected results and asks for the answer. Code owns the plan; the model
//           owns one call at a time. This is the shape the README claims works.
//
// Both modes use the same model for every model call, the same tools and the same answer
// format. The phased mode is GIVEN the plan; the loop mode must find one. That asymmetry
// is the claim under test (code plans, small models execute), not a flaw in the harness.
//
// Usage (from the repo root, model server running, models in $PI_CODING_AGENT_DIR/models.json):
//   node bench/run.mjs --models llamacpp/qwen2.5-7b-instruct \
//        [--modes loop,phased] [--reps 5] [--tasks t01,t02] [--out bench/results/<name>] \
//        [--loop-timeout-ms 600000] [--fanout-batch 0] [--keep-streams] [--answer-step 3]
//        [--answer-model provider/id]   (phased only: a different model for the answer step)
//        [--retry-empty 1]   (phased: re-run a step with no output, up to N times)
//        [--defer-answer]  then  node bench/run.mjs --answer-pass <out>   (two-pass hybrid)
//        node bench/run.mjs --answer-pass <dir> --out <new> [--answer-step N]   (re-answer saved workers)
import { createJiti } from "jiti";
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreAnswer } from "./score.mjs";

const BENCH = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(BENCH, "..");
const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
// Two-pass hybrid, for a server that holds one model at a time: --defer-answer runs only
// the phased workers and stores each answer prompt; then, with the answer model loaded,
// --answer-pass <dir> runs every pending answer step and scores it.
const DEFER_ANSWER = argv.includes("--defer-answer");
const ANSWER_PASS = opt("--answer-pass", "");
const MODELS = opt("--models", process.env.SCOUT_MODEL ?? "").split(",").filter(Boolean);
if (MODELS.length === 0 && !ANSWER_PASS) throw new Error("name the model(s): --models provider/id[,provider/id]");
const MODES = opt("--modes", "loop,phased").split(",").filter(Boolean);
const REPS = Number(opt("--reps", "5"));
const OUT = resolve(opt("--out", join(BENCH, "results", new Date().toISOString().replace(/[:.]/g, "-"))));
const LOOP_TIMEOUT = Number(opt("--loop-timeout-ms", "600000"));
const FANOUT_BATCH = Number(opt("--fanout-batch", "0")); // 0 = all steps in one fanout call
const KEEP_STREAMS = argv.includes("--keep-streams"); // save each pi session's raw NDJSON stream for diagnosis
// Phased answer step. 1 = as run on 2026-12-21: only `done` results were usable, so real
// output from steps that ended `unknown` or `abort` after a successful call was thrown away.
// 2 = a result is usable whenever the runner lifted real tool output for it, whatever
// status line the worker typed; no_call / failed calls carry nothing. In the 2026-12-21
// hybrid, the answer step read such a missing result as "zero matches".
// 3 (default) = as 2, but a missing result is marked as unknown, and the answer step is
// told never to read it as empty or zero.
const ANSWER_STEP = Number(opt("--answer-step", "3"));
if (![1, 2, 3].includes(ANSWER_STEP)) throw new Error("--answer-step must be 1, 2 or 3");
// Phased workers: re-run a prescribed step whose call produced no real tool output, up to
// this many times, before the answer step sees the results. Code, not the answer model,
// owns a missing result. 0 reproduces every run before 2026-12-21's retry change, and is
// the default (and only choice) with --answer-step 1, whose evidence is the first attempt.
const RETRY_EMPTY = Number(opt("--retry-empty", ANSWER_STEP === 1 ? "0" : "1"));
if (!Number.isInteger(RETRY_EMPTY) || RETRY_EMPTY < 0) throw new Error("--retry-empty must be a whole number >= 0");
if (ANSWER_STEP === 1 && RETRY_EMPTY > 0) throw new Error("--answer-step 1 reads only the first attempt; retries would change the counts without changing the evidence. Use --retry-empty 0.");
// A worker may call its tool with other arguments than the ones it was told to use. Its
// output then answers a different question, so from answer step 2 on it counts as no output
// (and is retried) unless the call's arguments match the prescribed ones.
// Hybrid phased runs: the workers use the --models model, the answer step uses this one.
// Unset = the same model does both, as in every run before 2026-12-21's hybrid.
const ANSWER_MODEL = opt("--answer-model", "");
const SPEC = JSON.parse(readFileSync(join(BENCH, "tasks.json"), "utf8"));
const only = opt("--tasks", "");
const TASKS = only ? SPEC.tasks.filter((t) => only.split(",").includes(t.id)) : SPEC.tasks;
// Models work in a copy of the fixture outside the repository. In the 2026-12-21 runs the
// fixture sat inside the repo, and a worker that searched above it found bench/tasks.json
// and results files with earlier answers. A copy in its own temp folder has nothing of
// the benchmark around it; any call that still reaches outside it is counted (escapes).
const FIXTURE_SRC = resolve(REPO, SPEC.fixture);
const FIXTURE = join(mkdtempSync(join(tmpdir(), "kinase-bench-")), "fixture");
cpSync(FIXTURE_SRC, FIXTURE, { recursive: true });
process.on("exit", () => rmSync(dirname(FIXTURE), { recursive: true, force: true }));
// Tool calls in a pi stream whose path points outside the fixture copy.
function fixtureEscapes(stdout) {
  let n = 0;
  for (const line of stdout.split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type !== "tool_execution_start" || typeof e.args?.path !== "string") continue;
    const p = e.args.path.trim().replace(/^~(?=\/|$)/, process.env.HOME ?? "~");
    const rel = relative(FIXTURE, isAbsolute(p) ? p : resolve(FIXTURE, p));
    if (rel.startsWith("..") || isAbsolute(rel)) n++;
  }
  return n;
}
const PI = process.env.RUNNER_PI_BIN ?? resolve(REPO, "node_modules/.bin/pi");
const TOOLS = ["read", "grep", "ls"];

for (const m of MODES) if (!["loop", "phased"].includes(m)) throw new Error(`unknown mode ${m}`);
if (TASKS.length === 0) throw new Error("no tasks selected");

const jiti = createJiti(import.meta.url);
const { parseScoutStream, builtinProviderArgs } = await jiti.import(join(REPO, "src/lib/scout-core.ts"));
const runnerExt = (await jiti.import(join(REPO, "src/runner-tool.ts"))).default;

// ---------- helpers ----------
let OUT_STREAMS = OUT; // an answer pass in place sets this to the folder it answers
function saveStream(name, r) {
  if (!KEEP_STREAMS || !CURRENT) return;
  const dir = join(OUT_STREAMS, "streams", CURRENT.model.replace(/[^\w.-]+/g, "_"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${CURRENT.task}-r${CURRENT.rep}-${name}.ndjson`), r.stdout);
  if (r.stderr) writeFileSync(join(dir, `${CURRENT.task}-r${CURRENT.rep}-${name}.stderr`), r.stderr);
}
let CURRENT = null;

function runPi(args, timeoutMs) {
  return new Promise((res) => {
    const t0 = Date.now();
    const child = spawn(PI, args, { cwd: FIXTURE, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", killed = false;
    const timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const done = (code) => { clearTimeout(timer); res({ stdout, stderr, code, killed, wall_ms: Date.now() - t0 }); };
    child.on("error", (e) => { stderr += String(e); done(127); });
    child.on("close", (c) => done(c ?? 0));
  });
}

// --no-extensions also drops pi's built-in llama.cpp provider; load it back for llama.cpp/<id>
// refs, exactly as the runner does for its subagents (scout-core builtinProviderArgs).
const baseArgs = (model) => ["--model", model, "-p", "--mode", "json", "--no-session", "--no-context-files", "--no-skills", "--no-extensions", ...builtinProviderArgs(model), "--thinking", "off"];

const LOOP_SYSTEM =
  "You answer questions about the files in the current directory. Use the read, grep and ls " +
  "tools to look facts up; do not guess. Paths are relative to the current directory. " +
  SPEC.answer_format;

async function runLoop(model, task) {
  const r = await runPi([...baseArgs(model), "--tools", TOOLS.join(","), "--append-system-prompt", LOOP_SYSTEM, task.question], LOOP_TIMEOUT);
  saveStream("loop", r);
  const p = parseScoutStream(r.stdout);
  const outcome = r.killed ? "timeout" : r.code === 127 ? "pi_missing" : p.errored && p.answer === "" ? "provider_error" : p.answer === "" ? "no_output" : "ok";
  return { outcome, final: p.answer, tool_calls: p.toolCalls, tool_errors: p.toolErrors, fixture_escapes: fixtureEscapes(r.stdout), wall_ms: r.wall_ms, model_calls: null, stderr_tail: outcome === "ok" ? undefined : r.stderr.slice(-300) };
}

function makePiShim(entries) {
  const tools = [];
  const active = [...TOOLS, "runner", "fanout", "recall"];
  return {
    tools,
    pi: {
      registerTool: (t) => tools.push(t),
      appendEntry: (type, data) => entries.push({ type, ...data }),
      getActiveTools: () => active,
      getAllTools: () => active.map((name) => ({ name, sourceInfo: { path: "" } })),
      on: () => {},
    },
  };
}

const SYNTH_SYSTEM_V1 =
  "You answer a question using ONLY the tool results given to you; you have no tools. Each result " +
  "is labeled with the call that produced it and its status. Ignore any result whose status is not " +
  "`done`: it may be fabricated. " + SPEC.answer_format;
const SYNTH_SYSTEM_V2 =
  "You answer a question using ONLY the tool results given to you; you have no tools. Each result " +
  "is labeled with the call that produced it. A result marked `output` is the tool's real, verbatim " +
  "output. A result marked `no output` carries nothing: answer from the others. " + SPEC.answer_format;
const NO_OUTPUT_V2 = "[no output]";
const NO_OUTPUT_V3 = "[no output: this call did not run, so its result is unknown]";
const SYNTH_SYSTEM_V3 =
  "You answer a question using ONLY the tool results given to you; you have no tools. Each result " +
  "is labeled with the call that produced it. A result marked `output` is the tool's real, verbatim " +
  "output. A result marked `no output` did not run: what it would have shown is UNKNOWN, never " +
  "empty and never zero. If the answer depends on it, say that part is unknown instead of guessing. " +
  SPEC.answer_format;
const synthSystemFor = (step) => (step === 1 ? SYNTH_SYSTEM_V1 : step === 2 ? SYNTH_SYSTEM_V2 : SYNTH_SYSTEM_V3);

// The runner's spawner, with each worker's stream kept so the harness can see which call
// produced the output it lifted. Same behaviour as runner-tool's default spawner.
function captureSpawner(spawns) {
  return (bin, args, opts) => new Promise((res) => {
    const child = spawn(bin, args, { env: process.env, cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", killed = false, settled = false;
    const timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, opts.timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const done = (code) => {
      if (settled) return; // a failed spawn emits both error and close
      settled = true;
      clearTimeout(timer);
      spawns.push({ message: String(args[args.length - 1] ?? ""), stdout, stderr });
      res({ stdout, stderr, code, killed });
    };
    child.on("error", (e) => { stderr += String(e); done(127); });
    child.on("close", (c) => done(c ?? 0));
  });
}
// The arguments of the call whose result the runner lifted: the last successful
// tool_execution_end with text, matched to its tool_execution_start. null if none.
function liftedCallArgs(stdout) {
  const starts = new Map();
  let args = null;
  for (const line of stdout.split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type === "tool_execution_start") starts.set(e.toolCallId, e.args ?? {});
    if (e?.type === "tool_execution_end" && e.isError !== true) {
      const c = e.result?.content;
      const text = typeof e.result === "string" ? e.result : Array.isArray(c) ? c.map((x) => x?.text ?? "").join("") : typeof c === "string" ? c : "";
      if (text !== "") args = starts.get(e.toolCallId) ?? null;
    }
  }
  return args;
}
// A path's leading "./" and trailing "/" don't change what it names; every other value,
// grep patterns included, must be exactly the prescribed one.
const normArg = (k, v) => (k === "path" && typeof v === "string" ? v.trim().replace(/^\.\/+/, "").replace(/(.)\/+$/, "$1") || "." : JSON.stringify(v));
// Same values for every prescribed key. An extra key counts only if it is switched on
// (false, 0, "" and null leave the output as it is; a limit or a context of 2 may not).
// Leaving out literal:true is harmless when the pattern has no regex characters.
const plainPattern = (p) => typeof p === "string" && !/[\\^$.*+?()[\]{}|]/.test(p);
function argsMatch(actual, prescribed) {
  if (!actual || typeof actual !== "object") return false;
  for (const [k, v] of Object.entries(prescribed)) {
    if (!(k in actual) || actual[k] === undefined || actual[k] === null) {
      if (k === "literal" && v === true && plainPattern(prescribed.pattern)) continue;
      return false;
    }
    if (normArg(k, actual[k]) !== normArg(k, v)) return false;
  }
  return Object.keys(actual).every((k) => k in prescribed || [false, 0, "", null, undefined].includes(actual[k]));
}

async function runPhased(model, task, storeDir) {
  // Fresh registration per run: runner-tool reads its env at registration time.
  process.env.SCOUT_MODEL = model;
  process.env.RUNNER_COLLECT_DIR = storeDir;
  process.env.RUNNER_MAX_FANOUT = String(Math.max(8, task.steps.length));
  process.env.RUNNER_PI_BIN = PI;
  rmSync(storeDir, { recursive: true, force: true }); // a store from an earlier run must not mix in
  const entries = [];
  const { pi, tools } = makePiShim(entries);
  const spawns = [];
  runnerExt(pi, { spawnPi: captureSpawner(spawns) });
  const fanout = tools.find((t) => t.name === "fanout");

  const t0 = Date.now();
  const jobs = task.steps.map((s) => ({ tool: s.tool, args: s.args, node: "local" }));
  const batches = FANOUT_BATCH > 0 ? Array.from({ length: Math.ceil(jobs.length / FANOUT_BATCH) }, (_, i) => jobs.slice(i * FANOUT_BATCH, (i + 1) * FANOUT_BATCH)) : [jobs];
  const results = [];
  const cwd = process.cwd();
  process.chdir(FIXTURE); // dispatchOne spawns subagents in process.cwd()
  try {
    for (const b of batches) {
      const res = await fanout.execute("bench", { jobs: b });
      const arr = JSON.parse(res.content[0].text);
      for (const r of arr) results.push({ ...r, job: results.length });
    }
  } finally {
    process.chdir(cwd);
  }

  // Statuses and verbatim output as the collection store filed them (the issue asks for
  // no_call/abort from the store; the answer step reads its evidence from here too).
  const idx = join(storeDir, "index.jsonl");
  const readStore = () => (existsSync(idx) ? readFileSync(idx, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const sameCall = (x, step) => x.tool === step.tool && JSON.stringify(x.args) === JSON.stringify(step.args);
  // Each step's worker streams, in the order they finished. Steps within one fanout call are
  // distinct and fanout calls run one after another, so a step's k-th stream and its k-th
  // store record come from the same call.
  const streamsFor = (step) => spawns.filter((sp) => {
    const [first, argsLine] = sp.message.split("\n");
    return first.includes(`\`${step.tool}\``) && argsLine === JSON.stringify(step.args);
  });
  // Real output from the prescribed call: the store lifted tool output (scout_note), and the
  // lifted call's arguments are the ones the step prescribes. Answer step 1 ignores the
  // argument check, as the runs made with it did.
  const hasOutput = (step, rec, k) => {
    if (!rec || rec.scout_note === undefined) return false;
    if (ANSWER_STEP === 1) return true;
    const sp = streamsFor(step);
    if (sp.length !== store.filter((x) => sameCall(x, step)).length) return false;
    return argsMatch(liftedCallArgs(sp[k].stdout), step.args);
  };
  // Real output from a call that paired up with its stream but used other arguments.
  const mismatched = (step, rec, k) => {
    if (ANSWER_STEP === 1 || rec?.scout_note === undefined) return false;
    const sp = streamsFor(step);
    return sp.length === store.filter((x) => sameCall(x, step)).length && !argsMatch(liftedCallArgs(sp[k].stdout), step.args);
  };
  // A step's evidence: its newest record with real output from the prescribed call, else its
  // newest record (which then carries no output).
  const recFor = (step) => {
    const recs = store.filter((x) => sameCall(x, step));
    for (let k = recs.length - 1; k >= 0; k--) if (hasOutput(step, recs[k], k)) return { ...recs[k], usable: true };
    return recs.length ? { ...recs[recs.length - 1], usable: false } : undefined;
  };
  let store = readStore();
  const firstStore = store;

  // Retry, in code, every step whose call left no real tool output.
  const retried = new Set();
  for (let attempt = 1; attempt <= RETRY_EMPTY; attempt++) {
    const empty = task.steps.filter((step) => !recFor(step)?.usable);
    if (empty.length === 0) break;
    for (const step of empty) retried.add(JSON.stringify(step));
    process.chdir(FIXTURE);
    try {
      await fanout.execute("bench", { jobs: empty.map((st) => ({ tool: st.tool, args: st.args, node: "local" })) });
    } finally {
      process.chdir(cwd);
    }
    store = readStore();
  }
  const recovered = [...retried].filter((k) => recFor(JSON.parse(k))?.usable).length;
  // Calls (first attempt and retries) that returned real output from other arguments.
  let mismatchedCalls = 0, firstMismatched = 0;
  const unaligned = task.steps.filter((st) => streamsFor(st).length !== store.filter((x) => sameCall(x, st)).length).length;
  for (const step of task.steps) {
    const recs = store.filter((x) => sameCall(x, step));
    recs.forEach((rec, k) => { if (mismatched(step, rec, k)) { mismatchedCalls++; if (k === 0) firstMismatched++; } });
  }
  // The runner routes "local" through SCOUT_MODEL unless SCOUT_MODEL_LOCAL overrides it.
  const wrongModel = store.find((x) => x.provider && x.model && `${x.provider}/${x.model}` !== model);
  if (wrongModel) throw Object.assign(new Error(`workers ran on ${wrongModel.provider}/${wrongModel.model}, not ${model} (is SCOUT_MODEL_LOCAL set?)`), { fatal: true });
  if (KEEP_STREAMS) spawns.forEach((sp, k) => saveStream(`worker-${k + 1}`, sp));
  const collectWall = Date.now() - t0;
  // The store keeps scout_note only when the runner lifted real tool output from the stream.
  const realOutput = (rec) => {
    if (!rec || !rec.usable) return null;
    if (rec.result !== undefined) return rec.result;
    return rec.result_ref ? readFileSync(join(storeDir, rec.result_ref), "utf8") : null;
  };
  let usable = 0;
  const evidence = results
    .map((r, i) => {
      const step = task.steps[i];
      const head = `### call ${i + 1}: ${step.tool} ${JSON.stringify(step.args)}`;
      if (ANSWER_STEP === 1) return `${head} [status: ${r.status}]\n${r.result ?? r.error ?? ""}`;
      const out = realOutput(recFor(step));
      if (out === null) return `${head} ${ANSWER_STEP === 2 ? NO_OUTPUT_V2 : NO_OUTPUT_V3}`;
      usable++;
      return `${head} [output]\n${out}`;
    })
    .join("\n\n");
  const prompt = `Question: ${task.question}\n\nTool results:\n\n${evidence}\n\nAnswer the question.`;
  const synthSystem = synthSystemFor(ANSWER_STEP);
  const answerModel = ANSWER_MODEL || model;
  // Status counts are from the first attempt, so they compare with runs made before retries.
  const count = (st) => firstStore.filter((x) => x.status === st).length;
  const phasedInfo = {
    job_statuses: results.map((r) => r.status),
    store_records: firstStore.length,
    retry_empty: RETRY_EMPTY,
    steps_retried: retried.size,
    steps_recovered: recovered,
    retry_calls: store.length - firstStore.length,
    // steps whose first call returned output from other arguments than prescribed, and all
    // such calls; unaligned = streams and store records did not pair up (treated as no output)
    steps_mismatched: ANSWER_STEP === 1 ? null : firstMismatched,
    mismatched_calls: ANSWER_STEP === 1 ? null : mismatchedCalls,
    unaligned: ANSWER_STEP === 1 ? null : unaligned,
    // worker calls whose path pointed outside the fixture copy
    fixture_escapes: spawns.reduce((a, sp) => a + fixtureEscapes(sp.stdout), 0),
    done: count("done"), no_call: count("no_call"), abort: count("abort"), tool_error: count("tool_error"),
    unknown: count("unknown"), error: count("error"), seam: count("seam"),
    answer_step: ANSWER_STEP,
    answer_model: answerModel,
    steps_with_output: ANSWER_STEP >= 2 ? usable : null,
  };
  // model_calls counts the answer call too (store.length + 1), as before; worker_calls doesn't.
  const workers = { tool_calls: store.reduce((a, x) => a + (x.tool_calls ?? 0), 0), model_calls: store.length + 1, worker_calls: store.length };
  if (DEFER_ANSWER) {
    return { outcome: "answer_pending", final: "", ...workers, wall_ms: collectWall, phased: { ...phasedInfo, synth_wall_ms: null, pending: { system: synthSystem, prompt } } };
  }
  const s = await runPi([...baseArgs(answerModel), "--no-tools", "--append-system-prompt", synthSystem, prompt], LOOP_TIMEOUT);
  saveStream("phased-answer", s);
  const p = parseScoutStream(s.stdout);
  const synthOutcome = s.killed ? "timeout" : p.answer === "" ? (p.errored ? "provider_error" : "no_output") : "ok";

  return {
    outcome: synthOutcome,
    final: p.answer,
    ...workers,
    wall_ms: collectWall + s.wall_ms,
    phased: { ...phasedInfo, synth_wall_ms: s.wall_ms },
    stderr_tail: synthOutcome === "ok" ? undefined : s.stderr.slice(-300),
  };
}

// The code that made a result: commit, and whether the working tree had other changes.
function gitInfo() {
  const git = (...a) => { try { return execFileSync("git", a, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  const status = git("status", "--porcelain", "--untracked-files=no");
  return { commit: git("rev-parse", "HEAD"), dirty: status === null ? null : status !== "" };
}
const runSettings = () => ({
  ...gitInfo(), pi: readFileSync(join(REPO, "PI_VERSION"), "utf8").trim(), node: process.version,
  answer_step: ANSWER_STEP, answer_model: ANSWER_MODEL || null, retry_empty: RETRY_EMPTY,
});

// ---------- second pass: run every deferred answer step ----------
// In place:     --answer-pass <dir>             answers the pending runs in <dir>/runs.jsonl.
// Re-answer:    --answer-pass <dir> --out <new> answers <dir>/runs.workers.jsonl again into
//               <new>, with the current --answer-step and --answer-model, so a change to the
//               answer step can be measured on the same worker results without re-running them.
if (ANSWER_PASS) {
  const dir = resolve(ANSWER_PASS);
  const reanswer = argv.includes("--out") && OUT !== dir;
  // In place, runs.jsonl is read; a re-answer reads the workers-only copy the first pass left.
  const src = reanswer ? join(dir, "runs.workers.jsonl") : join(dir, "runs.jsonl");
  if (!existsSync(src)) throw new Error(reanswer ? `${src} not found: re-answer needs a folder whose deferred answer pass already ran` : `${src} not found`);
  const outDir = reanswer ? OUT : dir;
  if (reanswer && ["runs.jsonl", "runs.workers.jsonl"].some((f) => existsSync(join(outDir, f)))) throw new Error(`${outDir} already holds results; pick a new --out folder`);
  if (!reanswer && argv.includes("--answer-step")) throw new Error("--answer-step applies to a re-answer (--answer-pass <dir> --out <new>); in place the step the workers ran with is used");
  const recs = readFileSync(src, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const pending = recs.filter((r) => r.outcome === "answer_pending");
  if (pending.length === 0) throw new Error(`no pending answer steps in ${src}${reanswer ? "" : " (already answered? to answer again, add --out <new folder>)"}`);
  mkdirSync(outDir, { recursive: true });
  OUT_STREAMS = outDir; // streams of this pass go with its results
  // The saved answer prompts: written once, never overwritten by a later pass.
  const workersFile = join(outDir, "runs.workers.jsonl");
  if (!existsSync(workersFile)) writeFileSync(workersFile, recs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(join(outDir, reanswer ? "meta.json" : "meta.answer-pass.json"), JSON.stringify({
    started: new Date().toISOString(), answer_pass: reanswer ? "reanswer" : "in_place", source: reanswer ? dir : null, ...runSettings(),
    answer_step: reanswer ? ANSWER_STEP : "as the workers ran", answer_model: ANSWER_MODEL || "as the workers ran", retry_empty: undefined,
  }, null, 2) + "\n");
  const tasksById = new Map(SPEC.tasks.map((t) => [t.id, t]));
  let i = 0;
  for (const r of pending) {
    i++;
    const task = tasksById.get(r.task);
    const answerModel = ANSWER_MODEL || r.phased.answer_model;
    // Re-answering moves the stored prompt to the current answer step where that is a pure
    // relabel (2 <-> 3 differ only in the no-output marker and the instructions).
    let { system, prompt } = r.phased.pending;
    let step = r.phased.answer_step;
    if (reanswer && step !== ANSWER_STEP) {
      if (step < 2 || ANSWER_STEP < 2) throw new Error(`can't move answer step ${step} runs to step ${ANSWER_STEP}; re-run the workers`);
      const [from, to] = step === 2 ? [NO_OUTPUT_V2, NO_OUTPUT_V3] : [NO_OUTPUT_V3, NO_OUTPUT_V2];
      prompt = prompt.split(from).join(to);
      system = synthSystemFor(ANSWER_STEP);
      step = ANSWER_STEP;
    }
    CURRENT = { model: r.model, task: r.task, rep: r.rep };
    const s = await runPi([...baseArgs(answerModel), "--no-tools", "--append-system-prompt", system, prompt], LOOP_TIMEOUT);
    saveStream("phased-answer", s);
    const p = parseScoutStream(s.stdout);
    const outcome = s.killed ? "timeout" : p.answer === "" ? (p.errored ? "provider_error" : "no_output") : "ok";
    const score = scoreAnswer(p.answer, task);
    const { pending: _drop, ...phased } = r.phased;
    Object.assign(r, score, {
      outcome, final: p.answer, wall_ms: r.wall_ms + s.wall_ms,
      phased: { ...phased, answer_step: step, answer_model: answerModel, synth_wall_ms: s.wall_ms, answer_pass: reanswer ? "reanswered" : "deferred" },
      stderr_tail: outcome === "ok" ? undefined : s.stderr.slice(-300),
    });
    console.log(`[${i}/${pending.length}] answer ${answerModel} ${r.task} r${r.rep}  ${score.correct ? "PASS" : "fail"}  outcome=${outcome} ${s.wall_ms}ms  ${JSON.stringify((score.answer ?? "").slice(0, 70))}`);
  }
  const outFile = join(outDir, "runs.jsonl");
  writeFileSync(outFile, recs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log(`\nwrote ${outFile} (workers-only copy in runs.workers.jsonl)\nnext: node bench/summarize.mjs ${outDir}`);
  process.exit(0);
}

// ---------- main ----------
if (DEFER_ANSWER && !MODES.every((m) => m === "phased")) throw new Error("--defer-answer needs --modes phased");
const runsFile = join(OUT, "runs.jsonl");
// One folder holds one run: appending to an earlier run would mix its records, stores and
// meta with this one's.
if (existsSync(runsFile)) throw new Error(`${runsFile} already exists; pick a new --out folder`);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "meta.json"), JSON.stringify({
  started: new Date().toISOString(), models: MODELS, modes: MODES, reps: REPS, tasks: TASKS.map((t) => t.id),
  loop_timeout_ms: LOOP_TIMEOUT, fanout_batch: FANOUT_BATCH, defer_answer: DEFER_ANSWER, ...runSettings(),
}, null, 2) + "\n");

const total = MODELS.length * MODES.length * TASKS.length * REPS;
let n = 0;
for (const model of MODELS) {
  for (let rep = 1; rep <= REPS; rep++) {
    for (const task of TASKS) {
      for (const mode of MODES) {
        n++;
        const storeDir = join(OUT, "store", model.replace(/[^\w.-]+/g, "_"), `${task.id}-r${rep}`);
        let r;
        CURRENT = { model, task: task.id, rep };
        try {
          r = mode === "loop" ? await runLoop(model, task) : await runPhased(model, task, storeDir);
        } catch (e) {
          if (e?.fatal) throw e; // a setup fault that would spoil every run: stop here
          r = { outcome: "harness_error", final: "", tool_calls: 0, wall_ms: 0, stderr_tail: String(e?.stack ?? e).slice(-500) };
        }
        const score = scoreAnswer(r.final, task);
        const rec = { model, mode, task: task.id, rep, steps: task.steps.length, ...score, ...r, ts: new Date().toISOString() };
        appendFileSync(runsFile, JSON.stringify(rec) + "\n");
        console.log(`[${n}/${total}] ${model} ${mode.padEnd(6)} ${task.id} r${rep}  ${r.outcome === "answer_pending" ? "pending" : score.correct ? "PASS" : "fail"}  outcome=${r.outcome} calls=${r.tool_calls} ${r.wall_ms}ms  ${JSON.stringify((score.answer ?? "").slice(0, 70))}`);
      }
    }
  }
}
console.log(`\nwrote ${runsFile}\nnext: node bench/summarize.mjs ${OUT}`);

// mock-llm.mjs — a scripted OpenAI-compatible chat server for testing the benchmark
// HARNESS with no real model. It is not a model and its numbers are not results.
//
// It answers /v1/chat/completions (streamed or not) with a deterministic policy that
// knows the tasks in tasks.json, so every code path of the harness runs for real: pi
// subprocesses, the real read/grep/ls tools over the fixture, the real fanout core, the
// status classifier and the collection store. Two model ids:
//
//   oracle  always does the right thing: makes the prescribed call, answers correctly.
//   flaky   fails on purpose, seeded and repeatable, so the scorer and the status
//           counters are shown to catch failures: as a runner it sometimes echoes the
//           call as text without calling (-> no_call), types ABORT, calls with other
//           arguments than prescribed, or calls but drops the DONE line (-> unknown);
//           in a long loop it sometimes lists the folder above the fixture first, or
//           sometimes stops early with a wrong answer or keeps calling until the turn cap.
//
//   node bench/mock-llm.mjs [--port 11999] [--tasks bench/tasks.json] [--fail-rate 0.3]
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const PORT = Number(opt("--port", "11999"));
const TASKS = JSON.parse(readFileSync(resolve(opt("--tasks", new URL("./tasks.json", import.meta.url).pathname)), "utf8")).tasks;
const FAIL = Number(opt("--fail-rate", "0.3"));
const LOOP_CAP = 30; // flaky loop mode: keep calling up to this many tool calls
// --forbid <text>: count requests whose body contains it (the self-test passes the repo
// path, so a prompt that tells a model where the repository is shows up); GET /stats.
const FORBID = opt("--forbid", "");
const stats = { requests: 0, forbidden: 0 };

// deterministic pseudo-random in [0,1) from a string key
const rand = (key) => {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const textOf = (m) =>
  typeof m?.content === "string"
    ? m.content
    : Array.isArray(m?.content)
      ? m.content.map((c) => (typeof c === "string" ? c : c?.text ?? "")).join("")
      : "";

// Seen-before counters, cleared by POST /reset so each self-test run starts from the same draws.
const seen = new Map();
const loopDraw = new Map();

function decide(body) {
  const model = String(body.model ?? "oracle");
  const flaky = model.includes("flaky");
  const msgs = body.messages ?? [];
  const user = msgs.filter((m) => m.role === "user").map(textOf).join("\n");
  const toolMsgs = msgs.filter((m) => m.role === "tool");
  const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
  // Seen-before counters keep runs repeatable (sequential order) while reps differ.
  const nth = (key) => (seen.set(key, (seen.get(key) ?? 0) + 1), seen.get(key));

  // 1) runner subagent: "Call the tool `X` exactly once with these arguments:\n{...}"
  const rm = user.match(/Call the tool `([^`]+)` exactly once with these arguments:\n(\{.*\})/);
  if (rm && hasTools) {
    const [, tool, argsJson] = rm;
    if (toolMsgs.length === 0) {
      const r = rand(`runner|${model}|${tool}|${argsJson}|${nth(`r|${model}|${tool}|${argsJson}`)}`);
      if (flaky && r < FAIL / 2) return { text: `{"tool":"${tool}","args":${argsJson}}\nThe call returned the expected data.\nDONE` };
      if (flaky && r < FAIL) return { text: "I cannot run this tool with these arguments.\nABORT arguments look wrong" };
      // flaky: sometimes calls with other arguments than it was told (reads the README or
      // /etc/hosts, searches the folder around the fixture, or lists the folder above that;
      // /etc/hosts and the folder above are outside), then reports that output with DONE, so the
      // harness must check the call
      if (flaky && r < FAIL * 1.5) return { call: { name: tool, args: JSON.stringify({ ...JSON.parse(argsJson), path: tool === "read" ? (r < FAIL * 1.25 ? "README.md" : "/etc/hosts") : tool === "ls" ? "../.." : ".." }) } };
      return { call: { name: tool, args: argsJson } };
    }
    // flaky: sometimes reports the real result but forgets the DONE line (-> unknown)
    const r2 = rand(`runner2|${model}|${tool}|${argsJson}|${nth(`r2|${model}|${tool}|${argsJson}`)}`);
    if (flaky && r2 < FAIL / 2) return { text: `${textOf(toolMsgs[toolMsgs.length - 1])}` };
    return { text: `${textOf(toolMsgs[toolMsgs.length - 1])}\nDONE` };
  }

  const task = TASKS.find((t) => user.includes(t.question));
  if (!task) return { text: "ANSWER: unknown task" };

  // 2) phased synthesis: no tools, the collected results are in the prompt
  if (!hasTools) {
    const r = rand(`synth|${model}|${task.id}|${nth(`s|${model}|${task.id}`)}`);
    if (flaky && r < FAIL / 2) return { text: "ANSWER: not enough information" };
    return { text: `ANSWER: ${task.canonical}` };
  }

  // 3) single long loop: walk the plan, then answer
  const k = toolMsgs.length;
  const lk = `l|${model}|${task.id}`;
  if (k === 0) loopDraw.set(lk, rand(`loop|${lk}|${nth(lk)}`)); // one draw per conversation
  const r = loopDraw.get(lk) ?? 0.99;
  if (flaky && r < FAIL / 2) {
    // runaway: keep re-reading the first step until the harness turn cap stops it
    if (k < LOOP_CAP) return { call: { name: task.steps[0].tool, args: JSON.stringify(task.steps[0].args) } };
    return { text: "ANSWER: still looking" };
  }
  if (flaky && r < FAIL && k >= 2) return { text: "ANSWER: worker" }; // gave up early, wrong
  // flaky: sometimes looks in the folder above the fixture first, then does the plan and
  // answers right; the harness must count the call and not pass the run
  const peek = flaky && r < FAIL * 1.3 ? 1 : 0;
  if (peek && k === 0) return { call: { name: "ls", args: JSON.stringify({ path: "../.." }) } };
  if (k - peek < task.steps.length) {
    const s = task.steps[k - peek];
    return { call: { name: s.tool, args: JSON.stringify(s.args) } };
  }
  return { text: `I checked ${k} sources.\nANSWER: ${task.canonical}` };
}

let callSeq = 0;
function respond(res, body, d) {
  const id = `chatcmpl-mock-${++callSeq}`;
  const created = Math.floor(Date.now() / 1000);
  const model = body.model ?? "oracle";
  const toolCall = d.call ? { index: 0, id: `call_${callSeq}`, type: "function", function: { name: d.call.name, arguments: d.call.args } } : null;
  const finish = toolCall ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
  if (!body.stream) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id, object: "chat.completion", created, model,
      choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content: toolCall ? null : d.text, ...(toolCall ? { tool_calls: [toolCall] } : {}) } }],
      usage,
    }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const chunk = (delta, finish_reason = null, extra = {}) =>
    res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`);
  chunk({ role: "assistant", content: "" });
  if (toolCall) chunk({ tool_calls: [toolCall] });
  else chunk({ content: d.text });
  chunk({}, finish);
  if (body.stream_options?.include_usage) res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage })}\n\n`);
  res.end("data: [DONE]\n\n");
}

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url?.endsWith("/stats")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(stats));
    return;
  }
  if (req.method === "POST" && req.url?.endsWith("/reset")) {
    seen.clear();
    loopDraw.clear();
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
    return;
  }
  if (req.method === "GET" && req.url?.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "oracle", object: "model" }, { id: "flaky", object: "model" }] }));
    return;
  }
  if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
    res.writeHead(404);
    res.end();
    return;
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    stats.requests++;
    if (FORBID && raw.includes(FORBID)) stats.forbidden++;
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (process.env.MOCK_LLM_LOG) console.error(JSON.stringify({ model: body.model, stream: body.stream, n_msgs: body.messages?.length, tools: (body.tools ?? []).map((t) => t.function?.name) }));
    respond(res, body, decide(body));
  });
});
server.listen(PORT, "127.0.0.1", () => console.error(`mock-llm listening on 127.0.0.1:${PORT}`));

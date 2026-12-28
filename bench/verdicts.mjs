// verdicts.mjs — how a run's final verdict is made from the scorer's result, a hand verdict
// (adjudications.json) and contamination. Contamination always wins: a run whose evidence
// or calls reached outside the fixture is never a pass, whatever a hand verdict says.
//   record   a runs.jsonl record (r.contaminated, r.mode, r.fixture_escapes)
//   score    scoreAnswer()'s result for r.final
//   verdict  the matching adjudications.json entry, or undefined
export function finalVerdict(record, score, verdict) {
  const s = { ...score };
  if (verdict) {
    s.scorer_correct = score.correct;
    s.correct = verdict.correct;
    s.adjudicated = verdict.reason;
    if (verdict.contaminated) s.contaminated = true;
  }
  if (record.contaminated || (record.mode === "loop" && (record.fixture_escapes ?? 0) > 0)) {
    if (!("scorer_correct" in s)) s.scorer_correct = score.correct;
    s.correct = false;
    s.contaminated = true;
  }
  return s;
}

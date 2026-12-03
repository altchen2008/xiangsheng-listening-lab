import test from "node:test";
import assert from "node:assert/strict";
import { alignCharacters, groupScores, laughterScore, pairedScore, readSegments, segmentAt } from "../dist/scoring.mjs";

test("normalization supports punctuation, compatibility characters and supplementary Han", () => {
  const alignment = alignCharacters("𠮷，ＡＢ！", "𠮷 ab");
  assert.equal(alignment.errors, 0);
  assert.equal(alignment.length, 3);
});

test("digit spellings, spoken pronouns and equivalent interjections carry no edit cost", () => {
  const alignment = alignCharacters("它说：早上六点啊！ 哎，哦。", "他说早上６点呀，唉，噢！");
  assert.equal(alignment.errors, 0);
  assert.equal(alignment.length, 9);
  assert.equal(alignCharacters("早上六点", "早上7点").errors, 1);
  assert.equal(alignCharacters("您醒了吗", "醒了吗").errors, 1);
});

test("alignment explains substitution, insertion and missing text", () => {
  const errors = (expected, actual) => alignCharacters(expected, actual).edits.filter(edit => edit.kind !== "equal");
  assert.deepEqual(errors("听戏", "听，细！"), [{ kind: "replace", expected: "戏", actual: "细", start: 2, end: 3 }]);
  assert.deepEqual(errors("听戏", "听场戏"), [{ kind: "insert", expected: "", actual: "场", start: 1, end: 2 }]);
  assert.deepEqual(errors("听戏", "戏"), [{ kind: "delete", expected: "听", actual: "", start: 0, end: 0 }]);
});

const segments = [
  { id: "1", start: 0, end: 3, reference: "听相声呀", laughter: true },
  { id: "2", start: 3.5, end: 5, reference: "谁", laughter: true },
  { id: "3", start: 5, end: 8, reference: "我的天哪", laughter: false },
  { id: "4", start: 8, end: 9, reference: "好", laughter: false }
];
test("aggregate CER uses character totals, includes empty recognitions, skips missing rows", () => {
  const models = new Map([["1", {text:"听相声啊！"}], ["2", {text:""}], ["3", {text:"我的天"}]]);
  const [clean, laughter] = groupScores(segments, models);
  assert.deepEqual([laughter.length, laughter.errors, laughter.deletions, laughter.evaluated], [5, 1, 1, 2]);
  assert.deepEqual([clean.length, clean.errors, clean.evaluated, clean.total], [4, 1, 1, 2]);
});
test("independent laugh metrics handle positive, negative and unknown judgments", () => {
  const decisions = new Map([["1", true], ["2", false], ["3", true]]);
  assert.deepEqual(laughterScore(segments, row => decisions.get(row.id)), {
    hits: 1, misses: 1, falseAlarms: 1, correctNegatives: 0, evaluated: 3
  });
});
test("half-open boundaries allow a gap and reject overlapping intervals", () => {
  assert.deepEqual(readSegments({segments}), segments);
  assert.equal(segmentAt(segments, 3.2), undefined);
  assert.equal(segmentAt(segments, 5).id, "3");
  assert.throws(() => readSegments({segments:[segments[1], segments[0]]}));
});

test("paired CER uses only matched laughter clips with complete results on both sides", () => {
  const results = [
    {id:"1", reference:"听相声呀", clean:{text:"听相声啊。"}, mixed:{text:"听响声啊。"}},
    {id:"2", reference:"谁", clean:{text:""}, mixed:{text:"谁"}},
    {id:"3", reference:"我的天哪", clean:{text:""}, mixed:{text:"我的天哪"}},
    {id:"4", reference:"好", clean:{text:"好"}}
  ];
  assert.deepEqual(pairedScore(segments, {segments:results}), {count:2,length:5,cleanErrors:1,mixedErrors:1});
  results[0].reference = "另一个剧本";
  results[1].mixed = null;
  assert.deepEqual(pairedScore(segments, {segments:results}), {count:0,length:0,cleanErrors:0,mixedErrors:0});
});

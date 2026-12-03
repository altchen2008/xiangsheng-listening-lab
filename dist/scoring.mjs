const equivalents = new Map([
  ...Array.from("零一二三四五六七八九", (digit, index) => [digit, String(index)]),
  ["〇", "0"],
  ["她", "他"], ["它", "他"],
  ["呀", "啊"], ["唉", "哎"], ["噢", "哦"],
]);
const graphemes = new Intl.Segmenter("zh", { granularity: "grapheme" });

// Match normalized characters, with source offsets for highlighting the original text.
function comparisonUnits(value) {
  const units = [];
  for (const { segment, index } of graphemes.segment(value)) {
    const cleaned = segment.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
    for (const character of cleaned) {
      units.push({
        key: equivalents.get(character) ?? character,
        original: segment,
        start: index,
        end: index + segment.length,
      });
    }
  }
  return units;
}

export function normalizedChars(value) {
  return comparisonUnits(value).map(unit => unit.key);
}

export function alignCharacters(reference, hypothesis) {
  const left = comparisonUnits(reference);
  const right = comparisonUnits(hypothesis);
  const distance = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = 0; i <= left.length; i++) distance[i][0] = i;
  for (let j = 0; j <= right.length; j++) distance[0][j] = j;
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      distance[i][j] = Math.min(
        distance[i - 1][j] + 1,
        distance[i][j - 1] + 1,
        distance[i - 1][j - 1] + Number(left[i - 1].key !== right[j - 1].key)
      );
    }
  }

  let i = left.length;
  let j = right.length;
  const edits = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && distance[i][j] === distance[i - 1][j - 1] + Number(left[i - 1].key !== right[j - 1].key)) {
      const expected = left[--i];
      const actual = right[--j];
      edits.push({
        kind: expected.key === actual.key ? "equal" : "replace",
        expected: expected.original, actual: actual.original, start: actual.start, end: actual.end,
      });
    } else if (i > 0 && distance[i][j] === distance[i - 1][j] + 1) {
      const position = right[j]?.start ?? right.at(-1)?.end ?? hypothesis.length;
      edits.push({ kind: "delete", expected: left[--i].original, actual: "", start: position, end: position });
    } else {
      const actual = right[--j];
      edits.push({ kind: "insert", expected: "", actual: actual.original, start: actual.start, end: actual.end });
    }
  }
  return { edits: edits.reverse(), errors: distance[left.length][right.length], length: left.length };
}

export function groupScores(segments, predictions) {
  const groups = [false, true].map(laughter => ({
    laughter, total: 0, evaluated: 0, errors: 0, length: 0, substitutions: 0, insertions: 0, deletions: 0
  }));
  for (const segment of segments) {
    const group = groups[Number(segment.laughter)];
    group.total++;
    const prediction = predictions.get(segment.id);
    if (typeof prediction?.text !== "string") continue;
    const { edits, errors, length } = alignCharacters(segment.reference, prediction.text);
    group.evaluated++;
    group.errors += errors;
    group.length += length;
    for (const edit of edits) {
      if (edit.kind === "replace") group.substitutions++;
      if (edit.kind === "delete") group.deletions++;
      if (edit.kind === "insert") group.insertions++;
    }
  }
  return groups;
}

export function pairedScore(segments, controls) {
  const rows = new Map((Array.isArray(controls?.segments) ? controls.segments : []).map(row => [row.id, row]));
  const totals = {count: 0, length: 0, cleanErrors: 0, mixedErrors: 0};
  for (const segment of segments) {
    const pair = rows.get(segment.id);
    if (!segment.laughter || pair?.reference !== segment.reference ||
        typeof pair?.clean?.text !== "string" || typeof pair?.mixed?.text !== "string") continue;
    const clean = alignCharacters(segment.reference, pair.clean.text);
    const mixed = alignCharacters(segment.reference, pair.mixed.text);
    totals.count++;
    totals.length += clean.length;
    totals.cleanErrors += clean.errors;
    totals.mixedErrors += mixed.errors;
  }
  return totals;
}

export function laughterScore(segments, getAnswer) {
  const result = { hits: 0, misses: 0, falseAlarms: 0, correctNegatives: 0, evaluated: 0 };
  for (const segment of segments) {
    const answer = getAnswer(segment);
    if (typeof answer !== "boolean") continue;
    result.evaluated++;
    if (segment.laughter) result[answer ? "hits" : "misses"]++;
    else result[answer ? "falseAlarms" : "correctNegatives"]++;
  }
  return result;
}

export function readSegments(reference) {
  const segments = reference?.segments;
  if (!Array.isArray(segments) || !segments.length) throw new Error("片段清单为空");
  let end = 0;
  const ids = new Set();
  for (const segment of segments) {
    if (typeof segment.id !== "string" || !segment.id || ids.has(segment.id) ||
        !Number.isFinite(segment.start) || !Number.isFinite(segment.end) ||
        segment.start < end || segment.end <= segment.start ||
        typeof segment.reference !== "string" || typeof segment.laughter !== "boolean") {
      throw new Error("片段清单的时间或字段不正确");
    }
    end = segment.end;
    ids.add(segment.id);
  }
  return segments;
}

export function segmentAt(segments, time) {
  return segments.find(segment => time >= segment.start && time < segment.end);
}

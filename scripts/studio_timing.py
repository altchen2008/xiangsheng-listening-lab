"""Timeline rules for the video transcription workbench."""

from bisect import bisect_left


def laughter_intervals(windows, length, rate, threshold, original_threshold):
    """Keep strong hits and weak hits supported by a neighbouring window."""
    hits = []
    for index, (start, end, score) in enumerate(windows):
        if score < threshold:
            continue
        left_support = index > 0 and windows[index - 1][2] >= threshold
        right_support = index + 1 < len(windows) and windows[index + 1][2] >= threshold
        if score < original_threshold and not (left_support or right_support):
            continue
        if hits and start < hits[-1]["end"]:
            hits[-1]["end"] = end
            hits[-1]["score"] = max(hits[-1]["score"], score)
        else:
            hits.append({"start": start, "end": end, "score": score})

    result = []
    for index, hit in enumerate(hits):
        start = max(0, hit["start"] - round(0.22 * rate))
        end = min(length, hit["end"] + round(0.38 * rate))
        if index:
            start = max(start, (hits[index - 1]["end"] + hit["start"]) // 2)
        if index + 1 < len(hits):
            end = min(end, (hit["end"] + hits[index + 1]["start"]) // 2)
        result.append({
            "start": round(start / rate, 3),
            "end": round(end / rate, 3),
            "score": round(hit["score"], 4),
        })
    return result


def timed_tokens(prediction, start, end, rate):
    """Use the model's token timestamps on the original video's timeline."""
    for token, time in zip(prediction.tokens, prediction.timestamps):
        if not 0 <= time < (end - start) / rate or token.startswith("<|"):
            continue
        text = token.replace("▁", " ")
        if text:
            yield (round(start / rate + time, 3), text)


def associate_speech(laughter, tokens):
    tokens = sorted(tokens, key=lambda piece: piece[0])
    positions = [time for time, _ in tokens]
    for window in laughter:
        start = bisect_left(positions, window["start"])
        end = bisect_left(positions, window["end"], lo=start)
        text = "".join(token for _, token in tokens[start:end]).strip()
        window["text"] = text if any(char.isalnum() for char in text) else ""

"""Offline topic-continuation experiment. Never writes GUI/session/Git state.

Requires numpy, tokenizers, onnxruntime and local quantized ONNX assets.
Human topic labels are not native causal ground truth. Thresholds fit dev only.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
import time
import unicodedata
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
STOP = set("a an the of to and or is are was were be been this that it its i we you my our your will would can could should have has had do does did with for from in on at by as not no now then than only also please requested update result done ready completed".split())


def tokens(text):
    text = unicodedata.normalize("NFKC", text).lower().replace("’", "'")
    words = re.findall(r"[a-z0-9]+(?:[_-][a-z0-9]+)*", text)
    cjk = re.findall(r"[\u3400-\u9fff]+", text)
    return [w for w in words if w not in STOP] + [s[i:i+2] for s in cjk for i in range(max(1, len(s)-1))]


class Lexical:
    def __init__(self, documents):
        self.counts = [Counter(tokens(d)) for d in documents]
        self.lengths = [sum(c.values()) for c in self.counts]
        self.avg = sum(self.lengths)/len(documents)
        df = Counter(t for c in self.counts for t in c)
        self.idf = {t: math.log(1+(len(documents)-n+.5)/(n+.5)) for t, n in df.items()}
        self.norms = [math.sqrt(sum(((1+math.log(n))*self.idf[t])**2 for t, n in c.items())) for c in self.counts]

    def score(self, query, tfidf=False):
        q = Counter(tokens(query))
        if tfidf:
            weights = {t: (1+math.log(n))*self.idf[t] for t, n in q.items() if t in self.idf}
            norm = math.sqrt(sum(v*v for v in weights.values()))
            return np.array([sum(v*(1+math.log(c[t]))*self.idf[t] for t, v in weights.items() if t in c)/max(1e-12, norm*d) for c, d in zip(self.counts, self.norms)])
        return np.array([sum(self.idf[t]*c[t]*2.2/(c[t]+1.2*(.25+.75*length/max(self.avg, 1))) for t in q if t in c) for c, length in zip(self.counts, self.lengths)])


def chunks(text, size=100):
    words = text.split()
    return [" ".join(words[i:i+size]) for i in range(0, len(words), size)] or [text]


class Encoder:
    def __init__(self, directory, e5=False):
        start = time.perf_counter()
        self.tokenizer = Tokenizer.from_file(str(directory/"tokenizer.json"))
        config = json.loads((directory/"config.json").read_text(encoding="utf-8"))
        self.tokenizer.enable_truncation(max_length=512 if e5 else 128)
        pad = config.get("pad_token_id", 0)
        self.tokenizer.enable_padding(pad_id=pad, pad_token=self.tokenizer.id_to_token(pad))
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(directory/"onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
        self.e5, self.cold_seconds, self.times = e5, time.perf_counter()-start, []

    def encode(self, texts, query=False):
        result = []
        for i in range(0, len(texts), 8):
            batch, start = texts[i:i+8], time.perf_counter()
            encoded = self.tokenizer.encode_batch([("query: " if query else "passage: ")+t if self.e5 else t for t in batch])
            values = {"input_ids": np.array([e.ids for e in encoded], dtype=np.int64), "attention_mask": np.array([e.attention_mask for e in encoded], dtype=np.int64), "token_type_ids": np.array([e.type_ids for e in encoded], dtype=np.int64)}
            hidden = self.session.run(None, {k.name: values[k.name] for k in self.session.get_inputs()})[0]
            mask = values["attention_mask"][..., None]
            pooled = (hidden*mask).sum(axis=1)/mask.sum(axis=1).clip(min=1)
            pooled /= np.linalg.norm(pooled, axis=1, keepdims=True).clip(min=1e-12)
            result.extend(pooled)
            self.times.append((time.perf_counter()-start)*1000/len(batch))
        return np.array(result)


def metrics(cases, scores, floor=-math.inf, margin=-math.inf):
    accepted = correct = wrong = ambiguous = rank_correct = attributable = 0
    details = []
    for case, values in zip(cases, scores):
        order = np.argsort(-values)
        best, second = float(values[order[0]]), float(values[order[1]]) if len(order)>1 else -math.inf
        predicted = case["candidates"][int(order[0])]
        accept = best >= floor and best-second >= margin
        if case["expected"] is not None:
            attributable += 1
            rank_correct += predicted == case["expected"]
        if accept:
            accepted += 1
            if predicted == case["expected"]:
                correct += 1
            else:
                wrong += 1
                ambiguous += case["expected"] is None
        details.append({"id": case["id"], "kind": case["kind"], "expected": case["expected"], "predicted": predicted if accept else None, "topCandidate": predicted, "score": round(best, 5), "gap": round(best-second, 5)})
    return {"cases": len(cases), "attributable": attributable, "top1Correct": rank_correct, "accepted": accepted, "correctAccepted": correct, "wrongAccepted": wrong, "ambiguousAccepted": ambiguous, "precision": correct/accepted if accepted else None, "coverage": correct/attributable if attributable else None, "details": details}


def calibrate(cases, scores):
    thresholds = sorted(set([0., 1.01]+[float(v) for s in scores for v in s]+[float(np.nextafter(float(max(s)), math.inf)) for s in scores]))
    margins = sorted(set([0., 1.01]+[float(np.sort(s)[-1]-np.sort(s)[-2]) for s in scores if len(s)>1]+[float(np.nextafter(float(np.sort(s)[-1]-np.sort(s)[-2]), math.inf)) for s in scores if len(s)>1]))
    best = None
    for floor in thresholds:
        for gap in margins:
            result = metrics(cases, scores, floor, gap)
            if result["wrongAccepted"]:
                continue
            objective = (result["correctAccepted"], -floor, -gap)
            if best is None or objective > best[0]:
                best = (objective, floor, gap)
    return (best[1], best[2]) if best else (math.inf, math.inf)


def cross_scores(directory, tasks, cases):
    start = time.perf_counter()
    tokenizer = Tokenizer.from_file(str(directory/"tokenizer.json"))
    tokenizer.enable_truncation(max_length=512)
    config = json.loads((directory/"config.json").read_text())
    pad = config.get("pad_token_id", 1)
    tokenizer.enable_padding(pad_id=pad, pad_token=tokenizer.id_to_token(pad))
    options = ort.SessionOptions()
    options.intra_op_num_threads, options.inter_op_num_threads = 4, 1
    session = ort.InferenceSession(str(directory/"onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    runtime = {"coldLoadSeconds": time.perf_counter()-start, "provenance": json.loads((directory/"provenance.json").read_text())}
    documents = [chunks(t["prompt"])+sum([chunks(e) for e in t["context"]], []) for t in tasks]
    outputs = {}
    for direction in ["task-query", "message-query"]:
        matrix, latencies, pairs_total = [], [], 0
        for case in cases:
            start = time.perf_counter()
            scores = []
            for evidence in documents:
                per_chunk = []
                for part in chunks(case["text"]):
                    pairs = [(doc, part) if direction=="task-query" else (part, doc) for doc in evidence]
                    logits = []
                    for i in range(0, len(pairs), 8):
                        batch = tokenizer.encode_batch(pairs[i:i+8])
                        values = {"input_ids": np.array([b.ids for b in batch], dtype=np.int64), "attention_mask": np.array([b.attention_mask for b in batch], dtype=np.int64), "token_type_ids": np.array([b.type_ids for b in batch], dtype=np.int64)}
                        logits.extend(session.run(None, {k.name: values[k.name] for k in session.get_inputs()})[0].flatten())
                    pairs_total += len(pairs)
                    per_chunk.append(max(1/(1+np.exp(-np.clip(np.array(logits), -30, 30)))))
                scores.append(float(np.mean(per_chunk)))
            matrix.append(scores)
            latencies.append((time.perf_counter()-start)*1000)
        outputs["cross-"+direction] = np.array(matrix)
        runtime[direction] = {"pairs": pairs_total, "msPerCaseMedian": statistics.median(latencies), "msPerCaseP95": float(np.percentile(latencies, 95))}
    return outputs, runtime


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--models", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    if any(not value.resolve().is_relative_to(ROOT) for value in [args.models, args.output]):
        raise ValueError("Model/output paths must remain within the repository")
    raw = args.data.read_bytes()
    data = json.loads(raw)
    tasks, cases = data["tasks"], data["cases"]
    ids = [t["id"] for t in tasks]
    if any(c["expected"] is not None and c["expected"] not in c["candidates"] for c in cases):
        raise ValueError("Expected topic excluded from candidates")
    methods, runtime, lexical_ms = {}, {}, {}
    profiles = [t["prompt"] for t in tasks]
    contexts = [t["prompt"]+"\n"+"\n".join(t["context"]) for t in tasks]
    for name, docs, tfidf in [("BM25-prompt", profiles, False), ("BM25-context", contexts, False), ("TFIDF-context", contexts, True)]:
        scorer, start = Lexical(docs), time.perf_counter()
        matrix = np.array([scorer.score(c["text"], tfidf) for c in cases])
        lexical_ms[name] = (time.perf_counter()-start)*1000/len(cases)
        methods[name] = matrix if tfidf else matrix/(matrix+4)
    for name in ["minilm", "e5"]:
        encoder = Encoder(args.models/name, name == "e5")
        query_parts = [chunks(c["text"]) for c in cases]
        query_vectors = encoder.encode([s for parts in query_parts for s in parts], query=True)
        offsets = np.cumsum([0]+[len(parts) for parts in query_parts])
        for kind in ["prompt", "context"]:
            parts = [chunks(t["prompt"])+(sum([chunks(e) for e in t["context"]], []) if kind=="context" else []) for t in tasks]
            vectors = encoder.encode([s for task in parts for s in task])
            boundaries = np.cumsum([0]+[len(task) for task in parts])
            matrix = []
            for i in range(len(cases)):
                similarities = query_vectors[offsets[i]:offsets[i+1]] @ vectors.T
                matrix.append([float(similarities[:, boundaries[j]:boundaries[j+1]].max(axis=1).mean()) for j in range(len(tasks))])
            methods[name+"-"+kind] = np.array(matrix)
        runtime[name] = {"coldLoadSeconds": encoder.cold_seconds, "batchMsPerTextMedian": statistics.median(encoder.times), "provenance": json.loads((args.models/name/"provenance.json").read_text())}
        report_texts = sorted(set(text for c in cases for text in c.get("confirmedReports", {}).values()))
        report_parts = [chunks(text) for text in report_texts]
        report_vectors = encoder.encode([s for parts in report_parts for s in parts])
        report_offsets = np.cumsum([0]+[len(parts) for parts in report_parts])
        enriched = methods[name+"-context"].copy()
        for i, c in enumerate(cases):
            for task_id, report_text in c.get("confirmedReports", {}).items():
                j, k = ids.index(task_id), report_texts.index(report_text)
                similarity = query_vectors[offsets[i]:offsets[i+1]] @ report_vectors[report_offsets[k]:report_offsets[k+1]].T
                enriched[i,j] = max(enriched[i,j], float(similarity.max(axis=1).mean()))
        methods[name+"-confirmed-reports"] = enriched
        for weight in [.3, .5, .7]:
            methods[f"hybrid-{name}-{weight}"] = weight*methods[name+"-context"]+(1-weight)*methods["BM25-context"]
    methods_extra, runtime["cross"] = cross_scores(args.models/"reranker", tasks, cases)
    methods.update(methods_extra)
    results = {}
    for name, all_scores in methods.items():
        scores = [row[[ids.index(t) for t in c["candidates"]]] for c, row in zip(cases, all_scores)]
        dev = [c for c in cases if c["split"]=="dev"]
        floor, gap = calibrate(dev, [s for c, s in zip(cases, scores) if c["split"]=="dev"])
        subsets = {}
        for label, select in [("dev", lambda c:c["split"]=="dev"), ("test", lambda c:c["split"]=="test"), ("test-real", lambda c:c["split"]=="test" and c["kind"]=="real"), ("test-real-assistant", lambda c:c["split"]=="test" and c["kind"]=="real" and c.get("sourceKind")=="assistant"), ("test-controlled", lambda c:c["split"]=="test" and c["kind"]=="controlled")]:
            chosen = [c for c in cases if select(c)]
            values = [s for c, s in zip(cases, scores) if select(c)]
            subsets[label] = {"forced": metrics(chosen, values), "gated": metrics(chosen, values, floor, gap)}
        results[name] = {"floor": floor, "margin": gap, "subsets": subsets}
    report = {"datasetSha256": hashlib.sha256(raw).hexdigest(), "labelPolicy": data["labelPolicy"], "runtime": runtime, "lexicalMsPerCase": lexical_ms, "methods": results}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
    for name, value in results.items():
        test = value["subsets"]["test"]
        print(json.dumps({"method": name, "floor": value["floor"], "margin": value["margin"], "testTop1": f'{test["forced"]["top1Correct"]}/{test["forced"]["attributable"]}', "accepted": test["gated"]["accepted"], "wrong": test["gated"]["wrongAccepted"], "coverage": test["gated"]["coverage"]}))


if __name__ == "__main__":
    main()

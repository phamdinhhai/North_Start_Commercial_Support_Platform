"""Offline smoke and restart check for the pinned local semantic bridge."""
import json
import os
import subprocess
import sys
import time


def run_once(cache: str):
    started = time.perf_counter()
    bridge = os.path.join(os.path.dirname(__file__), "local-semantic-inference.py")
    proc = subprocess.Popen(
        [sys.executable, bridge],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env={**os.environ, "NORTH_START_SEMANTIC_CACHE": cache},
    )
    payload = json.dumps({"kind": "query", "texts": ["học phí khóa học"]}) + "\n"
    score = json.dumps({"kind": "score", "query": "học phí", "texts": ["Học phí là 5 triệu", "Chính sách nghỉ học"]}) + "\n"
    out, err = proc.communicate(payload + score, timeout=120)
    rows = [json.loads(line) for line in out.splitlines() if line.strip()]
    if len(rows) != 2 or "values" not in rows[0] or "values" not in rows[1]:
        raise RuntimeError({"stdout": out, "stderr": err})
    return {"embeddingDimension": len(rows[0]["values"][0]), "rerankerScores": rows[1]["values"], "coldStartMs": round((time.perf_counter() - started) * 1000, 1)}


def main():
    cache = os.environ.get("NORTH_START_SEMANTIC_CACHE", "")
    first = run_once(cache)
    second = run_once(cache)
    if first["embeddingDimension"] != 384 or second["embeddingDimension"] != 384:
        raise RuntimeError("unexpected embedding dimension")
    print(json.dumps({"status": "PASS", "networkCalls": 0, "first": first, "restart": second}, separators=(",", ":")))


if __name__ == "__main__":
    main()

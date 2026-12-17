"""Verify pinned semantic model artifacts without network access.

The command intentionally does not download or modify a cache. It is used by
the AI Lab acceptance procedure before enabling application-connected dense
retrieval.
"""
import hashlib
import json
import os
from pathlib import Path

MODELS = (
    {
        "id": "intfloat/multilingual-e5-small",
        "revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
        "required": ("config.json", "modules.json", "sentence_bert_config.json"),
    },
    {
        "id": "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1",
        "revision": "1427fd652930e4ba29e8149678df786c240d8825",
        "required": ("config.json",),
    },
)


def main() -> None:
    cache = Path(os.environ.get("NORTH_START_SEMANTIC_CACHE", "").strip())
    result = {"cache": str(cache), "networkCalls": 0, "models": []}
    if not cache.is_dir():
        result["status"] = "UNAVAILABLE_CACHE_ROOT"
        print(json.dumps(result, separators=(",", ":")))
        return

    all_ready = True
    for model in MODELS:
        owner, name = model["id"].split("/", 1)
        snapshot = cache / f"models--{owner}--{name}" / "snapshots" / model["revision"]
        files = {path.name: path.stat().st_size for path in snapshot.rglob("*") if path.is_file()} if snapshot.is_dir() else {}
        missing = [name for name in model["required"] if name not in files or files[name] <= 0]
        ready = not missing
        all_ready = all_ready and ready
        result["models"].append({"id": model["id"], "revision": model["revision"], "snapshot": str(snapshot), "ready": ready, "missing": missing, "fileCount": len(files)})

    result["status"] = "READY" if all_ready else "INCOMPLETE_ARTIFACTS"
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()

"""Run North Start's pinned multilingual retrieval models from the local cache."""

import json
import os
import sys

# The process is offline by construction. A caller may point HF_HOME at a
# pre-approved, locally mounted artifact cache without changing the model
# identities or allowing network fallback.
approved_cache = os.environ.get("NORTH_START_SEMANTIC_CACHE", "").strip()
if approved_cache:
    os.environ["HF_HOME"] = approved_cache

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

from huggingface_hub import snapshot_download
from sentence_transformers import CrossEncoder, SentenceTransformer

EMBEDDING = ("intfloat/multilingual-e5-small", "614241f622f53c4eeff9890bdc4f31cfecc418b3")
RERANKER = ("cross-encoder/mmarco-mMiniLMv2-L12-H384-v1", "1427fd652930e4ba29e8149678df786c240d8825")


def local_model(identity):
    return snapshot_download(identity[0], revision=identity[1], local_files_only=True)


def main():
    try:
        embedder = SentenceTransformer(local_model(EMBEDDING), device="cpu", local_files_only=True, trust_remote_code=False)
        reranker = CrossEncoder(local_model(RERANKER), device="cpu", local_files_only=True, trust_remote_code=False)
    except Exception:
        print('{"error":"LOCAL_SEMANTIC_MODEL_UNAVAILABLE","networkCalls":0}', flush=True)
        return
    for line in sys.stdin:
        try:
            request = json.loads(line)
            texts = request["texts"]
            if not 1 <= len(texts) <= 50 or any(not isinstance(t, str) or len(t) > 1024 for t in texts):
                raise ValueError()
            if request["kind"] == "score":
                scores = reranker.predict([(request["query"], text) for text in texts], batch_size=16)
                result = {"identity": RERANKER, "values": scores.tolist()}
            else:
                role = request["kind"]
                if role not in ("query", "passage"):
                    raise ValueError()
                vectors = embedder.encode([f"{role}: {text}" for text in texts], batch_size=16, normalize_embeddings=True)
                result = {"identity": EMBEDDING, "values": vectors.tolist()}
            print(json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)
        except Exception:
            print('{"error":"LOCAL_SEMANTIC_INFERENCE_FAILED"}', flush=True)


if __name__ == "__main__":
    main()

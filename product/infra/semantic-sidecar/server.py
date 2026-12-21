"""North Start Offline Semantic Retrieval Sidecar (Wave I / Section 8).

Serves pinned multilingual retrieval models over internal HTTP so the minimal
Node Alpine API container stays lean (zero PyTorch in API image) while providing:
- `GET /health` -> model provenance, readiness, dimension, offline enforcement
- `POST /embed` -> `intfloat/multilingual-e5-small` (384-dim, normalized)
- `POST /rerank` -> `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` (sigmoid scores in (0, 1))

Strictly offline by construction: `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`,
`local_files_only=True`, zero external network egress.
"""

import math
import os
import time
from typing import Any, Literal

approved_cache = os.environ.get("NORTH_START_SEMANTIC_CACHE", "").strip()
if approved_cache:
    os.environ["HF_HOME"] = approved_cache

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

EMBEDDING_MODEL = ("intfloat/multilingual-e5-small", "614241f622f53c4eeff9890bdc4f31cfecc418b3")
RERANKER_MODEL = ("cross-encoder/mmarco-mMiniLMv2-L12-H384-v1", "1427fd652930e4ba29e8149678df786c240d8825")
EMBEDDING_DIM = 384

app = FastAPI(title="North Start Semantic Retrieval Sidecar", version="1.0.0")

_state: dict[str, Any] = {
    "ready": False,
    "embedder": None,
    "reranker": None,
    "error": None,
    "loadedAt": None,
}


def _load_models() -> None:
    try:
        from huggingface_hub import snapshot_download
        from sentence_transformers import CrossEncoder, SentenceTransformer

        emb_path = snapshot_download(EMBEDDING_MODEL[0], revision=EMBEDDING_MODEL[1], local_files_only=True)
        rer_path = snapshot_download(RERANKER_MODEL[0], revision=RERANKER_MODEL[1], local_files_only=True)
        _state["embedder"] = SentenceTransformer(emb_path, device="cpu", local_files_only=True, trust_remote_code=False)
        _state["reranker"] = CrossEncoder(rer_path, device="cpu", local_files_only=True, trust_remote_code=False)
        _state["ready"] = True
        _state["error"] = None
        _state["loadedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    except Exception as exc:  # pragma: no cover - fail closed when offline cache not mounted
        _state["ready"] = False
        _state["error"] = f"LOCAL_SEMANTIC_MODEL_UNAVAILABLE:{type(exc).__name__}"


@app.on_event("startup")
def _on_startup() -> None:
    _load_models()


class EmbedRequest(BaseModel):
    kind: Literal["query", "passage"] = "query"
    texts: list[str] = Field(..., min_length=1, max_length=64)


class RerankRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=1024)
    documents: list[str] = Field(..., min_length=1, max_length=64)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ready" if _state["ready"] else "unavailable",
        "offlineEnforced": True,
        "networkCalls": 0,
        "embeddingModel": {"id": EMBEDDING_MODEL[0], "revision": EMBEDDING_MODEL[1], "dimension": EMBEDDING_DIM},
        "rerankerModel": {"id": RERANKER_MODEL[0], "revision": RERANKER_MODEL[1]},
        "loadedAt": _state["loadedAt"],
        "error": _state["error"],
    }


@app.post("/embed")
def embed(req: EmbedRequest) -> dict[str, Any]:
    if not _state["ready"] or _state["embedder"] is None:
        raise HTTPException(status_code=503, detail=_state["error"] or "MODEL_UNAVAILABLE")
    t0 = time.perf_counter()
    clean = [f"{req.kind}: {t[:1024]}" for t in req.texts]
    vectors = _state["embedder"].encode(clean, batch_size=16, normalize_embeddings=True)
    latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "modelId": EMBEDDING_MODEL[0],
        "revision": EMBEDDING_MODEL[1],
        "dimension": EMBEDDING_DIM,
        "latencyMs": latency_ms,
        "values": vectors.tolist(),
    }


@app.post("/rerank")
def rerank(req: RerankRequest) -> dict[str, Any]:
    if not _state["ready"] or _state["reranker"] is None:
        raise HTTPException(status_code=503, detail=_state["error"] or "MODEL_UNAVAILABLE")
    t0 = time.perf_counter()
    pairs = [(req.query[:1024], doc[:1024]) for doc in req.documents]
    logits = _state["reranker"].predict(pairs, batch_size=16)
    scores = [1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, float(v))))) for v in logits]
    latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "modelId": RERANKER_MODEL[0],
        "revision": RERANKER_MODEL[1],
        "latencyMs": latency_ms,
        "scores": scores,
    }


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("SEMANTIC_HOST", "127.0.0.1")
    port = int(os.environ.get("SEMANTIC_PORT", "8091"))
    uvicorn.run(app, host=host, port=port, log_level="info")

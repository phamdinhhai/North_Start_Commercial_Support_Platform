# North Start Offline Semantic Retrieval Sidecar Image (Wave I / Section 8)
# Keeps PyTorch & SentenceTransformers completely isolated from the lean Alpine API image.
# Mount pre-approved local HF model cache read-only at /models/hf-cache (`NORTH_START_SEMANTIC_CACHE`).

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    HF_HUB_DISABLE_TELEMETRY=1 \
    NORTH_START_SEMANTIC_CACHE=/models/hf-cache \
    SEMANTIC_HOST=0.0.0.0 \
    SEMANTIC_PORT=8091

WORKDIR /app

RUN pip install --no-cache-dir \
    fastapi==0.115.6 \
    uvicorn==0.32.1 \
    pydantic==2.10.3 \
    huggingface-hub==0.26.5 \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    torch==2.5.1+cpu \
    sentence-transformers==3.3.1

COPY server.py /app/server.py
RUN useradd --uid 1000 --create-home sidecar && chown -R 1000:1000 /app
USER 1000:1000

EXPOSE 8091
CMD ["python", "/app/server.py"]

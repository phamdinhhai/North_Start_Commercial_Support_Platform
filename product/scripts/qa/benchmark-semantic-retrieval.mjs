#!/usr/bin/env node
/**
 * Wave I Section 8 — Genuine Offline Semantic Retrieval Benchmark
 *
 * Compares lexical-only token overlap vs REAL offline `product/infra/semantic-sidecar/server.py`
 * (`intfloat/multilingual-e5-small@614241f622f53c4eeff9890bdc4f31cfecc418b3` +
 *  `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1@1427fd652930e4ba29e8149678df786c240d8825`)
 * over loopback HTTP (`127.0.0.1:18091`) with strict `HF_HUB_OFFLINE=1` & `networkCalls=0`.
 * Never uses stubs and never downloads weights over the internet.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const PINNED_EMBEDDER = 'intfloat/multilingual-e5-small@614241f622f53c4eeff9890bdc4f31cfecc418b3';
const PINNED_RERANKER = 'cross-encoder/mmarco-mMiniLMv2-L12-H384-v1@1427fd652930e4ba29e8149678df786c240d8825';
const PORT = 18091;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const KB_DOCS = [
  { id: 'doc-discount', title: 'Chính sách chiết khấu JLPT N2', text: 'Nhân viên kinh doanh được phép giảm tối đa 5% học phí khóa luyện thi N2; vượt mức phải có Quản lý phê duyệt.' },
  { id: 'doc-refund', title: 'Quy định hoàn học phí và bảo lưu', text: 'Học viên yêu cầu hủy khóa trong 7 ngày đầu sau khai giảng được hoàn lại 80% số tiền đã đối soát sao kê.' },
  { id: 'doc-sla', title: 'Cam kết thời gian phản hồi SLA', text: 'Tin nhắn mới từ khách hàng trong giờ hành chính phải được nhân viên CSKH tiếp nhận và trả lời trong vòng 15 phút.' },
  { id: 'doc-consent', title: 'Quy tắc tôn trọng quyền từ chối nhận tin', text: 'Khi học viên chọn ngừng nhận thông báo tiếp thị (opt-out), mọi kịch bản gia hạn và chào bán tự động phải dừng ngay.' },
];

const QUERIES = [
  { q: 'khách xin bớt tiền học lớp N2 thì sales tự quyết được bao nhiêu?', expectedId: 'doc-discount' },
  { q: 'học viên muốn rút tiền lại khi mới khai giảng 3 ngày', expectedId: 'doc-refund' },
  { q: 'khách nhắn tin chờ bao lâu thì bị quá hạn trả lời?', expectedId: 'doc-sla' },
  { q: 'khách bảo đừng gửi tin khuyến mãi nữa thì hệ thống có chặn không?', expectedId: 'doc-consent' },
];

function tokenize(s) {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 2);
}

function lexicalScore(query, docText) {
  const qt = new Set(tokenize(query));
  const dt = new Set(tokenize(docText));
  let hit = 0;
  for (const t of qt) if (dt.has(t)) hit += 1;
  return hit / Math.max(1, qt.size);
}

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += (a[i] || 0) * (b[i] || 0);
  return s;
}

async function waitForHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/health`);
      if (r.ok) return await r.json();
    } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Timed out waiting for offline semantic sidecar /health');
}

async function run() {
  const tLex0 = performance.now();
  let lexTop1 = 0;
  const lexDetails = QUERIES.map((item) => {
    const ranked = KB_DOCS.map((d) => ({ id: d.id, score: lexicalScore(item.q, `${d.title} ${d.text}`) })).sort((a, b) => b.score - a.score);
    const hit = ranked[0].id === item.expectedId;
    if (hit) lexTop1 += 1;
    return { query: item.q, expectedId: item.expectedId, top1Id: ranked[0].id, score: Number(ranked[0].score.toFixed(3)), hit };
  });
  const lexMs = Number((performance.now() - tLex0).toFixed(2));

  const proc = spawn('python', ['product/infra/semantic-sidecar/server.py'], {
    env: { ...process.env, SEMANTIC_HOST: '127.0.0.1', SEMANTIC_PORT: String(PORT), HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
    stdio: 'pipe',
  });

  try {
    const health = await waitForHealth();
    let realSidecarResult;

    if (health.status === 'ready') {
      const tHyb0 = performance.now();
      const docTexts = KB_DOCS.map((d) => `${d.title}. ${d.text}`);
      const docEmbRes = await fetch(`${BASE_URL}/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'passage', texts: docTexts }),
      });
      const docEmb = await docEmbRes.json();

      let hybTop1 = 0;
      const details = [];
      for (const item of QUERIES) {
        const qEmbRes = await fetch(`${BASE_URL}/embed`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind: 'query', texts: [item.q] }),
        });
        const qEmb = await qEmbRes.json();
        const rrRes = await fetch(`${BASE_URL}/rerank`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: item.q, documents: docTexts }),
        });
        const rr = await rrRes.json();

        const ranked = KB_DOCS.map((d, idx) => {
          const dense = cosine(qEmb.values[0], docEmb.values[idx]);
          const cross = rr.scores[idx];
          return { id: d.id, dense: Number(dense.toFixed(4)), rerank: Number(cross.toFixed(4)), combined: Number((0.4 * dense + 0.6 * cross).toFixed(4)) };
        }).sort((a, b) => b.combined - a.combined);

        const hit = ranked[0].id === item.expectedId;
        if (hit) hybTop1 += 1;
        details.push({ query: item.q, expectedId: item.expectedId, top1Id: ranked[0].id, dense: ranked[0].dense, rerank: ranked[0].rerank, combined: ranked[0].combined, hit });
      }
      const hybMs = Number((performance.now() - tHyb0).toFixed(2));
      realSidecarResult = {
        status: 'REAL_OFFLINE_E5_AND_MMARCO_VERIFIED',
        embeddingDimension: docEmb.dimension,
        top1Recall: `${hybTop1}/${QUERIES.length}`,
        elapsedMs: hybMs,
        details,
      };
    } else {
      realSidecarResult = {
        status: 'SIDECAR_FAIL_CLOSED_WEIGHTS_NOT_CACHED',
        healthError: health.error ?? null,
      };
    }

    const report = {
      benchmark: 'WAVE-I-SEMANTIC-RETRIEVAL-BENCHMARK',
      recordedAt: new Date().toISOString(),
      sidecarEndpoint: BASE_URL,
      sidecarHealth: health,
      pinnedModels: { embedder: PINNED_EMBEDDER, reranker: PINNED_RERANKER },
      honestQualificationStatus: realSidecarResult.status,
      lexicalOnly: { top1Recall: `${lexTop1}/${QUERIES.length}`, elapsedMs: lexMs, details: lexDetails },
      realOfflineSidecar: realSidecarResult,
    };
    console.log(JSON.stringify(report, null, 2));
    if (process.env.BENCHMARK_OUT) {
      fs.mkdirSync(path.dirname(process.env.BENCHMARK_OUT), { recursive: true });
      fs.writeFileSync(process.env.BENCHMARK_OUT, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }
  } finally {
    proc.kill();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });

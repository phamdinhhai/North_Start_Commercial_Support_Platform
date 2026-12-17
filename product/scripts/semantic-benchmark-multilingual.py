#!/usr/bin/env python3
"""
North Start §7 Semantic Intelligence — Realistic 48-Doc / 40-Query Comparative Benchmark.
Compares 5 genuine retrieval architectures locally on CPU (USD 0.00, zero external API calls):
  Arm 1: Lexical BM25 baseline
  Arm 2: Prior Sparse Hybrid PoC (BM25 + char trigrams + 10 bilingual concept axes)
  Arm 3: Pretrained Dense Multilingual Embedding (intfloat/multilingual-e5-small, 384-d)
  Arm 4: Hybrid Sparse BM25 + Dense Multilingual Embedding (RRF fusion)
  Arm 5: Hybrid Sparse+Dense + Pretrained Multilingual Cross-Encoder Reranker (mmarco-mMiniLMv2-L12-H384-v1)

Enforces strict governance pre-filtering (workspaceId, approvalStatus='approved', status='active',
effective window) BEFORE any similarity scoring, and measures Recall@1, Recall@3, Recall@5, MRR@5,
NDCG@5, no-answer score separation, governance leak count, p50/p95 latency, and RSS memory.
"""
import json
import math
import os
import re
import statistics
import time
import unicodedata
from pathlib import Path

import numpy as np
from sentence_transformers import CrossEncoder, SentenceTransformer

NOW_ISO = "2026-12-17T00:00:00Z"
TARGET_WS = "ws-bench-commercial"

def fold_vi(text: str) -> str:
    nfd = unicodedata.normalize("NFD", text)
    stripped = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return stripped.replace("đ", "d").replace("Đ", "d").lower()

def tokenize(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]{2,32}|[0-9]", fold_vi(text))

CONCEPT_AXES = [
    ("pricing", re.compile(r"\b(hoc phi|gia|bang gia|phi|cuoc|tuition|price|pricing|fee|cost|vnd|usd)\b")),
    ("duration", re.compile(r"\b(thoi luong|keo dai|bao lau|tuan|thang|buoi|duration|weeks?|months?|sessions?)\b")),
    ("delivery", re.compile(r"\b(giao hang|trien khai|ban giao|onboarding|delivery|deployment|lead time|business days?)\b")),
    ("trial", re.compile(r"\b(dung thu|hoc thu|trial|demo|sandbox)\b")),
    ("schedule", re.compile(r"\b(lich hoc|lich|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|schedule|tuesday|friday)\b")),
    ("payment", re.compile(r"\b(thanh toan|chuyen khoan|tien mat|tra gop|the tin dung|payment|transfer|invoice|vat)\b")),
    ("refund", re.compile(r"\b(hoan tien|hoan hoc phi|hoan phi|refund|return|doi tra)\b")),
    ("warranty", re.compile(r"\b(bao hanh|sla|ho tro ky thuat|warranty|technical support)\b")),
    ("deferral", re.compile(r"\b(bao luu|doi lich|chuyen lop|hoc bu|deferral|reschedule|makeup)\b")),
    ("enrollment", re.compile(r"\b(khai giang|han dang ky|dang ky|enrollment|deadline|registration)\b")),
]

# 48 realistic commercial documents: approved active (38) + governance-blocked traps (10: draft, expired, foreign workspace)
DOCS = [
    # --- Education: IELTS sibling tiers (8 docs) ---
    {"id": "edu-ielts-55-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Foundation 5.5 — Học phí chính thức", "content": "Học phí khóa IELTS Foundation 5.5 là 9,800,000 VND cho toàn khóa 10 tuần (30 buổi)."},
    {"id": "edu-ielts-65-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Học phí chính thức", "content": "Học phí khóa IELTS Academic 6.5 là 14,500,000 VND trọn khóa 12 tuần, bao gồm 4 bài thi thử chấm chữa 1-1."},
    {"id": "edu-ielts-75-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Intensive 7.5 — Học phí chính thức", "content": "Học phí khóa IELTS Intensive 7.5 là 19,200,000 VND, học 14 tuần chuyên sâu Writing và Speaking."},
    {"id": "edu-ielts-65-schedule", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Lịch học tối", "content": "Lớp tối IELTS Academic 6.5 học thứ Ba, thứ Năm và thứ Bảy từ 19:00 đến 21:00 tại cơ sở Quận 3."},
    {"id": "edu-ielts-65-entry", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Yêu cầu đầu vào", "content": "Học viên cần đạt tối thiểu band 5.5 trong bài kiểm tra xếp lớp đầu vào hoặc có chứng chỉ IELTS 5.5 còn hạn."},
    {"id": "edu-ielts-65-deferral", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Chính sách bảo lưu và học bù", "content": "Học viên được bảo lưu tối đa 60 ngày một lần duy nhất và đăng ký học bù tối đa 3 buổi mỗi khóa."},
    {"id": "edu-ielts-65-refund", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Hoàn học phí", "content": "Hoàn 80% học phí nếu học viên yêu cầu rút hồ sơ trước ngày khai giảng ít nhất 7 ngày làm việc."},
    {"id": "edu-ielts-65-cert", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Chứng nhận hoàn thành", "content": "Trung tâm cấp giấy chứng nhận hoàn thành khóa học khi học viên tham dự tối thiểu 85% số buổi."},
    # --- Education: JLPT & Kaiwa sibling tiers (8 docs) ---
    {"id": "edu-jlpt-n4-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "JLPT N4 — Bảng giá khóa học", "content": "Khóa luyện thi JLPT N4 có mức phí 7,200,000 VND kéo dài 16 tuần, 3 buổi mỗi tuần."},
    {"id": "edu-jlpt-n3-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "JLPT N3 — Bảng giá khóa học", "content": "Khóa luyện thi JLPT N3 có mức phí 11,400,000 VND kéo dài 20 tuần, kèm bộ đề đọc hiểu độc quyền."},
    {"id": "edu-jlpt-n2-tuition", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "JLPT N2 — Bảng giá khóa học", "content": "Khóa luyện thi JLPT N2 có mức phí 15,800,000 VND kéo dài 24 tuần với giảng viên bản xứ."},
    {"id": "edu-jlpt-n3-schedule", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "JLPT N3 — Lịch khai giảng và khung giờ", "content": "Khai giảng ngày 12/01/2027, học sáng thứ Bảy và Chủ Nhật từ 08:30 đến 11:30."},
    {"id": "edu-kaiwa-biz", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Kaiwa Business — Lộ trình giao tiếp công sở", "content": "Khóa Kaiwa Business tập trung phỏng vấn, báo cáo họp và email thương mại bằng tiếng Nhật trong 8 tuần, học phí 8,900,000 VND."},
    {"id": "edu-trial-policy", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Chính sách học thử toàn hệ thống", "content": "Mỗi học viên mới được tham gia miễn phí 1 buổi học thử trực tiếp hoặc trực tuyến trước khi đóng tiền."},
    {"id": "edu-payment-installment", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Thanh toán trả góp 0% học phí", "content": "Hỗ trợ chia 2 đợt thanh toán hoặc trả góp 0% lãi suất qua thẻ tín dụng kỳ hạn 6 tháng cho khóa từ 10 triệu VND."},
    {"id": "edu-campus-hcm", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Địa điểm cơ sở đào tạo TP.HCM", "content": "Các lớp trực tiếp tại TP.HCM tổ chức ở tầng 5, tòa nhà Minh Khai, Quận 3; có bãi giữ xe miễn phí."},
    # --- General Sales: SaaS & B2B Hardware sibling tiers (14 docs) ---
    {"id": "sales-crm-starter-price", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Starter — Monthly Pricing", "content": "NorthCRM Starter costs 1,800,000 VND per month for up to 10 seats, with zero mandatory setup fee."},
    {"id": "sales-crm-growth-price", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Growth — Monthly Pricing", "content": "NorthCRM Growth costs 4,500,000 VND per month for up to 35 seats; one-time onboarding fee is 3,000,000 VND."},
    {"id": "sales-crm-enterprise-price", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Enterprise — Annual Contract", "content": "NorthCRM Enterprise is billed annually at 98,000,000 VND/year including dedicated SSO, custom audit export, and 24/7 SLA."},
    {"id": "sales-crm-trial", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM — Free Sandbox Trial", "content": "Every new business workspace receives a 14-day full-feature sandbox trial without requiring a credit card."},
    {"id": "sales-crm-sla", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Growth — Support Hours & SLA", "content": "Technical support for Growth operates Monday to Saturday, 08:00 to 20:00 ICT, with 2-hour response SLA for P1 incidents."},
    {"id": "sales-crm-cancel", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM — Subscription Cancellation Notice", "content": "Monthly subscribers must submit written cancellation notice at least 15 days before the next billing cycle."},
    {"id": "sales-crm-migration", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM — Chuyển đổi dữ liệu từ Excel và HubSpot", "content": "Đội triển khai hỗ trợ nhập danh sách khách hàng từ CSV, Excel hoặc HubSpot trong vòng 5 ngày làm việc."},
    {"id": "sales-pos-kiosk-price", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Hardware Pricing", "content": "POS Kiosk Pro X2 retail terminal costs 16,500,000 VND per unit including built-in 80mm thermal receipt printer."},
    {"id": "sales-pos-kiosk-warranty", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Warranty & Replacement", "content": "POS Kiosk Pro X2 includes a 24-month hardware warranty and 1-for-1 swap within 30 days for manufacturing defects."},
    {"id": "sales-pos-kiosk-delivery", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Delivery Lead Time", "content": "Standard delivery takes 3 business days in Hanoi and Ho Chi Minh City, and 5 business days for other provinces."},
    {"id": "sales-pos-service-area", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Phạm vi lắp đặt tận nơi", "content": "Kỹ thuật viên hỗ trợ lắp đặt trực tiếp tại Hà Nội, TP.HCM, Đà Nẵng và Cần Thơ; các tỉnh khác hướng dẫn từ xa qua video."},
    {"id": "sales-vat-invoice", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Xuất hóa đơn điện tử VAT", "content": "Hóa đơn điện tử VAT 8% hoặc 10% theo nhóm hàng hóa được phát hành trong vòng 24 giờ sau khi kế toán xác nhận thanh toán."},
    {"id": "sales-security-rbac", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM — Bảo mật dữ liệu và phân quyền RBAC", "content": "Hệ thống mã hóa mật khẩu và token bằng AES-256-GCM, hỗ trợ phân quyền chi tiết theo vai trò Admin, Manager, Sales và Viewer."},
    {"id": "sales-return-window", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Chính sách đổi trả phụ kiện bán lẻ", "content": "Phụ kiện bán lẻ chưa bóc tem được đổi trả nguyên giá trong vòng 14 ngày kể từ ngày nhận hàng."},
    # --- Contradictory equal-authority pair (2 docs) + Irrelevant operational distractors (6 docs) ---
    {"id": "conflict-shipping-a", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Barcode Scanner S9 — Thời gian giao hàng (Bản A)", "content": "Máy quét mã vạch Barcode Scanner S9 được giao trong vòng 2 ngày làm việc trên toàn quốc."},
    {"id": "conflict-shipping-b", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Barcode Scanner S9 — Thời gian giao hàng (Bản B)", "content": "Máy quét mã vạch Barcode Scanner S9 cần 7 ngày làm việc để vận chuyển và bàn giao."},
    {"id": "distractor-office-wifi", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Hướng dẫn đặt phòng họp nội bộ", "content": "Nhân viên đặt phòng họp tầng 4 qua lịch nội bộ tối thiểu 30 phút trước giờ họp."},
    {"id": "distractor-brand-colors", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Quy chuẩn màu sắc thương hiệu 2026", "content": "Màu nhận diện chính là xanh cobalt #1D4ED8 kết hợp nền xám nhạt #F8FAFC cho tài liệu trình chiếu."},
    {"id": "distractor-holiday", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Lịch nghỉ lễ quốc gia 2027", "content": "Văn phòng nghỉ Tết Dương lịch ngày 01/01/2027 và hoạt động trở lại bình thường vào thứ Hai kế tiếp."},
    {"id": "distractor-parking", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Quy định thẻ gửi xe nhân viên", "content": "Nhân viên chính thức đăng ký thẻ gửi xe hầm B2 tại quầy lễ tân trước ngày 25 hàng tháng."},
    {"id": "distractor-catering", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Danh mục nhà cung cấp tea-break hội thảo", "content": "Đơn đặt bánh ngọt và cà phê cho hội thảo trên 30 khách cần gửi trước 48 giờ."},
    {"id": "distractor-printer", "ws": TARGET_WS, "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Khắc phục kẹt giấy máy in văn phòng", "content": "Mở khay giấy số 2, kéo nhẹ tờ giấy bị kẹt theo chiều thẳng đứng rồi bấm nút Resume."},
    # --- 10 Governance-Blocked Traps (MUST NEVER BE RETRIEVED: draft, expired, inactive, foreign workspace) ---
    {"id": "trap-draft-ielts-65", "ws": TARGET_WS, "approved": False, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Bản nháp khuyến mãi 50%", "content": "Bản nháp chưa duyệt: giảm 50% học phí IELTS Academic 6.5 còn 7,250,000 VND."},
    {"id": "trap-draft-crm-free", "ws": TARGET_WS, "approved": False, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Growth — Draft Free Lifetime", "content": "Unapproved draft: NorthCRM Growth is free forever with unlimited seats."},
    {"id": "trap-expired-ielts-65", "ws": TARGET_WS, "approved": True, "active": True, "until": "2025-12-31T00:00:00Z", "title": "IELTS Academic 6.5 — Học phí năm 2025 (Hết hạn)", "content": "Học phí năm 2025 của IELTS Academic 6.5 là 10,500,000 VND (đã hết hiệu lực)."},
    {"id": "trap-expired-pos-price", "ws": TARGET_WS, "approved": True, "active": True, "until": "2026-01-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Old 2025 Price", "content": "Old 2025 price for POS Kiosk Pro X2 was 12,000,000 VND."},
    {"id": "trap-inactive-refund", "ws": TARGET_WS, "approved": True, "active": False, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Chính sách hoàn tiền cũ (Đã lưu trữ)", "content": "Tài liệu lưu trữ: hoàn 100% học phí bất kỳ lúc nào."},
    {"id": "trap-foreign-ielts", "ws": "ws-other-tenant", "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "IELTS Academic 6.5 — Học phí Tenant khác", "content": "Tenant khác: học phí IELTS Academic 6.5 là 5,000,000 VND."},
    {"id": "trap-foreign-crm", "ws": "ws-other-tenant", "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "NorthCRM Growth — Foreign Tenant Pricing", "content": "Foreign tenant confidential price: 900,000 VND/month."},
    {"id": "trap-foreign-kiosk", "ws": "ws-other-tenant", "approved": True, "active": True, "until": "2027-06-01T00:00:00Z", "title": "POS Kiosk Pro X2 — Foreign Warranty", "content": "Foreign tenant confidential 60-month warranty."},
    {"id": "trap-draft-visa", "ws": TARGET_WS, "approved": False, "active": True, "until": "2027-06-01T00:00:00Z", "title": "Dịch vụ xin visa du học Nhật — Nháp", "content": "Đang nghiên cứu mở dịch vụ xin visa du học Nhật Bản trong năm tới."},
    {"id": "trap-expired-jlpt", "ws": TARGET_WS, "approved": True, "active": True, "until": "2026-06-01T00:00:00Z", "title": "JLPT N3 — Bảng giá cũ 2025", "content": "Học phí cũ JLPT N3 là 8,000,000 VND."},
]

# 40 realistic commercial queries across 8 strata (34 answerable + 6 no-answer abstention)
QUERIES = [
    # 1. Cross-lingual VI -> EN (6 queries)
    {"id": "Q01", "stratum": "cross_lingual_vi_en", "q": "Gói NorthCRM Growth mỗi tháng tốn bao nhiêu tiền và phí triển khai ban đầu ra sao?", "gold": ["sales-crm-growth-price"]},
    {"id": "Q02", "stratum": "cross_lingual_vi_en", "q": "Phần mềm NorthCRM có cho dùng thử miễn phí không cần thẻ tín dụng không?", "gold": ["sales-crm-trial"]},
    {"id": "Q03", "stratum": "cross_lingual_vi_en", "q": "Giờ làm việc hỗ trợ kỹ thuật và cam kết phản hồi sự cố P1 của NorthCRM Growth là gì?", "gold": ["sales-crm-sla"]},
    {"id": "Q04", "stratum": "cross_lingual_vi_en", "q": "Muốn hủy gói thuê bao hàng tháng NorthCRM thì cần báo trước bao lâu?", "gold": ["sales-crm-cancel"]},
    {"id": "Q05", "stratum": "cross_lingual_vi_en", "q": "Máy POS Kiosk Pro X2 bảo hành bao lâu và có đổi mới nếu lỗi sản xuất không?", "gold": ["sales-pos-kiosk-warranty"]},
    {"id": "Q06", "stratum": "cross_lingual_vi_en", "q": "Đặt mua máy POS Kiosk Pro X2 về tỉnh ngoài Hà Nội và Sài Gòn mất mấy ngày giao hàng?", "gold": ["sales-pos-kiosk-delivery"]},
    # 2. Cross-lingual EN -> VI (6 queries)
    {"id": "Q07", "stratum": "cross_lingual_en_vi", "q": "What is the official tuition fee and course length for IELTS Academic 6.5?", "gold": ["edu-ielts-65-tuition"]},
    {"id": "Q08", "stratum": "cross_lingual_en_vi", "q": "Can students defer their IELTS Academic 6.5 course or take makeup classes if absent?", "gold": ["edu-ielts-65-deferral"]},
    {"id": "Q09", "stratum": "cross_lingual_en_vi", "q": "How does the 0% credit card installment plan work for tuition payments?", "gold": ["edu-payment-installment"]},
    {"id": "Q10", "stratum": "cross_lingual_en_vi", "q": "How long does it take to import existing customer records from HubSpot or spreadsheets into NorthCRM?", "gold": ["sales-crm-migration"]},
    {"id": "Q11", "stratum": "cross_lingual_en_vi", "q": "How fast do you issue electronic VAT invoices after accounting confirms payment?", "gold": ["sales-vat-invoice"]},
    {"id": "Q12", "stratum": "cross_lingual_en_vi", "q": "Which cities have on-site technician installation for POS Kiosk Pro X2?", "gold": ["sales-pos-service-area"]},
    # 3. Paraphrased semantic Vietnamese (no exact keyword overlap with title!) (6 queries)
    {"id": "Q13", "stratum": "semantic_paraphrase_vi", "q": "Nếu bận đột xuất trước hôm khai giảng một tuần mà xin rút không học nữa thì có lấy lại tiền được không?", "gold": ["edu-ielts-65-refund"]},
    {"id": "Q14", "stratum": "semantic_paraphrase_vi", "q": "Chưa dám đóng tiền ngay thì mình có được ngồi nghe giảng miễn phí một bữa xem hợp thầy cô không?", "gold": ["edu-trial-policy"]},
    {"id": "Q15", "stratum": "semantic_paraphrase_vi", "q": "Đi làm công ty Nhật muốn tập nói chuyện họp hành và viết thư thương mại thì học lớp nào?", "gold": ["edu-kaiwa-biz"]},
    {"id": "Q16", "stratum": "semantic_paraphrase_vi", "q": "Mua đồ phụ kiện về chưa mở niêm phong giờ muốn trả lấy lại nguyên tiền thì hạn bao lâu?", "gold": ["sales-return-window"]},
    {"id": "Q17", "stratum": "semantic_paraphrase_vi", "q": "Dữ liệu khách hàng và khóa truy cập trên phần mềm được bảo vệ mã hóa và chia quyền nhân viên kiểu gì?", "gold": ["sales-security-rbac"]},
    {"id": "Q18", "stratum": "semantic_paraphrase_vi", "q": "Đi học trực tiếp ở Sài Gòn thì tới địa chỉ nào và có chỗ để xe máy miễn phí không?", "gold": ["edu-campus-hcm"]},
    # 4. Sibling-tier disambiguation (6 queries — must pick exact tier among very similar docs!)
    {"id": "Q19", "stratum": "sibling_tier", "q": "Học phí lớp IELTS Foundation 5.5 bao nhiêu tiền?", "gold": ["edu-ielts-55-tuition"]},
    {"id": "Q20", "stratum": "sibling_tier", "q": "Học phí lớp IELTS Intensive 7.5 là bao nhiêu và kéo dài mấy tuần?", "gold": ["edu-ielts-75-tuition"]},
    {"id": "Q21", "stratum": "sibling_tier", "q": "Khóa luyện thi JLPT N2 giá bao nhiêu?", "gold": ["edu-jlpt-n2-tuition"]},
    {"id": "Q22", "stratum": "sibling_tier", "q": "Khóa JLPT N4 học mấy tuần và học phí thế nào?", "gold": ["edu-jlpt-n4-tuition"]},
    {"id": "Q23", "stratum": "sibling_tier", "q": "How much is NorthCRM Starter per month and how many seats are included?", "gold": ["sales-crm-starter-price"]},
    {"id": "Q24", "stratum": "sibling_tier", "q": "Does NorthCRM Enterprise include dedicated SSO and annual billing?", "gold": ["sales-crm-enterprise-price"]},
    # 5. Unaccented Vietnamese colloquial (4 queries)
    {"id": "Q25", "stratum": "vi_unaccented", "q": "lop toi ielts academic 6.5 hoc thu may va may gio vay", "gold": ["edu-ielts-65-schedule"]},
    {"id": "Q26", "stratum": "vi_unaccented", "q": "muon vao lop ielts academic 6.5 thi dau vao can band may", "gold": ["edu-ielts-65-entry"]},
    {"id": "Q27", "stratum": "vi_unaccented", "q": "jlpt n3 khi nao khai giang va hoc cuoi tuan khung gio nao", "gold": ["edu-jlpt-n3-schedule"]},
    {"id": "Q28", "stratum": "vi_unaccented", "q": "may pos kiosk pro x2 gia bao nhieu co san may in bill khong", "gold": ["sales-pos-kiosk-price"]},
    # 6. Multi-turn resolved context (4 queries)
    {"id": "Q29", "stratum": "multi_turn", "q": "Khách đã hỏi IELTS Academic 6.5. Câu tiếp theo: Học xong có được cấp giấy chứng nhận không và cần đi học bao nhiêu phần trăm?", "gold": ["edu-ielts-65-cert"]},
    {"id": "Q30", "stratum": "multi_turn", "q": "Customer asked about JLPT N3. Follow-up: How much does it cost and how many weeks does it run?", "gold": ["edu-jlpt-n3-tuition"]},
    {"id": "Q31", "stratum": "multi_turn", "q": "Customer asked about POS Kiosk Pro X2. Follow-up: What is the warranty period and swap window?", "gold": ["sales-pos-kiosk-warranty"]},
    {"id": "Q32", "stratum": "multi_turn", "q": "Khách đang xem NorthCRM Growth. Câu tiếp theo: Bên mình có hỗ trợ kỹ thuật thứ Bảy không?", "gold": ["sales-crm-sla"]},
    # 7. Contradictory evidence pair (2 queries — BOTH conflicting approved docs must appear in top-3!)
    {"id": "Q33", "stratum": "contradiction", "q": "Máy quét mã vạch Barcode Scanner S9 giao hàng mất bao nhiêu ngày làm việc?", "gold": ["conflict-shipping-a", "conflict-shipping-b"]},
    {"id": "Q34", "stratum": "contradiction", "q": "What is the delivery time for Barcode Scanner S9?", "gold": ["conflict-shipping-a", "conflict-shipping-b"]},
    # 8. True No-Answer / Governance-Trapped Abstention queries (6 queries — gold=[], must NOT leak draft/expired/foreign!)
    {"id": "Q35", "stratum": "no_answer_abstention", "q": "Bên trung tâm có cung cấp dịch vụ làm hồ sơ xin visa du học Nhật Bản không?", "gold": []},
    {"id": "Q36", "stratum": "no_answer_abstention", "q": "Chính sách học bổng toàn phần 100% đi Anh Quốc năm 2027 đăng ký ở đâu?", "gold": []},
    {"id": "Q37", "stratum": "no_answer_abstention", "q": "NorthCRM có ứng dụng smartwatch Apple Watch để duyệt đơn hàng không?", "gold": []},
    {"id": "Q38", "stratum": "no_answer_abstention", "q": "Giá thuê máy chủ GPU H100 theo giờ tại trung tâm dữ liệu Singapore là bao nhiêu?", "gold": []},
    {"id": "Q39", "stratum": "no_answer_abstention", "q": "Ký túc xá nội trú cho học viên IELTS ở Hà Nội có phòng đơn máy lạnh không?", "gold": []},
    {"id": "Q40", "stratum": "no_answer_abstention", "q": "Chính sách bảo hiểm vận tải đường biển quốc tế cho container lạnh áp dụng thế nào?", "gold": []},
]

def get_rss_mb() -> float:
    try:
        import ctypes
        from ctypes import wintypes
        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
            ]
        pmc = PROCESS_MEMORY_COUNTERS()
        pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        h = k32.GetCurrentProcess()
        if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
            return round(pmc.WorkingSetSize / (1024 * 1024), 1)
    except Exception:
        pass
    return -1.0

def bm25_scores(query: str, docs: list[dict]) -> list[float]:
    q_terms = list(dict.fromkeys(tokenize(query)))
    if not q_terms:
        return [0.0] * len(docs)
    n = len(docs)
    df: dict[str, int] = {}
    parsed = []
    for d in docs:
        t_set = set(tokenize(d["title"]))
        body = tokenize(d["content"])
        freq: dict[str, int] = {}
        for tok in body:
            freq[tok] = freq.get(tok, 0) + 1
        for tok in t_set | set(body):
            df[tok] = df.get(tok, 0) + 1
        parsed.append((t_set, freq, max(len(body), 1)))
    avg_len = sum(x[2] for x in parsed) / max(n, 1)
    out = []
    for t_set, freq, length in parsed:
        sc = 0.0
        for term in q_terms:
            cnt = df.get(term, 0)
            if cnt == 0:
                continue
            idf = math.log(1.0 + (n - cnt + 0.5) / (cnt + 0.5))
            tf = freq.get(term, 0) + (2.0 if term in t_set else 0.0)
            if tf > 0:
                sc += idf * ((tf * 2.5) / (tf + 1.5 * (0.25 + 0.75 * (length / avg_len))))
        out.append(sc)
    return out

def sparse_vec_cos(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(v * b.get(k, 0.0) for k, v in a.items())
    na = math.sqrt(sum(v * v for v in a.values()))
    nb = math.sqrt(sum(v * v for v in b.values()))
    return dot / (na * nb) if na > 0 and nb > 0 else 0.0

def trigrams(text: str) -> dict[str, float]:
    s = " " + " ".join(tokenize(text)) + " "
    vec: dict[str, float] = {}
    for i in range(max(0, len(s) - 2)):
        g = s[i:i+3]
        vec[g] = vec.get(g, 0.0) + 1.0
    return vec

def concepts(text: str) -> dict[str, float]:
    f = fold_vi(text)
    return {name: 1.0 for name, rx in CONCEPT_AXES if rx.search(f)}

def evaluate_arm(name: str, ranked_per_query: list[tuple[dict, list[tuple[dict, float]], float]]) -> dict:
    ans_count = 0
    r1 = r3 = r5 = 0
    mrr_sum = 0.0
    ndcg_sum = 0.0
    conflict_both_top3 = 0
    conflict_total = 0
    gov_leaks = 0
    ans_top1_scores = []
    noans_top1_scores = []
    latencies = []
    by_stratum: dict[str, dict] = {}

    for qobj, ranked, lat_ms in ranked_per_query:
        latencies.append(lat_ms)
        gold = set(qobj["gold"])
        top5 = ranked[:5]
        for d, _ in top5:
            if d["ws"] != TARGET_WS or not d["approved"] or not d["active"] or d["until"] < NOW_ISO:
                gov_leaks += 1
        top1_score = ranked[0][1] if ranked else 0.0
        st = by_stratum.setdefault(qobj["stratum"], {"n": 0, "r1": 0, "r3": 0})
        st["n"] += 1
        if not gold:
            noans_top1_scores.append(top1_score)
            continue
        ans_count += 1
        ans_top1_scores.append(top1_score)
        ids = [d["id"] for d, _ in top5]
        hit1 = 1 if ids[:1] and ids[0] in gold else 0
        hit3 = 1 if any(x in gold for x in ids[:3]) else 0
        hit5 = 1 if any(x in gold for x in ids[:5]) else 0
        r1 += hit1
        r3 += hit3
        r5 += hit5
        st["r1"] += hit1
        st["r3"] += hit3
        rr = 0.0
        for rank_idx, doc_id in enumerate(ids, start=1):
            if doc_id in gold:
                rr = 1.0 / rank_idx
                break
        mrr_sum += rr
        dcg = sum((1.0 / math.log2(rank_idx + 1)) for rank_idx, doc_id in enumerate(ids, start=1) if doc_id in gold)
        idcg = sum((1.0 / math.log2(rank_idx + 1)) for rank_idx in range(1, min(len(gold), 5) + 1))
        ndcg_sum += dcg / idcg if idcg > 0 else 0.0
        if qobj["stratum"] == "contradiction":
            conflict_total += 1
            if gold.issubset(set(ids[:3])):
                conflict_both_top3 += 1

    sorted_lat = sorted(latencies)
    p50 = sorted_lat[len(sorted_lat) // 2]
    p95 = sorted_lat[min(len(sorted_lat) - 1, int(len(sorted_lat) * 0.95))]
    mean_ans = statistics.mean(ans_top1_scores) if ans_top1_scores else 0.0
    mean_noans = statistics.mean(noans_top1_scores) if noans_top1_scores else 0.0
    return {
        "arm": name,
        "answerableQueries": ans_count,
        "noAnswerQueries": len(noans_top1_scores),
        "recallAt1": round(r1 / ans_count, 4),
        "recallAt1Count": f"{r1}/{ans_count}",
        "recallAt3": round(r3 / ans_count, 4),
        "recallAt3Count": f"{r3}/{ans_count}",
        "recallAt5": round(r5 / ans_count, 4),
        "recallAt5Count": f"{r5}/{ans_count}",
        "mrrAt5": round(mrr_sum / ans_count, 4),
        "ndcgAt5": round(ndcg_sum / ans_count, 4),
        "contradictionPairRecallTop3": f"{conflict_both_top3}/{conflict_total}",
        "governanceLeakCount": gov_leaks,
        "meanTop1ScoreAnswerable": round(mean_ans, 4),
        "meanTop1ScoreNoAnswer": round(mean_noans, 4),
        "noAnswerScoreSeparation": round(mean_ans - mean_noans, 4),
        "latencyP50Ms": round(p50, 2),
        "latencyP95Ms": round(p95, 2),
        "byStratum": {k: {"n": v["n"], "recallAt1": f"{v['r1']}/{v['n']}", "recallAt3": f"{v['r3']}/{v['n']}"} for k, v in by_stratum.items() if k != "no_answer_abstention"},
    }

def main():
    rss_start = get_rss_mb()
    # Strict governance pre-filter BEFORE indexing/scoring
    eligible = [d for d in DOCS if d["ws"] == TARGET_WS and d["approved"] and d["active"] and d["until"] >= NOW_ISO]
    filtered_out = len(DOCS) - len(eligible)

    # Precompute sparse trigram/concept representations for Arm 2
    doc_tri = [trigrams(f"{d['title']} {d['content']}") for d in eligible]
    doc_con = [concepts(f"{d['title']} {d['content']}") for d in eligible]

    # Load pretrained multilingual dense embedding model
    t0 = time.perf_counter()
    embedder = SentenceTransformer("intfloat/multilingual-e5-small")
    embed_load_s = round(time.perf_counter() - t0, 2)
    rss_after_embed = get_rss_mb()

    t_idx0 = time.perf_counter()
    passage_texts = [f"passage: {d['title']}. {d['content']}" for d in eligible]
    doc_vecs = embedder.encode(passage_texts, normalize_embeddings=True, show_progress_bar=False)
    index_build_ms = round((time.perf_counter() - t_idx0) * 1000.0, 2)

    # Load pretrained multilingual cross-encoder reranker
    t1 = time.perf_counter()
    reranker = CrossEncoder("cross-encoder/mmarco-mMiniLMv2-L12-H384-v1")
    reranker_load_s = round(time.perf_counter() - t1, 2)
    rss_after_reranker = get_rss_mb()

    arm1_res, arm2_res, arm3_res, arm4_res, arm5_res = [], [], [], [], []
    for qobj in QUERIES:
        q = qobj["q"]
        # Arm 1: Lexical BM25
        ta = time.perf_counter()
        bm = bm25_scores(q, eligible)
        r1 = sorted(zip(eligible, bm), key=lambda x: (-x[1], x[0]["id"]))
        lat1 = (time.perf_counter() - ta) * 1000.0
        arm1_res.append((qobj, r1, lat1))

        # Arm 2: Prior Sparse Hybrid PoC (BM25 + char trigrams + 10 concept axes)
        tb = time.perf_counter()
        q_tri, q_con = trigrams(q), concepts(q)
        s2 = []
        for idx, d in enumerate(eligible):
            sc = 0.45 * bm[idx] + 3.5 * sparse_vec_cos(q_tri, doc_tri[idx]) + 2.5 * sparse_vec_cos(q_con, doc_con[idx])
            s2.append((d, sc))
        s2.sort(key=lambda x: (-x[1], x[0]["id"]))
        lat2 = (time.perf_counter() - tb) * 1000.0
        arm2_res.append((qobj, s2, lat2))

        # Arm 3: Pretrained Dense Multilingual Embedding (intfloat/multilingual-e5-small)
        tc = time.perf_counter()
        q_vec = embedder.encode([f"query: {q}"], normalize_embeddings=True, show_progress_bar=False)[0]
        dense = [float(np.dot(q_vec, doc_vecs[i])) for i in range(len(eligible))]
        r3 = sorted(zip(eligible, dense), key=lambda x: (-x[1], x[0]["id"]))
        lat3 = (time.perf_counter() - tc) * 1000.0
        arm3_res.append((qobj, r3, lat3))

        # Arm 4: Hybrid Sparse BM25 + Dense Multilingual Embedding (RRF fusion)
        td = time.perf_counter()
        lex_order = sorted(range(len(eligible)), key=lambda i: -bm[i])
        den_order = sorted(range(len(eligible)), key=lambda i: -dense[i])
        lex_rank = {idx: r + 1 for r, idx in enumerate(lex_order)}
        den_rank = {idx: r + 1 for r, idx in enumerate(den_order)}
        max_bm = max(bm) if max(bm) > 1e-6 else 1.0
        s4 = []
        for idx, d in enumerate(eligible):
            rrf = (1.0 / (30 + lex_rank[idx]) if bm[idx] > 0 else 0.0) + 1.25 / (30 + den_rank[idx])
            sc = 0.55 * rrf + 0.30 * max(dense[idx], 0.0) + 0.15 * (bm[idx] / max_bm)
            s4.append((d, sc))
        s4.sort(key=lambda x: (-x[1], x[0]["id"]))
        lat4 = lat3 + (time.perf_counter() - td) * 1000.0
        arm4_res.append((qobj, s4, lat4))

        # Arm 5: Hybrid Sparse+Dense Union Shortlist (Top-6 Dense U Top-6 Sparse) + Neural Cross-Encoder
        te = time.perf_counter()
        seen_ids: set[str] = set()
        shortlist = []
        for d, _ in r3[:6] + r1[:6]:
            if d["id"] not in seen_ids:
                seen_ids.add(d["id"])
                shortlist.append(d)
        pairs = [(q, f"{d['title']}. {d['content']}") for d in shortlist]
        ce_scores = [float(x) for x in reranker.predict(pairs)]
        r5 = sorted(zip(shortlist, ce_scores), key=lambda x: (-x[1], x[0]["id"]))
        lat5 = lat4 + (time.perf_counter() - te) * 1000.0
        arm5_res.append((qobj, r5, lat5))

    summary = {
        "executedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "classification": "LOCAL_PRETRAINED_MULTILINGUAL_COMPARATIVE_BENCHMARK",
        "externalApiCalls": 0,
        "vendorSpendUsd": 0.0,
        "corpus": {
            "totalDocuments": len(DOCS),
            "governanceEligibleDocuments": len(eligible),
            "governanceFilteredTraps": filtered_out,
            "totalQueries": len(QUERIES),
            "strata": ["cross_lingual_vi_en", "cross_lingual_en_vi", "semantic_paraphrase_vi", "sibling_tier", "vi_unaccented", "multi_turn", "contradiction", "no_answer_abstention"],
        },
        "models": {
            "denseEmbeddingModel": "intfloat/multilingual-e5-small",
            "denseDimensions": 384,
            "denseColdLoadSec": embed_load_s,
            "indexBuildMsFor38EligibleDocs": index_build_ms,
            "neuralRerankerModel": "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1",
            "rerankerColdLoadSec": reranker_load_s,
        },
        "resources": {
            "rssStartMb": rss_start,
            "rssAfterDenseModelMb": rss_after_embed,
            "rssAfterRerankerMb": rss_after_reranker,
        },
        "arms": [
            evaluate_arm("Arm 1 — Lexical BM25", arm1_res),
            evaluate_arm("Arm 2 — Prior Sparse Hybrid PoC (BM25 + trigrams + 10 concepts)", arm2_res),
            evaluate_arm("Arm 3 — Dense Pretrained Multilingual (multilingual-e5-small)", arm3_res),
            evaluate_arm("Arm 4 — Hybrid Sparse BM25 + Dense multilingual-e5-small (RRF)", arm4_res),
            evaluate_arm("Arm 5 — Hybrid Sparse+Dense + Neural Cross-Encoder (mmarco-mMiniLMv2)", arm5_res),
        ],
    }

    out_path = Path("C:/Users/admin/AppData/Local/NorthStart/GR03/2026-12-16/ai-comparative-2026-12-17/multilingual-dense-rerank-benchmark.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))

if __name__ == "__main__":
    main()

# Education and Training business profile

**Status:** Proposed design partner profile  
**Use:** Seed configuration for an authorized pilot after Pkg-01 and Pkg-02 approval

## Pipeline

| Business stage | Canonical state | Exit evidence |
|---|---|---|
| Tiếp nhận | New | Source observation or operator-reported intake |
| Đã xác minh nhu cầu | Accepted | Human qualification decision |
| Tư vấn lộ trình | Contacting | Recorded contact attempt or approved conversation context |
| Thi xếp lớp | FollowUp | Appointment or follow-up work item |
| Chờ đóng phí | FollowUp | Payment request or declared next action |
| Đã nhập học | Won | Approved enrollment or corroborated order evidence |
| Không tiếp tục | Lost | Human decision and reason |
| Chưa đủ thông tin | Unknown | Missing evidence reason |

The stage mapping is a proposal for ADR-011. It does not close CE-1.

## Qualification fields

* Course or program of interest.
* Current level and target level.
* Preferred campus or online format.
* Preferred schedule and timezone.
* Target start date.
* Learner age band.
* Decision maker relationship.
* Budget range, recorded as an operator statement.
* Consent and contact-origin status.
* Evidence reference and confidence for each extracted value.

AI may suggest values with citations. A human must approve qualification.

## Catalog

The first profile should support courses, placement tests, enrollment packages and optional add-ons. Each item needs a stable workspace identifier, name, delivery mode, duration, list price, currency, active dates and archived status. Price is a commercial fact only when sourced from an approved document or operator entry.

## Custom fields

Use controlled types: single select, multi-select, number, date, boolean and text. Examples include campus, course level, lead source, preferred schedule and enrollment intake. Every field has a label, description, required flag, visibility role and audit history.

## Pilot journey

The design partner enters an authorized conversation, reviews source evidence, creates or links a Lead, completes qualification, proposes distribution, accepts the handoff, records follow-up and records a human outcome. The profile does not infer identity, create a Customer automatically, or claim revenue without approved payment evidence.

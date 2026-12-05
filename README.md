# ProtoDrop

From 3D product concept to first-batch test.

ATOX x TAMAPUSC Malaysia AI Hackathon 2026 · Team MY-68 (MMU) · Tracks: SMEs (main) and Hi3D

## What it does

A Malaysian micro-seller with existing customers tests a new product before paying for the supplier's minimum order.

| Step | Seller does | Output |
|---|---|---|
| 1. Idea | Describes the product with text, a sketch or a photo | Concept image |
| 2. Prototype | Generates a 3D model with Hi3D | Textured GLB in a viewer (GLB import as fallback) |
| 3. Launch kit | Picks angle shots from the same model | Product shots and copy in EN, BM and 中文 |
| 4. Batch test | Enters indicative price, landed unit cost and supplier minimum (MOQ) | Shareable test page at `/p/[slug]` |
| 5. Batch dashboard | Reads the result | Units of interest, gap to MOQ, first-batch cost, visits |

On the test page a customer leaves a contact and an intended quantity. It records interest only; no payment is taken.

### Dashboard maths

- Gap to MOQ = `max(0, MOQ - units of interest)`
- First-batch cost = `MOQ x landed unit cost`
- Interested buyers are counted once per contact

Example: price RM 39, landed cost RM 12, MOQ 50 gives a first-batch cost of RM 600. With 18 units of interest the gap is 32.

## Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js, Tailwind CSS |
| Hosting | Vercel |
| Database | Supabase (Postgres) |
| 3D generation | Hi3D |

## Roles

| Role | Scope |
|---|---|
| M1 | Frontend and UI |
| M2 | AI and 3D |
| M3 | Marketing assets, public test page, seller trial |
| M4 | Backend, integration, deploy |

## Working rules

- One branch per feature, pull request into `main`.
- No secrets in the repo. Copy `.env.example` to `.env.local` and fill it in locally.
- Anything simulated is labelled as simulated in the UI and in the pitch.
- Work done before 5 Dec 2026 is declared in the submission form.

## Setup

Added with the first app commit.

## Status

Repository created on 5 Dec 2026 with starter files only.

# ProtoDrop

3D event space preview for small event planners and vendors.

ATOX x TAMAPUSC Malaysia AI Hackathon 2026 · Team MY-68 (MMU) · Tracks: SMEs (main) and Hi3D

> Plan revised on 5 Dec 2026, from a first-batch product test to an event space preview. This repository holds starter files only. The file structure below is the expected one, and no app code is committed yet.

## What it does

A small event planner or decorator shows a client their event space in 3D before setup day, using the real items that will be rented or sold. Nobody has to hire a 3D designer or learn a drawing application.

| Step | Who | Does | Output |
|---|---|---|---|
| 1. Item from a photo | Vendor | Uploads 1 to 4 photos, types one measurement in cm, the price and the colours | 3D model from Hi3D, scaled to true size in code, approved by the vendor |
| 2. Space with a fit check | Planner | Picks a room, a stage wall or a round table, types width, depth and height, places items | Each item marked as fits, or does not fit with the shortfall in cm |
| 3. Client link | Planner, then client | Planner picks colour themes, checks the quote and copies a WhatsApp message in EN, BM or 中文 | Client opens `/q/[id]` on a phone without logging in: top view, eye-level view, colour themes, itemised quote in RM, Accept |
| 4. Dashboard | Planner | Reads the result | Minutes from photo to link, fit checks that matched the physical trial, items generated and rejected, Hi3D credits spent, links sent and accepted |

### Two target users

| Target | Need |
|---|---|
| Small event planner or decorator | Show the client an overview of the place before setup day |
| Vendor that sells or rents event items | Show that the item fits the client's place |

### Who does what

- Hi3D makes the shape of each item from a photo.
- Code does the scaling, placement, fit check and money. Prices are held in integer sen.
- A person approves each generated item before a client sees it.

### Example (made-up figures)

A stage wall is 3.0 m wide. An arch 2.4 m wide fits with 60 cm to spare. A backdrop 3.2 m wide does not fit and is 20 cm too wide. The quote lists arch rental RM350, 10 lanterns at RM15 each and delivery RM80, for a total of RM580.

## Build mode for the weekend

| Area | Now | On hold |
|---|---|---|
| Where it runs | Local app, demo on a laptop and a phone | Deployment to Vercel |
| Hi3D | Through MCP from the coding tool, model shrunk and imported as GLB | Hi3D API call from inside the app |
| Data | Local store with seed data: 1 planner, 2 vendors, 4 to 6 items | Supabase |
| Models | Saved GLB files in `public/models` | Storage bucket |

The on-hold parts start once the local journey works. Our notes from the participant handbook say the demo URL in the submission must be deployed and publicly reachable, so one deployment is still needed before the deadline on Sunday 6 Dec, 12:00 MYT.

## Flow

| # | What happens | Part | Main files |
|---|---|---|---|
| 1 | Vendor fills the item form: photos, one measurement, price, colours | A | `src/app/items/new/` |
| 2 | Model is generated with Hi3D through MCP, shrunk and saved as GLB, with proof kept | B | `public/models/`, `scripts/shrink-models.sh`, `docs/hi3d-proof/` |
| 3 | GLB is imported and scaled to true size from the one measurement | B | `src/lib/hi3d/`, `src/lib/geometry.ts` |
| 4 | Vendor checks shape and proportions and marks the item usable | A | `src/app/shop/items/[id]/` |
| 5 | Planner builds the space and places items. Each item gets a fit badge | A, using B's fit function and viewer | `src/app/spaces/[id]/`, `src/lib/fit.ts`, `src/components/SceneViewer.tsx`, `src/components/FitBadge.tsx` |
| 6 | Quote is totalled and the WhatsApp message is written in 3 languages | C | `src/lib/quote.ts`, `src/lib/messages.ts` |
| 7 | Client opens the link, switches views and colour themes, presses Accept | C | `src/app/q/[id]/`, `src/app/api/quotes/[id]/accept/route.ts` |
| 8 | Dashboard shows the measures | A for the page, C for the numbers | `src/app/shop/page.tsx`, `src/lib/metrics.ts` |

## File structure (expected)

Paths follow the Next.js starter prepared on 5 Dec. Adjust them if the team's workspace differs. The letter is the build part that owns the file.

```text
protodrop/
├── public/
│   └── models/                         B  shrunk GLB files from Hi3D
├── docs/
│   └── hi3d-proof/                     B  input photos, settings, share links, output screenshots
├── scripts/
│   └── shrink-models.sh                B  shrink step (glTF Transform)
├── src/
│   ├── app/
│   │   ├── page.tsx                    A  home
│   │   ├── items/new/                  A  item form: page.tsx, ItemForm.tsx
│   │   ├── shop/
│   │   │   ├── page.tsx                A  dashboard
│   │   │   └── items/[id]/             A  vendor review: page.tsx, ItemReview.tsx
│   │   ├── spaces/[id]/                A  space builder: page.tsx, SpaceBuilder.tsx
│   │   ├── q/[id]/                     C  client link: page.tsx, QuoteView.tsx
│   │   └── api/
│   │       ├── items/                  C
│   │       ├── scenes/                 C
│   │       ├── quotes/[id]/accept/     C  route.ts
│   │       └── demo/reset/             C  route.ts
│   ├── components/
│   │   ├── FitBadge.tsx                A
│   │   ├── SceneViewer.tsx             B  room box, several models, top and eye-level cameras, colour tint
│   │   └── SceneViewerLazy.tsx         B  loads three.js only on 3D pages
│   └── lib/
│       ├── types.ts                    C  agreed by all three first
│       ├── geometry.ts                 B  scale by height or width
│       ├── fit.ts                      B  fit check
│       ├── quote.ts                    C  quantity x unit price plus delivery
│       ├── messages.ts                 C  EN, BM, 中文
│       ├── metrics.ts                  C
│       ├── hi3d/                       B  types.ts, mock.ts, service.ts (fal.ts on hold)
│       └── store/                      C  index.ts, memory.ts, seed.ts, types.ts (supabase.ts on hold)
├── tests/
│   ├── geometry.test.ts                B
│   ├── fit.test.ts                     B
│   └── quote.test.ts                   C
├── supabase/
│   └── schema.sql                      on hold
├── vercel.json                         on hold
├── .env.example
├── .gitignore
└── README.md
```

## Build parts for three people

Agree `src/lib/types.ts` together first, and put one sample GLB in `public/models` so parts A and C can start before the real models are ready.

| Module | Expected files | Part | Change from the starter |
|---|---|---|---|
| Item form and vendor review | `src/app/items/new/page.tsx`, `ItemForm.tsx`; `src/app/shop/items/[id]/page.tsx`, `ItemReview.tsx` | A | Built from the enquiry pages |
| Space builder | `src/app/spaces/[id]/page.tsx`, `SpaceBuilder.tsx`; `src/components/FitBadge.tsx` | A | New |
| Dashboard and home | `src/app/shop/page.tsx`; `src/app/page.tsx` | A | New measures and wording |
| Hi3D models through MCP | `public/models/*.glb`; `docs/hi3d-proof/`; `scripts/shrink-models.sh` | B | New. Saved models, proof and the shrink step |
| Hi3D job layer | `src/lib/hi3d/types.ts`, `mock.ts`, `service.ts` | B | Kept. GLB import is the path used |
| Scale and fit | `src/lib/geometry.ts`; `src/lib/fit.ts`; `tests/geometry.test.ts`, `tests/fit.test.ts` | B | Scale by height or width. New fit check with tests |
| Scene viewer | `src/components/SceneViewer.tsx`, `SceneViewerLazy.tsx` | B | Built from ModelViewer: room box, several models, top and eye-level cameras, colour tint |
| Shared types | `src/lib/types.ts` | C | Agreed by all three first. Enquiry becomes Item. New Space, Scene, Placement |
| Local store and seed data | `src/lib/store/index.ts`, `memory.ts`, `seed.ts`, `types.ts` | C | Seed 1 planner, 2 vendors and 4 to 6 items |
| Local routes | `src/app/api/items/`; `src/app/api/scenes/`; `src/app/api/quotes/[id]/accept/route.ts`; `src/app/api/demo/reset/route.ts` | C | Renamed from enquiries. They run inside the local app |
| Quote, messages, metrics | `src/lib/quote.ts`; `src/lib/messages.ts`; `src/lib/metrics.ts`; `tests/quote.test.ts` | C | Quantity x unit price plus delivery. New wording in 3 languages |
| Client link | `src/app/q/[id]/page.tsx`, `QuoteView.tsx` | C | Shows the scene, colour themes, quote and Accept |
| On hold | `src/lib/hi3d/fal.ts`; `src/lib/store/supabase.ts`; `supabase/schema.sql`; `vercel.json` | None yet | In-app Hi3D API call, Supabase and deployment |

## Roles

| Role | Scope | Done when |
|---|---|---|
| M1 | Part A: item form, vendor review, space builder, dashboard and home. Runs the live demo | On the local app with seed data, a planner creates an item and a space, places items, sees the fit badge and copies the client link |
| M2 | Part B: Hi3D models through MCP with proof, shrink and GLB import, scaling, fit function and tests, scene viewer. Runs the size test and the baseline comparison | 4 to 6 shrunk GLB files load in the scene at true size, fit tests pass, size error and comparison results are recorded |
| M3 | Part C: shared types, local store and seed data, local routes, quote in integer sen, WhatsApp messages, client link | After the client presses Accept, local data and the dashboard update, and quote totals match the tests |
| M4 | Props with photos and measurements, messages to vendors and a planner, deck, backup demo video, submission | Props and measurements are complete, replies are recorded (no reply is written down too), submission is sent |

## Stack

| Layer | Choice | Status |
|---|---|---|
| App | Next.js, TypeScript, Tailwind CSS | Used for the local demo |
| 3D scene | three.js through react-three-fiber, loaded only on 3D pages | Used for the local demo |
| 3D generation | Hi3D through MCP, GLB import | Used first. In-app API call on hold |
| Model shrink | glTF Transform | Run once per model |
| Data | Local store with seed data | Used for the local demo. Supabase (Postgres) on hold |
| Tests | Vitest | Geometry, fit and quote |
| Hosting | Vercel | On hold until the local journey works |

Cost and performance:

- The local demo costs RM0 apart from Hi3D credits.
- Suggested model targets, to be tuned on a real phone: at most 50,000 triangles and 2 MB per item, and 12 MB per scene.

## Evidence to record

Nothing below is measured yet. Report raw counts, and keep measured results apart from expected benefits.

| Check | How | Result |
|---|---|---|
| Hi3D size accuracy (gate, Sat 5 Dec 15:00) | 3 rigid items, each scaled by its measured height. Pass if width and depth are within 10% for at least 2 of 3. The 10% threshold is the team's own suggestion | Not measured |
| Fit decisions | Compare the fit badge with a physical trial for each pair tested | Not measured |
| Baseline against ChatGPT and Gemini image generation | 6 props, hidden truth photos of the back, side and top, 5 features per prop, blind scoring | Not measured |
| Minutes from photo to a link that can be sent | Timed on the local app | Not measured |
| Need | Messages to two decor or florist shops, one small planner and one event item vendor | No reply recorded yet |

If the size gate fails, the vendor types all three measurements and code stretches the model to that box. If the shapes for the rigid props are unusable even then, the team switches to the frame repair quote or the earlier first-batch test.

## Not this weekend

- Full hall floor plans and seating charts.
- Try-on, per-part colours, payments and vendor accounts.
- A vendor marketplace. It is shown as planned.

## Working rules

- One branch per feature, pull request into `main`.
- No secrets in the repo. Copy `.env.example` to `.env.local` and fill it in locally. The local demo is planned to run without keys.
- Demo data is seed data only. No real client data.
- Keep Hi3D proof for every model in `docs/hi3d-proof/`: input photo, settings, share link, output screenshot.
- Anything simulated is labelled as simulated in the UI and in the pitch.
- Work done before 5 Dec 2026 is declared in the submission form.

## Setup

Added with the first app commit.

## Status

5 Dec 2026: plan revised to the event space preview. The repository holds `README.md`, `.gitignore` and `.env.example` only.

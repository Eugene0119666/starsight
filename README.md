# ProtoDrop

3D event space preview for small event planners and the vendors who rent or sell event items.

ATOX x TAMAPUSC Malaysia AI Hackathon 2026 · Team MY-68 (MMU) · Tracks: SMEs (main) and Hi3D

A planner shows a client the event space in 3D before setup day, using the vendors' real items. Each item is checked against the measured space in centimetres, the quote comes from the vendors' own prices, and the client approves from a link on their phone. Nobody has to hire a 3D designer or learn a drawing application.

## Who does what

- Hi3D makes the shape of each item from a photo (part B, not wired into the app yet).
- Code does the sizes, the fit check and the money. Prices are held in integer sen.
- A vendor approves each item before a planner can place it.

## Flow in the app

| Step | Screen | What the user does | Main files |
|---|---|---|---|
| 0 | Items | Vendor adds an item: photo, real size in cm, price (rent or sale), colours, optional GLB path. It waits for review | `app/(workspace)/items/new/page.tsx`, `components/ItemForm.tsx`, `lib/items.ts` |
| 0 | Item page | Vendor checks it: Approve, Needs a new model, or Reject, with a note. Changing size or price sends an approved item back for review | `app/(workspace)/items/[id]/page.tsx` |
| 1 | Brief & space | Planner fills the brief and picks the space: room, stage wall or round table, with width, depth and height in cm | `app/(workspace)/events/[id]/page.tsx` (BriefStep, SpaceFields) |
| 2 | Concept | Draft concept from a template, edit the palette, save up to 4 colour themes for the client | same file (ConceptStep, ThemeList), `lib/styles.ts` |
| 3 | Items | Add approved items, drag them on a top view drawn to scale, rotate, set quantity and tint. Each item gets a fit badge, e.g. "Too wide by 20 cm" | `components/ItemsStep.tsx`, `components/SpacePlan.tsx`, `components/FitBadge.tsx`, `lib/fit.ts` |
| 4 | Layout | Procedural 3D venue (three.js), live colours, capture views for the client. Not to scale | same file (LayoutStep), `components/VenueScene.tsx` |
| 5 | Quote & share | Vendor items with their prices plus delivery, the rest of the budget, a client link with QR code, and a WhatsApp message in English, Bahasa Melayu or 中文 | same file (BudgetStep, ItemQuotePanel, SharePanel, MessagePanel), `lib/quote.ts`, `lib/budget.ts`, `lib/messages.ts` |
| 6 | Client page | Client opens `/e/[slug]` on their own phone, looks around in 3D, switches colour themes, reads the itemised quote, presses Approve or Request changes | `app/e/[slug]/page.tsx`, `app/api/share/[slug]/` |
| 7 | Overview | Links sent, approvals, changes requested, median minutes to send a link, items waiting for review, placed items that do not fit | `app/(workspace)/page.tsx`, `lib/metrics.ts` |

Events can be duplicated to start the next client from the same space, items and colours.

### Example (made-up figures, used in the seed and the tests)

A stage wall is 300 cm wide. An arch 240 cm wide fits with 60 cm to spare. A backdrop 320 cm wide does not fit and is 20 cm too wide. Arch rental RM350, 10 lanterns at RM15 and delivery RM80 come to RM580 (event "Priya & Arjun").

## File structure

The letter is the build part that owns the file. Flat Next.js App Router layout (no `src/`).

```text
protodrop/
├── app/
│   ├── layout.tsx                         root layout and page title
│   ├── globals.css                        Tailwind theme
│   ├── (workspace)/
│   │   ├── layout.tsx                     sidebar, keeps client pages in sync
│   │   ├── page.tsx                    A  overview and studio numbers
│   │   ├── events/page.tsx             A  event list
│   │   ├── events/[id]/page.tsx        A  5-step event workspace
│   │   ├── items/page.tsx              A  vendor item catalogue with status filter
│   │   ├── items/new/page.tsx          A  new item from photo
│   │   ├── items/[id]/page.tsx         A  vendor check, edit, delete, used in
│   │   └── budgets/page.tsx            A  budgets across events
│   ├── e/[slug]/page.tsx               C  client page
│   └── api/
│       ├── share/[slug]/route.ts       C  GET, PUT, DELETE the published page
│       ├── share/[slug]/feedback/      C  POST the client's response
│       └── render/route.ts             B  AI concept endpoint, returns 501 until set up
├── components/
│   ├── ItemsStep.tsx                   A  step 3
│   ├── SpacePlan.tsx                   A  top view to scale, drag to move
│   ├── FitBadge.tsx, ItemThumb.tsx     A
│   ├── ItemForm.tsx                    A
│   ├── ShareSync.tsx                   C  publishes and pulls responses while the workspace is open
│   ├── VenueScene.tsx                  B  procedural 3D venue (GLB items to come)
│   └── Stepper.tsx, Sidebar.tsx, TopBar.tsx, EventCards.tsx, PaletteEditor.tsx, Segmented.tsx
├── lib/
│   ├── types.ts                        C  Item, Space, Placement, Theme, WeddingEvent
│   ├── fit.ts                          C/B fit check in cm (B extends it for 3D)
│   ├── quote.ts                        C  item quote in sen
│   ├── budget.ts                       C  event totals, estimate lines
│   ├── messages.ts                     C  WhatsApp text in 3 languages
│   ├── metrics.ts                      C  overview numbers
│   ├── items.ts                        C  item rules (sizes, price, GLB path)
│   ├── seed.ts                         C  demo data and upgrade of saved data
│   ├── store.ts                        C  browser store (localStorage)
│   ├── share-server.ts                 C  in-memory store for client pages
│   ├── share-client.ts                 C  publish, sync, send responses
│   ├── image.ts                           photo resize before saving
│   └── styles.ts                          brand name, style presets, template concept
├── tests/                              C  fit, quote, messages, seed, items, share store
├── vitest.config.mts
└── package.json
```

Planned for part B, not in the repo yet: `public/models/*.glb`, `docs/hi3d-proof/`, a model shrink script, GLB loading, dragging and tinting items in the 3D view.

## Build parts

| Part | Scope | Status (5 Dec) |
|---|---|---|
| A | Screens: event steps, items catalogue and review, items step, quote and share panels, overview | Built |
| B | Hi3D models through MCP with proof, shrink, GLB import into the 3D view, drag and tint in 3D, size test | Not started in the app. Data hooks are ready: `Item.modelUrl`, `Placement.xCm/zCm/rotationDeg/tint`, `checkFit` |
| C | Types, store and seed, fit and quote logic, client link on the server, responses, messages, metrics, tests | Built |

## Stack

| Layer | Choice | Status |
|---|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 | Used |
| 3D | three.js, loaded only on pages with a 3D view | Used |
| Planner data | Browser localStorage with seed data | Used. Supabase on hold |
| Client pages | App server memory, written by the planner's browser | Used for the local demo. Cleared on restart |
| 3D generation | Hi3D through MCP, GLB import | Part B. In-app API call on hold |
| Tests | Vitest | 44 tests |
| Hosting | Vercel | On hold |

Cost: the local demo costs RM0 apart from Hi3D credits. Photos are resized to at most 900 px before saving so the browser store does not fill up.

## Setup

```bash
npm ci
npm run dev        # http://localhost:3000
npm test           # vitest
npm run typecheck
npm run build
```

To demo the client link on a phone, run the app on a laptop, open the event's step 5 once (this publishes the page to the app server), and open the link or QR code from a phone on the same network.

## Known limits

- Client pages live in the app server's memory: they are cleared when the server restarts and are not shared between serverless instances, so a Vercel deployment needs a real store (Supabase, on hold) first.
- Only the browser that first published a link can update or remove it. A second laptop with the same seeded event sees "Another browser already published this link" and must change the link.
- Planner data stays in one browser. Clearing it resets to the demo data.
- The WhatsApp link (`wa.me`) and the Bahasa Melayu and 中文 wording are not checked yet.
- The 3D venue is procedural and not to scale. The top view in step 3 is to scale.
- All seed vendors, items and prices are made up.

## Evidence to record

Nothing below is measured yet. Report raw counts, and keep measured results apart from expected benefits.

| Check | How | Result |
|---|---|---|
| Hi3D size accuracy | 3 rigid items, each scaled by its measured height. Pass if width and depth are within 10% for at least 2 of 3 (team's own threshold) | Not measured |
| Fit decisions | Compare the fit badge with a physical trial for each pair tested | Not measured |
| Baseline against ChatGPT and Gemini image generation | 6 props, hidden truth photos, 5 features per prop, blind scoring | Not measured |
| Minutes to send a link | Overview shows the median from event creation to publishing | Seed value only |
| Need | Messages to decor or florist shops, a small planner and an event item vendor | No reply recorded yet |

## Not this weekend

- Full hall floor plans and seating charts.
- Try-on, payments and vendor accounts.
- A vendor marketplace. It is shown as planned.

## Working rules

- One branch per feature, pull request into `main`.
- No secrets in the repo. The local demo runs without keys.
- Demo data is seed data only. No real client data.
- Keep Hi3D proof for every model in `docs/hi3d-proof/`.
- Anything simulated is labelled as simulated in the UI and in the pitch.
- Work done before 5 Dec 2026 is declared in the submission form.

# StarSight

3D event space preview for small event planners and the vendors who rent or sell event items.

Formerly ProtoDrop. Live at starsightmy.vercel.app, and still at protodrop.vercel.app. The two addresses keep separate browser data, so a plan made on one does not show on the other. The GitHub repository and the browser storage keys keep the old name, so saved data and client links keep working.

ATOX x TAMAPUSC Malaysia AI Hackathon 2026 · Team MY-68 (MMU) · Tracks: SMEs (main) and Hi3D

A planner shows a client the event space in 3D before setup day, using the vendors' real items. Each item is checked against the measured space in centimetres, the quote comes from the vendors' own prices, and the client approves from a link on their phone. Nobody has to hire a 3D designer or learn a drawing application.

## Who does what

- Hi3D makes the shape of each item from a photo (part B). The GLB is shrunk, saved in `public/models` and shown in 3D at the item's real size.
- Code does the sizes, the fit check and the money. Prices are held in integer sen.
- A vendor approves each item before a planner can place it.

## Flow in the app

| Step | Screen | What the user does | Main files |
|---|---|---|---|
| 0 | Assets: Add asset | An item is a GLB with a name and a price; its size is read from the GLB. Upload the GLB, pick it from Assets, or **Make it from photos with Hi3D** (Claude reads the photos and writes the description Hi3D gets). Items can be placed at once. A venue GLB can be added with its price | `app/(workspace)/assets/new/page.tsx`, `app/(workspace)/assets/[id]/page.tsx`, `components/GLBItemForm.tsx`, `components/Hi3dMakeModel.tsx` |
| 1 | Venue | Planner types the length, width and height and adds a front photo (back, left and right if they have them). Claude vision reads them: **Detailed pieces** (Claude picks the stage, curtains, windows, roof, lights and colours, and the code draws each piece) or **Simple shapes** (boxes, cylinders and spheres, saved as a GLB). **Change it** in words, or **Read again**. A 3D preview follows | `components/PhotoVenueStep.tsx`, `components/SceneFromPhotos.tsx`, `lib/vision-pieces.ts`, `lib/venue-kit.ts`, `components/venue-kit-3d.ts` |
| 2 | Layout | Add items, drag them on a top view or in a 3D view, both to scale, rotate, set quantity and tint. A platform view looks down on the floor, stage or lawn, and chairs for the guest count and an aisle can be laid out. Each item gets a fit badge, e.g. "Too wide by 20 cm" | `components/ItemsStep.tsx`, `components/ItemScene.tsx`, `lib/platform-seating.ts`, `lib/fit.ts` |
| 3 | Quote & share | Vendor items with their prices plus delivery, the rest of the budget, a client link with QR code, and a WhatsApp message in English, Bahasa Melayu or 中文 | `app/(workspace)/events/[id]/page.tsx` (BudgetStep, ItemQuotePanel, SharePanel, MessagePanel), `lib/quote.ts`, `lib/budget.ts`, `lib/messages.ts` |
| 6 | Client page | Client opens `/e/[slug]` on their own phone, looks at the vendors' items in their space in 3D (to scale, with the planner's tints) or the venue mood, switches colour themes, reads the itemised quote, presses Approve or Request changes | `app/e/[slug]/page.tsx`, `app/api/share/[slug]/` |
| 7 | Overview | Links sent, approvals, changes requested, median minutes to send a link, items waiting for review, placed items that do not fit | `app/(workspace)/page.tsx`, `lib/metrics.ts` |

Events can be duplicated to start the next client from the same space, items and colours.

The event flow is Jinyang's three steps (Venue, Layout, Quote & share); items live under Assets.

**Assets** (sidebar): one library of photos and GLB models. Add a file once and pick it for any item or event's inspiration photo, without uploading it again (`app/(workspace)/assets/page.tsx`, `components/AssetPicker.tsx`, `lib/asset-store.ts`). See "Asset library" below.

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
│   │   ├── items/new/page.tsx          A  new item from photo (or from an asset)
│   │   ├── assets/page.tsx             B  asset library: photos and GLB models, upload once
│   │   ├── items/[id]/page.tsx         A  vendor check, edit, delete, used in
│   │   └── budgets/page.tsx            A  budgets across events
│   ├── e/[slug]/page.tsx               C  client page
│   └── api/
│       ├── share/[slug]/route.ts       C  GET, PUT, DELETE the published page
│       ├── share/[slug]/feedback/      C  POST the client's response
│       ├── share/[slug]/models/[id]/   B  uploaded models a published page uses (GET, HEAD, PUT)
│       ├── hi3d/                       B  Hi3D from the app: status, connect, callback, disconnect, prompt (Claude), quote, generate, task/[id], task/[id]/model
│       ├── vision/scene/route.ts       B  Claude vision: venue photos to parts (Jinyang's schema)
│       ├── library/                    B  studio library: list, assets/[id] (record, upload, file), templates/[id]
│       ├── models/route.ts             B  lists the built-in GLBs in public/models
│       └── render/route.ts             B  AI concept endpoint, returns 501 until set up
├── components/
│   ├── ItemsStep.tsx                   A  step 3
│   ├── SpacePlan.tsx                   A  top view to scale, drag to move
│   ├── FitBadge.tsx, ItemThumb.tsx     A
│   ├── ItemForm.tsx                    A
│   ├── AssetPicker.tsx, AssetThumb.tsx B  choose or add a photo or model from the asset library
│   ├── ShareSync.tsx                   C  publishes and pulls responses while the workspace is open
│   ├── ItemScene.tsx                   B  the space and its items in 3D, to scale: GLB loading, drag, tint
│   ├── venue-kit-3d.ts                 B  draws a venue kit: the hall modelled in 3D, or the garden
│   ├── ModelCheck.tsx                  B  model preview and size test on the item page
│   ├── Hi3dConnect.tsx                 B  Hi3D connection card on the Assets page
│   ├── StudioKeyForm.tsx               B  the one field where a browser is given the studio key
│   ├── LibraryStatus.tsx               B  studio library card on the Assets page: saved, uploading, space used
│   ├── Templates.tsx                   B  "Save as template" on an event, and the template list on the Events page
│   ├── Hi3dMakeModel.tsx               B  "Make 3D model with Hi3D" for an item or the venue: up to 4 pictures, video frames, Claude's description
│   ├── SceneFromPhotos.tsx             B  "Build with Claude vision": venue photos to parts, Read again, Change it
│   ├── RoomFromPhotos.tsx              B  "Build from photos" on the brief: a photo per wall, drag its corners, build the venue
│   ├── VenueScene.tsx                  B  procedural 3D venue (step 4, not to scale)
│   └── Stepper.tsx, Sidebar.tsx, TopBar.tsx, EventCards.tsx, PaletteEditor.tsx, Segmented.tsx
├── lib/
│   ├── types.ts                        C  Item, Space, Placement, Theme, WeddingEvent
│   ├── fit.ts                          C/B fit check in cm (used by the top view and the 3D view)
│   ├── model-size.ts                   B  size test: model scaled by height, width and depth within 10%
│   ├── venue-kit.ts                    B  venue kits: hall pieces and garden layout for a measured space
│   ├── venue-model.ts                  B  venue as one GLB: scale to width, size report, wall sides, areas (no three.js)
│   ├── venue-load.ts                   B  reads a loaded venue's parts and fits it (browser)
│   ├── room-from-photos.ts             B  venue from wall photos in code: room plan, perspective straightening (no three.js)
│   ├── room-build.ts                   B  straightens the photos and exports the room as a GLB (browser)
│   ├── video-frames.ts                 B  picks sharp, different frames from a video for Hi3D
│   ├── glb.ts                          B  shared GLB loader and cache (paths and asset references)
│   ├── assets.ts                       B  asset rules: references, upload limits, which items use a model
│   ├── asset-store.ts                  B  asset library in the browser (IndexedDB), kept in step with the studio library
│   ├── library.ts                      B  studio library rules: templates, file paths, sync plan (no network)
│   ├── library-client.ts, templates-client.ts B  browser calls to /api/library; save and start templates
│   ├── model-thumb.ts                  B  one still picture of a GLB for the library
│   ├── hi3d/core.ts                    B  Hi3D reply reading, admin-key check, model settings (no network)
│   ├── hi3d/prompt.ts                  B  what Claude is asked when it writes the Hi3D description
│   ├── vision-scene.ts                 B  Claude vision request, prompt, plan checks and cost (no network)
│   ├── vision-scene-3d.ts              B  Claude's parts to a GLB (three.js)
│   ├── server/claude.ts                B  Claude settings, daily cap and errors for both routes
│   ├── hi3d/server.ts                  B  Hi3D sign-in (OAuth), MCP tool calls, quote cap, download and shrink
│   ├── hi3d/http.ts, hi3d/client.ts    B  route helpers; browser calls and models still being made
│   ├── sha256.ts                          file hash, with a fallback for pages on plain http
│   ├── quote.ts                        C  item quote in sen
│   ├── budget.ts                       C  event totals, estimate lines
│   ├── messages.ts                     C  WhatsApp text in 3 languages
│   ├── metrics.ts                      C  overview numbers
│   ├── items.ts                        C  item rules (sizes, price, 3D model)
│   ├── seed.ts                         C  demo data and upgrade of saved data
│   ├── store.ts                        C  browser store (localStorage)
│   ├── share-server.ts                 C  client pages: Neon when DATABASE_URL is set, else server memory
│   ├── server/db.ts, kv.ts, files.ts      Neon tables, small saved values, files (Blob or .data)
│   ├── server/model-shrink.ts          B  shrinks a Hi3D GLB inside the server (glTF Transform, Meshopt, WebP)
│   ├── server/library-store.ts         B  studio library store: Neon and Blob, or a JSON file on a laptop
│   ├── server/library-http.ts, owner.ts B  route helpers; whose library a request uses (the seam for user accounts)
│   ├── share-client.ts                 C  publish, sync, send responses
│   ├── image.ts                           photo resize before saving
│   └── styles.ts                          brand name, style presets, template concept
├── public/models/                      B  shrunk Hi3D GLBs (pelamin-set.glb) and the sample hall (sample-hall.glb)
├── public/venues/                      B  photo crops for the venue kits (kept; the hall no longer uses them)
├── docs/hi3d-proof/                    B  input, settings, task ID and credits for every model
├── scripts/shrink-model.mjs            B  shrinks a Hi3D GLB for the web (glTF Transform through npx)
├── scene-editor/                       B  Jinyang's standalone 360° scene editor (Python server, raw WebGL); its viewer logic is ported into the app
├── tests/                              C/B fit, quote, messages, seed, items, share store, model size, venue kit, venue model, video frames, assets, hi3d, storage, room from photos, library
├── vitest.config.mts
└── package.json
```

Not built in part B yet: overlap checks between items, and splitting a fused Hi3D model into separate pieces.

## Build parts

| Part | Scope | Status (5 Dec) |
|---|---|---|
| A | Screens: event steps, items catalogue and review, items step, quote and share panels, overview | Built |
| B | Hi3D models through MCP with proof, shrink, GLB import into the 3D view, drag and tint in 3D, size test, Make 3D model from the item page | Built for the local demo. One Hi3D model so far (pelamin, from a simulated picture); the other seed items show stand-in shapes |
| C | Types, store and seed, fit and quote logic, client link on the server, responses, messages, metrics, tests | Built |

## Stack

| Layer | Choice | Status |
|---|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 | Used |
| 3D | three.js, loaded only on pages with a 3D view | Used |
| Planner data | Browser localStorage with seed data | Used. Supabase on hold |
| Client pages | Neon Postgres when `DATABASE_URL` is set, else the app server's memory; their 3D models in Vercel Blob (or the `.data` folder on a laptop) | Neon used locally; Blob not tried yet |
| 3D generation | Hi3D's official MCP called by the app server with the planner's own sign-in (personal credits), shrunk with glTF Transform (Meshopt, WebP) | Built. Not yet run for a real model from the app |
| Studio library | Asset list and templates in Neon, asset files in Vercel Blob, behind the studio key | Built; tried on a laptop server, not yet on Vercel |
| Tests | Vitest | 136 tests |
| Hosting | Vercel (Hobby, free for non-commercial use) with Neon and Vercel Blob | Deployed at starsightmy.vercel.app (and protodrop.vercel.app) from `main` |
| Vision | Claude API (`@anthropic-ai/sdk`), Sonnet 5.5 by default, from two server routes: venue from photos, and the description sent to Hi3D | Built and tested against a mock server. Not yet run against the live API |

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

## Adding a Hi3D model

1. Photograph the vendor's real item and measure it in cm.
2. Generate it with Hi3D: from the item page (Make 3D model with Hi3D, see below), or in Antigravity through the Hi3D MCP. Each v3.0 High Quality run costs about 45 credits, so agree before running several.
3. `npm run shrink-model -- <hi3d-output.glb> <name>` saves `public/models/<name>.glb`.
4. Pick it as the item's 3D model (it shows under Assets as built in), open the item page and read the size test. Mark it "Needs a new model" if it fails. Or skip step 3 and add the GLB on the Assets page: it is kept in the browser, and shrinking first still makes it faster on phones.
5. Add the proof to `docs/hi3d-proof/<name>/`: the input image, settings, task ID and credits.

## Hi3D from the app

Before, every model meant running Hi3D in Antigravity and copying the GLB over by hand. Now the item page has **Make 3D model with Hi3D**: the item photo goes to Hi3D, the planner sees the price, confirms, and the finished model is shrunk, added to Assets and set on the item, back in review for the vendor.

**More than one picture** (from Jinyang's editor): up to four pictures, in the order front, back, left, right, which the planner can reorder or remove. Besides photos, a short video walking round the item can give the frames: **Pick frames for me** splits the video into one stretch per free place and keeps the sharpest, best-lit moment of each, preferring ones that look different from those already picked; **Add the frame on screen** takes the paused frame. The video stays in the browser; only the kept frames are sent. All pictures are resized together to stay under Vercel's 4.5 MB request limit.

**The description is written by Claude, not typed.** When the planner asks for the price, Claude reads the pictures and writes the description that goes to Hi3D with them (`app/api/hi3d/prompt`, `lib/hi3d/prompt.ts`): what the item is made of, its colours and parts, how it stands, and what to leave out (background, floor, people). Nobody edits it; it is shown with the price, before any credits are spent. One call costs about US$0.01 on Sonnet 5.5 (one picture at 2048 px is about 4,000 image tokens; the answer is about 300). If Claude is off or fails, the décor template filled in from the item's name, category, size and colours is sent instead, and the price card says why.

**How it connects, without Antigravity and without an API bill.** Hi3D's MCP (`https://agent.hi3d.ai/mcp`) is a normal web endpoint with a standard sign-in: OAuth 2.1 with PKCE, open client registration and refresh tokens. So the app server is simply one more MCP client, like Antigravity. The planner presses **Connect Hi3D** on the Assets page, signs in on hi3d.ai (the app never sees the password), and the server keeps the sign-in. Models use that account's personal credits, the same credits Antigravity uses. The paid API (Hi3D API or fal.ai, about USD 2.10 a model) is not needed.

**What it calls** (all through `tools/call`): `upload_input` then `quote_generation` (free) for the price, `create_generation` (charged, one per quote) only after the planner confirms, `get_task` until done, `get_task_outputs` for the GLB, and `get_balance` (free) for the credits left. Settings: v3.0, quality, textured, PBR, private, the same 45-credit tier as before.

**Spending is guarded:**

- Hi3D is off until the server has `HI3D_ADMIN_KEY` (16+ characters). Every call must carry it; the planner types it once on the Assets page and the browser keeps it. A Host header is not trusted, because anyone on the same Wi-Fi can fake "localhost".
- The server confirms only quotes it got from Hi3D itself, each once, within 30 minutes, and never above `HI3D_MAX_CREDITS` (default 60), whatever the browser sends.
- A model already paid for is remembered in the browser, so a reload carries on following it instead of paying again.

**Where things are kept:** the sign-in in Postgres (`pd_kv`) or, without a database, in `.data/kv.json` (ignored by git, file mode 600). It is always encrypted with AES-256-GCM, using `HI3D_SECRET` or else the admin key. Finished models are shrunk inside the server (`lib/server/model-shrink.ts`, the same steps as `npm run shrink-model` and a byte-identical result: the 40.6 MB pelamin comes out at 0.47 MB in about 2 s; textures are resized first, so it peaks at about 650 MB of memory, well inside a Vercel Hobby function) and kept in Blob or `.data/files/`, so fetching one again costs nothing.

**Trying it on this computer:** put `HI3D_ADMIN_KEY=<openssl rand -hex 16>` in `.env.local`, run `npm run build && npm start`, open `http://localhost:3000/assets`, type the key, press Connect Hi3D and sign in. The balance check and the price are free.

## Deploy on Vercel

Vercel's functions keep no memory or files between requests, so three things move off the server when the settings below are present (without them, a laptop keeps working as before):

| What | Laptop (no settings) | Vercel |
|---|---|---|
| Client pages and responses | Server memory | Neon Postgres (`pd_shares`, `pd_share_feedback`), tables made on first use |
| 3D models on client links | Server memory, or `.data/files` with a database | Vercel Blob. The planner's browser uploads straight to Blob (a function takes at most 4.5 MB), then the server checks the file's hash before listing it |
| Hi3D sign-in, quotes and finished models | `.data/` | Neon (`pd_kv`) and Blob |
| Studio library: assets and templates | `.data/library.json` and `.data/files/library` | Neon (`pd_library_assets`, `pd_library_templates`) and Blob |

Steps:

1. **Database.** Claim the trial Neon database in `.env.local` (it expires otherwise), or add Neon from the Vercel Marketplace. Either way the project needs `DATABASE_URL`.
2. **Import the repo** at vercel.com/new. Framework: Next.js; the defaults are right.
3. **Blob.** In the project's Storage tab, create a Blob store with **public** access and connect it; this sets `BLOB_READ_WRITE_TOKEN`. Public because a client's phone loads models straight from it; the addresses are long and random, and nothing else is stored there.
4. **Variables:** `DATABASE_URL`, `HI3D_ADMIN_KEY` (`openssl rand -hex 16`), and optionally `HI3D_SECRET`, `HI3D_MAX_CREDITS`, `STUDIO_KEY` and `LIBRARY_MAX_MB` (see [Studio library](#studio-library)). Redeploy.
5. Open `/assets` on the live address, type the key and press Connect Hi3D. Hi3D's sign-in sends you back to `/api/hi3d/callback` on the same address.

**Cost:** RM0 on the Hobby plan, Neon's free plan and Blob's free allowance (1 GB stored, 10 GB transfer a month). The Hobby plan is for personal, non-commercial use only: a studio using the app for paid work needs Vercel Pro.

**Limits on Vercel:** a request or reply can be at most 4.5 MB (photos sent to Hi3D are resized to 2048 px to fit; models go through Blob), and a function can run for at most 5 minutes (making a model ready takes seconds).

## Asset library

Before, every new item meant uploading its photo again, and a 3D model had to be copied into `public/models` and typed in as a path. Now each file is added once on the Assets page, or from the item form, and picked again wherever it is needed.

- **Photos** are resized to 900 px, as before, and kept in the library. Picking one copies it onto the item or the event's inspiration photo, so deleting it from the library changes nothing else.
- **3D models** (GLB) are kept whole, with a picture rendered once for the list. An item points at one as `asset:<id>`. Files in `public/models` show up as built in.
- **The same file twice is kept once**: the id is the start of the file's SHA-256.
- **Where files live:** the browser's IndexedDB, which holds far more than localStorage, so a few-MB model fits. Nothing is uploaded until a client link uses it. Then, after publishing, the planner's browser sends each uploaded model the page uses to the app server (`/api/share/<slug>/models/<id>`), and the client's phone loads it from there. The server only takes a model the page's items point at, and only if the bytes hash to its id.
- **Limits:** photos up to 8 MB before resizing; models up to 50 MB, with a warning above 8 MB (shrink them with `npm run shrink-model`); a model in use cannot be deleted until its items point elsewhere.

## Studio library

The asset library and event templates are also saved on the app server, so they follow the planner to any laptop.

- **Turning it on.** The server needs `STUDIO_KEY` (16+ characters), or it uses `HI3D_ADMIN_KEY`. Each laptop types that key once on the Assets page (in the Hi3D card, which asks for the same key) and the browser keeps it. Without it nothing leaves the browser, as before.
- **Assets.** A new photo or model is uploaded in the background. On Vercel the browser sends the file straight to Blob (a function takes at most 4.5 MB) and the server checks its size and hash before listing it in Neon. Another laptop lists the files at once and downloads each one the first time it is used, so opening the library costs no transfer. Renames and deletions reach the other laptops at their next load.
- **Templates.** "Save as template" on an event keeps its space, layout, colours, budget lines, concept and the items it places (a copy of each, with its photo). It leaves out the couple, date, budget, notes, reference photo, client link and responses. "Start an event" on the Events page makes a new event from it; items that this browser lacks are added. A template can be up to 3.5 MB, and a studio can keep 200.
- **Where it is kept.** Neon and Blob when the server has both (`DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`); on a laptop without Blob, `.data/library.json` and `.data/files/library`. The two are never mixed, so a laptop sharing the Neon database never lists files only it has. On Vercel without both, the library is off.
- **Cost.** Blob's free plan has 1 GB stored and 10 GB transfer a month, and Vercel blocks the store for 30 days if a free plan goes over. So the library stops taking files at 500 MB (change it with `LIBRARY_MAX_MB`), never lists the Blob store (list calls count against a smaller allowance), and keeps each file once: its name is its hash. Blob files are public to anyone with the address, so each studio's files sit in a folder named from a hash of the key.
- **User accounts.** For now one key means one shared studio library. `lib/server/owner.ts` decides whose library a request uses; when sign-in arrives it returns the signed-in user instead, and nothing else changes.

## A venue from one photo

One photo of a hall, given to Hi3D whole, came back as a single fused mesh: no real scale, a bumpy floor, a stray wall across the middle (`docs/hi3d-proof/` has the notes). Nothing can be measured against that. So a venue is drawn in code at the measured size, and the photo only gives it its look. This costs no Hi3D credits.

**Village hall** (seeded event "Nurul & Hakim"):

1. The photo is split into its pieces: the stage end wall, a window, a roof truss.
2. The floor, walls, roof and trusses are plain shapes at the measured size (`lib/venue-kit.ts`, drawn by `components/venue-kit-3d.ts`). The stage end closes the back wall to wall, a truss sits between every pair of bays, a window in every bay. Walls and roof face inwards only, so the overview looks into the hall and the eye-level view stands inside it.
3. The stage end and the windows are modelled in 3D from the photo, so they keep their depth from any angle: a stage set back 3 m behind the end wall with a timber floor, a timber frame round the opening, red velvet curtains as folded fabric (slightly parted), a panelled door either side with an exit sign above, and speaker boxes angled at the room. Each window is a white two-pane sash set into an opening in the left wall, with a reveal, a window board, daylight behind the glass and patterned curtains on a brass rod. Sizes follow the photo's proportions at the typed width; doors, stage height and signs use standard sizes. The colours were picked from the photo. Strip lights, a bar of stage lamps, a noticeboard, a side door and a heater are drawn as shapes. No photo is pasted on, so nothing looks like a poster up close.

The badminton court on the floor is drawn at its real size (13.40 × 6.10 m), which is also how the hall's starting size was estimated from the photo. Nothing in the kit stands on the floor, so the fit check is unchanged: items are checked against the typed width, depth and clear height under the roof beams. If a piece is given a Hi3D model later (`modelUrl` in the kit), the model replaces its shapes.

**Flower garden** (seeded event "Hana & Irfan"): an oval lawn just big enough to hold the measured area, with flower beds all round, shrubs and trees behind and beside it, a stone path and a sky. The front is left open so the camera looks across the lawn as in the photo. The layout comes from a fixed seed, so the same size always gives the same garden. Plants are drawn as instanced shapes: a full garden is a few draw calls. The dashed line on the grass is the measured area the items are checked against.

## A venue as one model

From Jinyang's scene editor (`scene-editor/`, merged with his commits). Pick **Venue model (GLB)** under Venue look: it starts with his sample village hall (`public/models/sample-hall.glb`, 8.40 × 14.50 m, walls 3.68 m), and **Pick another model** takes any GLB from Assets.

- **Scale:** the model is centred and scaled so its width is the measured width; its floor's top is set at 0. Length and height then come from the model, and the brief says how far they are from the typed depth and height, with a button to copy them over. Height is the wall height when the walls are named, else the whole model. Items are still checked against the typed sizes.
- **Cutaway:** parts named `Front wall …`, `Rear wall …`, `Left wall …`, `Right wall …` and `Roof …` (his naming) hide when the camera is outside that wall or above the walls, so the overview looks into the venue like a doll's house and the eye-level view sees through the near wall. Unnamed parts set in a wall (windows, drapes) go with that wall, and unnamed parts above the walls (trusses, lights) go with the roof. A model in one piece (a scan, a Hi3D venue) has nothing to hide and shows whole. Tick off **Cutaway** to see it all.
- **Areas:** parts named floor, ground, stage, platform, deck, lawn or grass, flat and at least 45 cm each way, become areas to place items on. The widest part sets an area's height (so a speaker hung on the stage wall does not lift the stage), the floor is pulled in from the walls and stops at a stage that runs across one end. With no named ground, most of the room is used, as in his editor. In step 3, **Place on** picks the area new items go on, **Move selected here** moves the selected item, items stand on their area's top and stay on it when dragged.
- **Client page:** the venue model is sent with the proposal like the items' models, and only a built-in file or an uploaded asset is accepted.
- **Replaced:** his photo-to-scene step (`Scene Builder - Photos to 3D.html`, `visual_layout.py`) sends the photos to a vision model through a signed-in Codex CLI. The app does the same job with the Claude API instead ([A venue from photos with Claude vision](#a-venue-from-photos-with-claude-vision)), and also in code with no AI call (next section). His scale handle is left out because item sizes are the vendor's measured sizes.

## A venue from wall photos

Under **Venue model (GLB)**, **Build from photos** builds the venue in the browser, with no AI call, no upload and no credits. The same photos and corners always give the same model.

1. Type the measured width, depth and height above (at least 2 × 2 m and 1.5 m high).
2. Add one photo per wall, taken standing in the hall: the far wall (the stage end), the entrance wall, and the left and right walls as seen from the entrance. A wall with no photo takes the mean colour of the others.
3. Drag the two amber dots to where the wall meets the floor and the two blue dots to where it meets the ceiling. A corner the photo cuts off can sit just past its edge, and the arrow keys nudge a selected dot. Beside the photo, the wall is shown straightened at its real shape.
4. Choose whether there is a stage across the far wall, and its depth and height (50 cm deep at least, 10 to 150 cm high).
5. **Build the venue** saves a GLB to Assets (about 250 KB with three photos) and uses it as the venue model.

How it works (`lib/room-from-photos.ts`, tested in `tests/room-from-photos.test.ts`):

- **Room:** a floor, four 10 cm walls standing inside the measured size, a ceiling and the stage, named as in his editor (`Front wall`, `Rear wall`, `Left wall`, `Right wall`, `Roof ceiling`, `Floor boards`, `Stage platform`). The cutaway, the areas (floor stopping at the stage) and the size report above then work unchanged, and the model is exactly the typed size.
- **Straightening:** the four dots fix a perspective map (homography) from the wall's rectangle to the photo. Each pixel of the wall picture is read from the photo through that map with bilinear smoothing, at up to 1536 px on the long side, and laid as a JPEG on the inside of the wall.
- **Colours:** each wall's colour is its photo's mean inside the dots. Floor and ceiling colours come from just below the floor line and just above the ceiling line.
- Photos and corners stay while the page is open, so moving between steps keeps them. The built GLB is what lasts.

## A venue from photos with Claude vision

**Detailed pieces (the default in the Venue step).** Claude looks at the photos and answers which of the coded pieces the venue has and their colours, in a fixed schema (`lib/vision-pieces.ts`): for a hall, court lines, a stage with curtains, doors and speakers by the stage, windows on the left, right or both walls, strip lights, stage lamps, a noticeboard, a side door and a heater, plus roof pitch, truss spacing, window size and every colour; for a garden, the flower colours, bed depth, path, shrubs and trees. The village hall and flower garden code (`components/venue-kit-3d.ts`) then draws each piece in detail at the typed size. So Claude chooses and the code draws: nothing the model writes is run. Every value is checked again before it is drawn (`cleanPieces` in `lib/venue-kit.ts`), since the answer is stored with the event and reaches the client page. **Change it** works the same way ("windows on both sides", "green curtains", "no court lines"). The route is `app/api/vision/pieces`, with the same key, model, effort and daily limit as below; the answer is small, so a read should cost less than a shapes read (not yet measured live). A venue that is neither a hall nor a garden gets the closer of the two, so **Simple shapes** stays for those.


Jinyang's editor sent the venue photos to a vision model through a Codex CLI signed in on his laptop, so it ran only there. **Build with Claude vision** under Venue model (GLB) does the same job from the server, so it works on the live site.

1. Add up to four photos: front (looking at the stage or main view), rear, left and right. They are resized to 1280 px in the browser.
2. **Read the photo** sends them, with the measured size, to `app/api/vision/scene`. Claude answers with the venue as 35 to 85 boxes, cylinders and spheres in his schema (`lib/vision-scene.ts`), checked against his limits (a part with a broken vector or an impossible size is left out and counted, instead of failing the whole venue), and the browser turns them into a GLB (`lib/vision-scene-3d.ts`), saves it to Assets and uses it as the venue model. Parts are named as in his editor, so the cutaway and the areas work.
3. **Read again** starts over from the same photos, as pressing generate again did in his editor. **Change it** sends Claude's last answer back with a request (for example "the stage is on the left wall") and Claude returns the whole venue with only that changed. Each version is saved to Assets as v2, v3 and so on. Photos and the last answer stay while the page is open.

**Make with Hi3D** sits beside it: the same photos go to Hi3D with a description Claude writes after reading them (an open-backed cutaway, the camera side open, the floor empty, nothing added that is not visible). Hi3D shows the price before anything is spent. A whole-venue Hi3D model came back fused and without scale before (see [A venue from one photo](#a-venue-from-one-photo)); whether Claude's description fixes that is untested.

**Cost and limits.** Each read is a paid call on the server's Anthropic key: Sonnet 5.5 is US$2 in and US$10 out per million tokens, and a 1280 × 960 photo is about 1,600 image tokens (one token per 28 × 28 px), so a read with four photos and a 6,000-token answer is about US$0.08. The panel shows each read's tokens and cost. The server refuses calls from other sites, caps photos at four, and allows `VISION_DAILY_LIMIT` Claude calls a day (40 by default, both routes together; shared across servers only with the Neon database).

| Setting | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | none (vision off) | Server only, in Vercel's Environment Variables. Never in the browser or in git |
| `VISION_MODEL` | `claude-sonnet-5-5` | `claude-opus-5-5` to compare (about twice the cost) |
| `VISION_EFFORT` | `medium` | `low` is cheaper and faster, `high` more careful |
| `VISION_DAILY_LIMIT` | `40` | Claude calls a day |

The shapes are simple, so a Claude vision venue looks blocky, and it is Claude's reading of the photos, not a measurement: items are still checked against the typed size.

## Known limits

- Without `DATABASE_URL`, client pages live in the app server's memory: they are cleared when the server restarts. With it they live in Neon. The Vercel Blob path has been built but not yet tried on a real Blob store.
- Only the browser that first published a link can update or remove it. A second laptop with the same seeded event sees "Another browser already published this link" and must change the link.
- Planner data stays in one browser. Clearing it resets to the demo data.
- The WhatsApp link (`wa.me`) and the Bahasa Melayu and 中文 wording are not checked yet.
- The 3D venue in step 4 is procedural and not to scale. The top view and the 3D view in step 3 are to scale.
- The 3D view shows one unit of each placement, and does not check whether items overlap.
- On a venue model, the fit badge checks the typed space, not the area: an item deeper than the stage is centred on it and shows as outside the space.
- A venue from wall photos is a box: walls are flat pictures, so doors, windows and a stage recess have no depth, and the floor is one colour. A slanted roof, columns or an L-shaped hall are not modelled. A photo that shows only part of a wall is stretched over the whole wall. Wall photos are not saved after a reload.
- Only the pelamin has a Hi3D model, made from a simulated picture. Hi3D returns a whole set as one mesh, so its parts cannot be moved separately.
- Tint recolours the whole model: shading comes from the model, colour from the tint.
- Without the studio key the asset library is kept per browser: another laptop starts with an empty library, and clearing site data empties it. With the key, see [Studio library](#studio-library). Events and items are still kept per browser; only templates of them are shared. Models sent with a client link are kept with the page: in server memory without a database (cleared on restart, 30 MB each, 300 MB in all), else in Blob or `.data/files`.
- The village hall's sizes are estimated from the court lines in one photo, and the garden's from one photo by eye, not measured on site. The hall's pieces are modelled by eye from that photo: the curtain folds, door panels and window pattern are close, not exact copies.
- Hi3D from the app is built and tested up to the sign-in link and the guards, but no real model has been made from the app yet. Hi3D's reply shapes are read by field name, so a renamed field shows "came back in a shape the app does not know" instead of failing silently.
- One Hi3D account per app copy: whoever connects pays for every model made from it.
- Claude vision was first run live on 6 Dec on two single photos: the village hall (44 parts, 23 s, about US$0.04) and a flower garden (35 parts, 19 s, about US$0.03), Sonnet 5.5. The hall's roof panels came back sloping the same way; the prompt now spells out the roof's rotations, untested. Claude's Hi3D descriptions are tested against a mock of the API only. How well Sonnet 5.5 reads a venue, and whether Opus 5.5 reads it better, has not been compared.
- All seed vendors, items and prices are made up.

## Evidence to record

Nothing below is measured yet. Report raw counts, and keep measured results apart from expected benefits.

| Check | How | Result |
|---|---|---|
| Hi3D size accuracy | 3 rigid items, each scaled by its measured height. Pass if width and depth are within 10% for at least 2 of 3 (team's own threshold). The item page runs this test for any item with a GLB | Not measured. The pelamin passes, but its sizes were taken from the model, so it does not count |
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

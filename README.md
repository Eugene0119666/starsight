# Setpiece (working name)

Wedding layouts your clients can see.

ATOX x TAMAPUSC Malaysia AI Hackathon 2026 · Team MY-68 (MMU)

> The repo is still called ProtoDrop. The team pivoted to event planning on 5 Dec 2026; the product name is set in one place (`lib/styles.ts` → `BRAND`).

## What it does

A small wedding-planning team turns a couple's brief into something the couple can see and approve.

| Step | Planner does | Output |
|---|---|---|
| 1. Brief | Couple, date, venue type, guests, budget, style, notes, inspiration photo | Saved brief |
| 2. Concept | Generates and edits the concept | Headline, mood, key decor pieces, 4-colour palette |
| 3. Layout | Adjusts focal point (pelamin / arch / stage), tables, florals, lighting, aisle | 3D venue preview sized from the guest count; captured views |
| 4. Budget & share | Replaces estimate lines with vendor quotes | Total vs budget, per-guest cost; client proposal page at `/e/[slug]` |

On the proposal page the couple can drag around the 3D venue, see the concept and palette, and **approve** or **request changes**. Responses show up in Step 4.

## Setup

```bash
npm install
npm run dev      # http://localhost:3000
```

## Pages

| Route | Page |
|---|---|
| `/` | Studio overview with a live 3D preview |
| `/events` | All events, soonest first |
| `/events/[id]` | 4-step workspace |
| `/budgets` | Every event's planned spend against the client budget |
| `/e/[slug]` | Client proposal page (public link) |
| `/api/render` | Placeholder for the AI concept / image endpoint (returns 501) |

## What is simulated (say so in the pitch)

- **Data**: `lib/store.ts` saves to the browser's localStorage. A proposal opened on the client's phone won't reach the planner until the backend (Supabase) replaces this file — keep the function names.
- **Concept text**: templates in `lib/styles.ts` (`makeConcept`). Swap for an AI call through `/api/render`.
- **3D layout**: `components/VenueScene.tsx` builds the venue procedurally with three.js. It is a rough preview, not a floor plan to scale.
- **Budget**: starting figures in `lib/budget.ts` are placeholders until a vendor quotes.

## Stack

Next.js 16, Tailwind CSS 4, three.js, deployed on Vercel.

## Roles

| Role | Scope |
|---|---|
| M1 | Frontend and UI |
| M2 | AI (concept, images) |
| M3 | Client page, user testing with planners |
| M4 | Backend, integration, deploy |

## Working rules

- One branch per feature, pull request into `main`.
- No secrets in the repo. Copy `.env.example` to `.env.local` and fill it in locally.
- Anything simulated is labelled as simulated in the UI and in the pitch.
- Work done before 5 Dec 2026 is declared in the submission form.

"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  FolderOpen,
  ArrowLeft,
  ArrowRight,
  Box,
  Camera,
  CheckCircle2,
  ClipboardList,
  Copy,
  CopyPlus,
  ExternalLink,
  ImagePlus,
  MessageCircle,
  MessageSquareWarning,
  Package,
  Palette as PaletteIcon,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
  Trash2,
  TriangleAlert,
  Wallet,
  X,
} from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Stepper } from "@/components/Stepper";
import { Swatches, fmtDate } from "@/components/EventCards";
import { PaletteEditor } from "@/components/PaletteEditor";
import { ItemsStep } from "@/components/ItemsStep";
import { RoomFromPhotos } from "@/components/RoomFromPhotos";
import { SceneFromPhotos } from "@/components/SceneFromPhotos";
import { Hi3dMakeModel, venueSubject } from "@/components/Hi3dMakeModel";
import { SaveTemplateButton } from "@/components/Templates";
import { Segmented } from "@/components/Segmented";
import { AssetPicker, useUpload } from "@/components/AssetPicker";
import type { VenueSceneHandle } from "@/components/VenueScene";
import { deleteEvent, duplicateEvent, eventStatus, getEvent, saveEvent, slugify, slugTaken, useDB, useHydrated } from "@/lib/store";
import { STUDIO, STYLES, makeConcept, styleOf } from "@/lib/styles";
import { defaultLines, newLine, rm, totals } from "@/lib/budget";
import { checkFit } from "@/lib/fit";
import { fmtSen, itemQuote, toSen } from "@/lib/quote";
import { LANGS, clientMessage, whatsappLink, type Lang } from "@/lib/messages";
import { defaultSpace } from "@/lib/seed";
import { useShareStorage, useSyncState, type SyncState } from "@/lib/share-client";
import { KITS, kitOf, kitSpace, piecesSpace, type KitId } from "@/lib/venue-kit";
import { SAMPLE_HALL, venueDeviation, venueModelOf, type VenueFit } from "@/lib/venue-model";
import { findModel, useAssets } from "@/lib/asset-store";
import { modelRefOf } from "@/lib/assets";
import {
  SPACE_KINDS,
  VENUES,
  type BudgetLine,
  type Item,
  type Layout,
  type LineStatus,
  type Space,
  type SpaceKind,
  type Step,
  type WeddingEvent,
} from "@/lib/types";

const VenueScene = dynamic(() => import("@/components/VenueScene"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted">Loading 3D venue…</div>,
});

const STEPS = [
  { title: "Brief & space", icon: ClipboardList },
  { title: "Concept", icon: PaletteIcon },
  { title: "Items", icon: Package },
  { title: "Layout", icon: Box },
  { title: "Quote & share", icon: Wallet },
];

export default function EventWorkspace() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB();
  const hydrated = useHydrated();
  const ev = getEvent(db, id);
  const [step, setStep] = useState<Step>(1);
  const opened = useRef(false);
  const sync = useSyncState(id);

  useEffect(() => {
    if (ev && hydrated && !opened.current) {
      opened.current = true;
      setStep(ev.step);
    }
  }, [ev, hydrated]);

  if (!hydrated) return <div className="p-10 text-sm text-muted">Loading…</div>;
  if (!ev)
    return (
      <div className="p-10">
        <p className="text-muted">This event doesn’t exist in this browser.</p>
        <Link href="/events" className="btn-ghost mt-4">
          Back to events
        </Link>
      </div>
    );

  const update = (patch: Partial<WeddingEvent>) => saveEvent({ ...ev, ...patch });
  const advance = (to: Step) => {
    update({ step: Math.max(ev.step, to) as Step });
    setStep(to);
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Events", href: "/events" }, { label: ev.couple || "Untitled event" }]} />
      <main className="mx-auto max-w-6xl px-6 py-6 lg:px-10">
        <Link href="/events" className="inline-flex items-center gap-1.5 text-sm font-semibold text-forest hover:underline">
          <ArrowLeft className="h-4 w-4" /> Events
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{ev.couple || "Untitled event"}</h1>
            <p className="mt-1 text-sm text-muted">
              {fmtDate(ev.date)} · {ev.venueName || ev.venueType} · {ev.guests} guests
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="btn-ghost py-2"
              title="Start the next client from this event: same space, items and colours, no link or responses"
              onClick={() => {
                const copy = duplicateEvent(ev.id);
                if (copy) router.push(`/events/${copy.id}`);
              }}
            >
              <CopyPlus className="h-4 w-4" /> Duplicate
            </button>
            <SaveTemplateButton ev={ev} items={db.items} />
            <span className="pill">{eventStatus(ev)}</span>
          </div>
        </div>

        <div className="mt-5">
          <Stepper steps={STEPS} current={step} reached={ev.step} onSelect={setStep} />
        </div>

        <div className="mt-5">
          {step === 1 && <BriefStep ev={ev} update={update} next={() => advance(2)} />}
          {step === 2 && <ConceptStep ev={ev} update={update} next={() => advance(3)} />}
          {step === 3 && <ItemsStep ev={ev} items={db.items} update={update} next={() => advance(4)} />}
          {step === 4 && <LayoutStep ev={ev} update={update} next={() => advance(5)} />}
          {step === 5 && <BudgetStep ev={ev} items={db.items} update={update} sync={sync} />}
        </div>
      </main>
    </>
  );
}

type StepProps = { ev: WeddingEvent; update: (p: Partial<WeddingEvent>) => void; next: () => void };

function Panel({ title, sub, badge, children }: { title: string; sub: string; badge?: string; children: React.ReactNode }) {
  return (
    <section className="card p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{title}</h2>
          <p className="mt-0.5 text-sm text-muted">{sub}</p>
        </div>
        {badge && <span className="pill shrink-0">{badge}</span>}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

const numOrNull = (v: string) => {
  if (v.trim() === "") return null;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/* ───────────────────────── 1 · Brief ───────────────────────── */

function BriefStep({ ev, update, next }: StepProps) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  const pickStyle = (id: WeddingEvent["style"]) => {
    const s = styleOf(id);
    update({ style: id, palette: [...s.palette], layout: { ...ev.layout, focal: s.focal, ...s.layout } });
  };

  // a new inspiration photo is kept in the asset library too, so the next event can pick it
  const photoUp = useUpload((r) => r.dataUrl && update({ referenceImage: r.dataUrl }));
  const [picking, setPicking] = useState(false);

  const ok = ev.couple.trim().length > 0 && ev.guests >= 10 && spaceOk(ev.space);

  return (
    <Panel title="Client brief" sub="What the couple told you. Everything else is generated from this.">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="couple">
            Couple
          </label>
          <input id="couple" className="field" placeholder="e.g. Aisyah & Daniel" value={ev.couple} onChange={(e) => update({ couple: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="date">
            Wedding date
          </label>
          <input id="date" type="date" className="field" value={ev.date} onChange={(e) => update({ date: e.target.value })} />
        </div>
        <div>
          <span className="label">Venue type</span>
          <Segmented
            value={ev.venueType}
            options={VENUES.map((v) => ({ v, label: v }))}
            onChange={(v) => {
              // keep the room size in step with the venue unless the planner has typed their own
              const roomIsDefault = ev.space.kind === "room" && sameSize(ev.space, defaultSpace("room", ev.venueType));
              update({ venueType: v, ...(roomIsDefault ? { space: defaultSpace("room", v) } : {}) });
            }}
          />
        </div>
        <div>
          <label className="label" htmlFor="vname">
            Venue name <span className="font-normal text-muted">(optional)</span>
          </label>
          <input id="vname" className="field" placeholder="e.g. Dewan Seri Cempaka, Shah Alam" value={ev.venueName} onChange={(e) => update({ venueName: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="guests">
            Guests
          </label>
          <input
            id="guests"
            inputMode="numeric"
            className="field"
            value={ev.guests || ""}
            onChange={(e) => update({ guests: Math.min(1000, Math.floor(numOrNull(e.target.value) ?? 0)) })}
          />
        </div>
        <div>
          <label className="label" htmlFor="budget">
            Client budget (MYR)
          </label>
          <input id="budget" inputMode="numeric" className="field" placeholder="45000" value={ev.budget ?? ""} onChange={(e) => update({ budget: numOrNull(e.target.value) })} />
        </div>
      </div>

      <SpaceFields ev={ev} update={update} />

      <span className="label mt-5">Style</span>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => pickStyle(s.id)}
            className={`rounded-2xl border p-3 text-left transition ${ev.style === s.id ? "border-sage bg-sage-soft" : "border-line bg-canvas hover:border-sage/40"}`}
          >
            <Swatches colors={s.palette} className="h-5 w-5" />
            <div className="mt-2.5 text-sm font-semibold">{s.label}</div>
            <div className="mt-0.5 text-xs text-muted">{s.short}</div>
          </button>
        ))}
      </div>

      <label className="label mt-5" htmlFor="notes">
        Notes from the couple
      </label>
      <textarea
        id="notes"
        rows={3}
        className="field resize-y"
        placeholder="Must-haves, colours, family traditions, things to avoid…"
        value={ev.notes}
        onChange={(e) => update({ notes: e.target.value })}
      />

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void photoUp.upload(e.target.files, "photo");
          e.target.value = "";
        }}
      />
      {ev.referenceImage ? (
        <div className="relative mt-4 h-48 overflow-hidden rounded-2xl border border-line">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ev.referenceImage} alt="Reference" className="h-full w-full object-cover" />
          <button onClick={() => update({ referenceImage: null })} className="absolute right-3 top-3 rounded-lg bg-canvas/90 p-1.5" aria-label="Remove image">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void photoUp.upload(e.dataTransfer.files, "photo");
          }}
          className="mt-4 flex h-32 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line bg-sage-tint/50 text-sm transition hover:border-sage/50"
        >
          <ImagePlus className="h-5 w-5 text-forest" />
          <span className="font-semibold text-forest">{photoUp.busy ? "Adding…" : "Add an inspiration photo"}</span>
          <span className="text-xs text-muted">Pinterest screenshot, previous event… PNG, JPG or WebP up to 8 MB</span>
        </button>
      )}
      {!ev.referenceImage && (
        <button type="button" className="btn-ghost mt-2 py-2 text-xs" onClick={() => setPicking(true)}>
          <FolderOpen className="h-3.5 w-3.5" /> Choose from assets
        </button>
      )}
      {photoUp.error && <p className="mt-2 text-sm text-red-400">{photoUp.error}</p>}
      {picking && (
        <AssetPicker
          kind="photo"
          onClose={() => setPicking(false)}
          onPick={(_, dataUrl) => {
            if (dataUrl) update({ referenceImage: dataUrl });
            setPicking(false);
          }}
        />
      )}

      <div className="mt-6 flex items-center justify-between">
        {ev.id.startsWith("e-") ? (
          <button
            onClick={() => {
              deleteEvent(ev.id);
              router.push("/events");
            }}
            className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" /> Discard
          </button>
        ) : (
          <span />
        )}
        <button className="btn-primary" disabled={!ok} onClick={next}>
          Continue to concept <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </Panel>
  );
}

const sameSize = (a: Space, b: Space) => a.widthCm === b.widthCm && a.depthCm === b.depthCm && a.heightCm === b.heightCm;
const SPACE_MIN = 20;
const SPACE_MAX = 10000;
const spaceOk = (sp: Space) => [sp.widthCm, sp.depthCm, sp.heightCm].every((n) => n >= SPACE_MIN && n <= SPACE_MAX);

/** The space the vendor items must fit: a room, a stage wall or a round table, in cm. */
function SpaceFields({ ev, update }: Omit<StepProps, "next">) {
  const sp = ev.space;
  const table = sp.kind === "table";
  const set = (p: Partial<Space>) => {
    const next = { ...sp, ...p };
    if (next.kind === "table") next.depthCm = next.widthCm;
    update({ space: next });
  };
  const cm = (v: string) => Math.min(SPACE_MAX, Math.round(numOrNull(v) ?? 0));
  const fields: { key: "widthCm" | "depthCm" | "heightCm"; label: string }[] = table
    ? [
        { key: "widthCm", label: "Diameter (cm)" },
        { key: "heightCm", label: "Height allowed above the table (cm)" },
      ]
    : [
        { key: "widthCm", label: "Width (cm)" },
        { key: "depthCm", label: "Depth (cm)" },
        { key: "heightCm", label: "Height (cm)" },
      ];

  return (
    <div className="mt-5 rounded-2xl border border-line bg-canvas p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Space for the items</div>
          <p className="text-xs text-muted">Measure it once. Every item is checked against these sizes.</p>
        </div>
        <Segmented<SpaceKind> value={sp.kind} options={SPACE_KINDS} onChange={(k) => update({ space: defaultSpace(k, ev.venueType) })} />
      </div>
      <div className={`mt-3 grid gap-3 ${table ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
        {fields.map((f) => (
          <div key={f.key}>
            <label className="label" htmlFor={`sp-${f.key}`}>
              {f.label}
            </label>
            <input id={`sp-${f.key}`} inputMode="numeric" className="field" value={sp[f.key] || ""} onChange={(e) => set({ [f.key]: cm(e.target.value) })} />
          </div>
        ))}
      </div>
      {!spaceOk(sp) && (
        <p className="mt-2 text-sm text-red-400">
          Each size must be between {SPACE_MIN} and {SPACE_MAX} cm.
        </p>
      )}
      {sp.kind === "room" && <VenueLook sp={sp} eventId={ev.id} name={ev.venueName || ev.couple} update={update} />}
    </div>
  );
}

type Look = "plain" | KitId | "photo" | "model";
const LOOKS: { v: Look; label: string }[] = [
  { v: "plain", label: "Plain room" },
  ...Object.values(KITS).map((k) => ({ v: k.id, label: k.name })),
  { v: "photo", label: "From a photo (Claude)" },
  { v: "model", label: "Venue model (GLB)" },
];

/**
 * How the space is drawn in 3D: a plain room, a venue built in code from one photo around the measured floor, a venue
 * Claude vision reads from the planner's own photo and the same code draws (components/SceneFromPhotos, pieces), or
 * the whole venue as one GLB (the sample hall from Jinyang's editor, or the planner's own), scaled to the measured width.
 */
function VenueLook({ sp, eventId, name, update }: { sp: Space; eventId: string; name: string; update: StepProps["update"] }) {
  const [wantPhoto, setWantPhoto] = useState(false);
  const kit = kitOf(sp);
  const model = venueModelOf(sp);
  const look: Look = model ? "model" : sp.pieces || wantPhoto ? "photo" : (kit?.id ?? "plain");
  const pick = (v: Look) => {
    setWantPhoto(v === "photo");
    if (v === "photo") {
      // a plain room at the measured size until Claude has read the photo
      if (!sp.pieces) update({ space: { ...sp, kit: null, venueModel: null, pieces: null } });
      return;
    }
    update({
      space:
        v === "plain"
          ? { ...sp, kit: null, venueModel: null, pieces: null }
          : v === "model"
            ? { kind: "room", ...SAMPLE_HALL.space, kit: null, venueModel: SAMPLE_HALL.url }
            : kitSpace(KITS[v]),
    });
  };
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Venue look in 3D</div>
          <p className="text-xs text-muted">Each look fills in its own sizes, which you can change. Items are always checked against the sizes above.</p>
        </div>
        <Segmented<Look> value={look} options={LOOKS} onChange={pick} />
      </div>
      {kit && (
        <p className="mt-2 text-xs text-muted">
          {kit.about} {kit.sizeNote}
        </p>
      )}
      {look === "photo" && <SceneFromPhotos draftKey={eventId} sp={sp} name={name} mode="pieces" onPieces={(p) => update({ space: piecesSpace(p) })} />}
      {model && <VenueModelPanel sp={sp} model={model} eventId={eventId} name={name} update={update} />}
    </div>
  );
}

/**
 * The venue model: which GLB, and how its length and height compare with the typed sizes once it is scaled to the
 * width. The planner can also build one from wall photos (components/RoomFromPhotos).
 */
function VenueModelPanel({ sp, model, eventId, name: venueName, update }: { sp: Space; model: string; eventId: string; name: string; update: StepProps["update"] }) {
  const lib = useAssets();
  const [picking, setPicking] = useState(false);
  const [fromPhotos, setFromPhotos] = useState(false);
  const [withClaude, setWithClaude] = useState(false);
  const [withHi3d, setWithHi3d] = useState(false);
  const [state, setState] = useState<{ key: string; fit: VenueFit | null; error: string | null } | null>(null);
  const key = `${model}|${sp.widthCm}`;
  useEffect(() => {
    let live = true;
    import("@/lib/venue-load")
      .then((m) => m.loadVenueFit(model, sp.widthCm))
      .then(
        (fit) => live && setState({ key, fit, error: null }),
        (e: unknown) => live && setState({ key, fit: null, error: e instanceof Error ? e.message : "Could not load it." }),
      );
    return () => {
      live = false;
    };
  }, [model, sp.widthCm, key]);
  const now = state?.key === key ? state : null;
  const fit = now?.fit ?? null;
  const off = fit ? venueDeviation(fit, sp) : null;
  const name = model === SAMPLE_HALL.url ? SAMPLE_HALL.name : (findModel(lib, model)?.name ?? "Your model");
  const diff = (n: number, longer: string, shorter: string) => (Math.abs(n) <= 1 ? "matches" : `${Math.abs(n)} cm ${n > 0 ? longer : shorter} than typed`);

  return (
    <div className="mt-3 rounded-xl border border-line bg-card p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{name}</div>
          <p className="text-muted">Scaled so its width is the measured {sp.widthCm} cm. Length and height then come from the model.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {model !== SAMPLE_HALL.url && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => update({ space: { ...sp, ...SAMPLE_HALL.space, venueModel: SAMPLE_HALL.url } })}>
              Use the sample hall
            </button>
          )}
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setPicking(true)}>
            <FolderOpen className="h-3.5 w-3.5" /> Pick another model
          </button>
          {!fromPhotos && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setFromPhotos(true)}>
              <Camera className="h-3.5 w-3.5" /> Build from photos
            </button>
          )}
          {!withClaude && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setWithClaude(true)}>
              <Sparkles className="h-3.5 w-3.5" /> Build with Claude vision
            </button>
          )}
          {!withHi3d && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setWithHi3d(true)}>
              <Wand2 className="h-3.5 w-3.5" /> Make with Hi3D
            </button>
          )}
        </div>
      </div>
      {withClaude && <SceneFromPhotos draftKey={eventId} sp={sp} name={venueName} onBuilt={(ref) => update({ space: { ...sp, venueModel: ref } })} onClose={() => setWithClaude(false)} />}
      {withHi3d && (
        <div className="mt-3">
          <div className="mb-1 flex justify-end">
            <button type="button" className="text-muted hover:text-ink" onClick={() => setWithHi3d(false)}>
              Close Hi3D
            </button>
          </div>
          <Hi3dMakeModel subject={venueSubject(eventId, venueName, sp)} onModel={(ref) => update({ space: { ...sp, venueModel: ref } })} />
        </div>
      )}
      {fromPhotos && <RoomFromPhotos draftKey={eventId} sp={sp} name={venueName} onBuilt={(ref) => update({ space: { ...sp, venueModel: ref } })} onClose={() => setFromPhotos(false)} />}
      {!now && <p className="mt-2 text-muted">Reading the model…</p>}
      {now?.error && <p className="mt-2 text-red-300">This model cannot be used as a venue: {now.error}</p>}
      {fit && off && (
        <div className="mt-2 space-y-1.5">
          <p>
            At this width the model is <b>{fit.size.lengthCm} cm</b> long ({diff(off.lengthCm, "longer", "shorter")}) and <b>{fit.size.heightCm} cm</b> high ({diff(off.heightCm, "higher", "lower")}).
          </p>
          {(Math.abs(off.lengthCm) > 1 || Math.abs(off.heightCm) > 1) && (
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs"
              onClick={() => update({ space: { ...sp, depthCm: Math.min(SPACE_MAX, Math.max(SPACE_MIN, fit.size.lengthCm)), heightCm: Math.min(SPACE_MAX, Math.max(SPACE_MIN, fit.size.heightCm)) } })}
            >
              Use the model’s length and height
            </button>
          )}
          <p className="text-muted">
            Areas to place items on: {fit.areas.map((a) => a.label).join(", ")}.{" "}
            {fit.sides.some((s) => s !== "keep")
              ? "The walls facing the camera and the roof step aside in 3D."
              : "Its parts are not named by wall, so it shows whole in 3D. Name parts “Front wall …”, “Left wall …”, “Roof …” (as in Jinyang’s editor) for the cutaway."}
          </p>
        </div>
      )}
      {picking && (
        <AssetPicker
          kind="model"
          onClose={() => setPicking(false)}
          onPick={(a) => {
            setPicking(false);
            update({ space: { ...sp, venueModel: modelRefOf(a) } });
          }}
        />
      )}
    </div>
  );
}

/* ───────────────────────── 2 · Concept ───────────────────────── */


function ConceptStep({ ev, update, next }: StepProps) {
  const [variant, setVariant] = useState(0);
  const concept = ev.concept;

  const generate = () => {
    const v = concept ? variant + 1 : 0;
    setVariant(v);
    update({ concept: makeConcept(ev, v) });
  };

  const setEl = (i: number, patch: Partial<{ name: string; note: string }>) =>
    concept && update({ concept: { ...concept, elements: concept.elements.map((e, j) => (j === i ? { ...e, ...patch } : e)) } });

  return (
    <Panel title="Design concept" sub="Mood, palette and the key decor pieces. Edit anything before building the layout." badge="Template draft">
      {!concept ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line bg-sage-tint/50 py-12 text-center">
          <Sparkles className="h-6 w-6 text-forest" />
          <div className="font-semibold">Draft a concept from the brief</div>
          <p className="max-w-sm text-sm text-muted">
            Uses the style, venue, guest count and notes. You can rewrite every line.
          </p>
          <button className="btn-primary mt-1" onClick={generate}>
            <Sparkles className="h-4 w-4" /> Generate concept
          </button>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <input
              className="w-full bg-transparent font-serif text-3xl tracking-tight outline-none"
              value={concept.headline}
              onChange={(e) => update({ concept: { ...concept, headline: e.target.value } })}
              aria-label="Concept headline"
            />
            <textarea
              rows={3}
              className="mt-2 w-full resize-none bg-transparent text-sm leading-relaxed text-ink/80 outline-none"
              value={concept.mood}
              onChange={(e) => update({ concept: { ...concept, mood: e.target.value } })}
              aria-label="Mood"
            />
            <div className="mt-3 divide-y divide-line rounded-2xl border border-line">
              {concept.elements.map((el, i) => (
                <div key={i} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: ev.palette[i % 4 === 0 ? 3 : i % 4] }} />
                  <div className="min-w-0 flex-1">
                    <input className="w-full bg-transparent text-sm font-semibold outline-none" value={el.name} onChange={(e) => setEl(i, { name: e.target.value })} />
                    <input className="w-full bg-transparent text-sm text-muted outline-none" value={el.note} onChange={(e) => setEl(i, { note: e.target.value })} />
                  </div>
                  <button
                    className="text-muted hover:text-red-400"
                    aria-label="Remove"
                    onClick={() => update({ concept: { ...concept, elements: concept.elements.filter((_, j) => j !== i) } })}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button
                className="flex w-full items-center gap-2 px-4 py-3 text-sm font-semibold text-forest hover:bg-sage-tint"
                onClick={() => update({ concept: { ...concept, elements: [...concept.elements, { name: "New element", note: "" }] } })}
              >
                <Plus className="h-4 w-4" /> Add element
              </button>
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl border border-line bg-canvas p-4">
              <div className="text-sm font-semibold">Palette</div>
              <div className="mt-3">
                <PaletteEditor value={ev.palette} onChange={(p) => update({ palette: p })} />
              </div>
              <button className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink" onClick={() => update({ palette: [...styleOf(ev.style).palette] })}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset to {styleOf(ev.style).label}
              </button>
            </div>
            <ThemeList ev={ev} update={update} />
            {ev.referenceImage && (
              <div className="overflow-hidden rounded-2xl border border-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ev.referenceImage} alt="Inspiration" className="h-40 w-full object-cover" />
                <div className="px-3 py-2 text-xs text-muted">Client inspiration</div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {concept ? (
          <button className="btn-ghost" onClick={generate}>
            <Sparkles className="h-4 w-4" /> Regenerate
          </button>
        ) : (
          <span />
        )}
        <button className="btn-primary" disabled={!concept} onClick={next}>
          Choose items <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </Panel>
  );
}

const MAX_THEMES = 4;

/** Colour themes the client can switch between on their page. Same scene and items, only colours change. */
function ThemeList({ ev, update }: Omit<StepProps, "next">) {
  const [name, setName] = useState("");
  const full = ev.themes.length >= MAX_THEMES;
  const save = () => {
    const n = name.trim() || `Theme ${ev.themes.length + 1}`;
    update({ themes: [...ev.themes, { name: n.slice(0, 40), palette: [...ev.palette] }] });
    setName("");
  };
  return (
    <div className="rounded-2xl border border-line bg-canvas p-4">
      <div className="text-sm font-semibold">Colour themes for the client</div>
      <p className="mt-0.5 text-xs text-muted">The client can switch between these on their page.</p>
      <div className="mt-3 space-y-2">
        {ev.themes.map((t, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <Swatches colors={t.palette} className="h-4 w-4" />
            <span className="min-w-0 flex-1 truncate">{t.name}</span>
            <button className="text-xs font-semibold text-forest hover:underline" onClick={() => update({ palette: [...t.palette] })}>
              Use
            </button>
            <button
              className="text-muted hover:text-red-400 disabled:opacity-30"
              aria-label={`Remove ${t.name}`}
              disabled={ev.themes.length <= 1}
              onClick={() => update({ themes: ev.themes.filter((_, j) => j !== i) })}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input className="cell w-full border-line bg-card text-sm" placeholder="Name, e.g. Ivory & sage" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} disabled={full} />
        <button className="btn-ghost shrink-0 px-3 py-1.5 text-xs" onClick={save} disabled={full}>
          <Plus className="h-3.5 w-3.5" /> Save palette
        </button>
      </div>
      {full && <p className="mt-1.5 text-xs text-muted">Up to {MAX_THEMES} themes.</p>}
    </div>
  );
}

/* ───────────────────────── 4 · Layout ───────────────────────── */

function LayoutStep({ ev, update, next }: StepProps) {
  const scene = useRef<VenueSceneHandle>(null);
  const [rotate, setRotate] = useState(false);
  const L = ev.layout;
  const setL = (p: Partial<Layout>) => update({ layout: { ...L, ...p } });
  const seats = L.tableShape === "round" ? 10 : 12;
  const tables = Math.ceil(ev.guests / seats);

  const capture = () => {
    const shot = scene.current?.capture();
    if (shot) update({ shots: [...ev.shots, shot].slice(-6) });
  };

  return (
    <Panel title="Venue layout" sub="A rough 3D preview built from the brief. Drag to orbit, scroll to zoom. Not to scale." badge="Simulated preview">
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div>
          <div className="relative h-[460px] overflow-hidden rounded-2xl border border-line">
            <VenueScene ref={scene} venueType={ev.venueType} guests={ev.guests} palette={ev.palette} layout={L} autoRotate={rotate} />
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-canvas/80 px-2.5 py-1 text-xs text-muted backdrop-blur">
              {tables} tables · {tables * seats} seats · {ev.venueType}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className="btn-ghost py-2" onClick={capture}>
              <Camera className="h-4 w-4" /> Capture view for client
            </button>
            <label className="ml-1 flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={rotate} onChange={(e) => setRotate(e.target.checked)} className="accent-[#c27650]" /> Auto-rotate
            </label>
          </div>
          {ev.shots.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {ev.shots.map((s, i) => (
                <div key={i} className="group relative h-20 w-28 overflow-hidden rounded-lg border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s} alt={`View ${i + 1}`} className="h-full w-full object-cover" />
                  <div className="absolute inset-0 hidden items-center justify-center gap-2 bg-black/55 group-hover:flex">
                    <a href={s} download={`${slugify(ev.couple)}-view-${i + 1}.jpg`} className="text-[11px] font-semibold text-white">
                      Save
                    </a>
                    <button className="text-[11px] font-semibold text-white" onClick={() => update({ shots: ev.shots.filter((_, j) => j !== i) })}>
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4 rounded-2xl border border-line bg-canvas p-4">
          <Control label="Focal point">
            <Segmented
              value={L.focal}
              onChange={(v) => setL({ focal: v })}
              options={[
                { v: "pelamin", label: "Pelamin" },
                { v: "arch", label: "Arch" },
                { v: "stage", label: "Stage" },
              ]}
            />
          </Control>
          <Control label="Tables">
            <Segmented
              value={L.tableShape}
              onChange={(v) => setL({ tableShape: v })}
              options={[
                { v: "round", label: "Round ×10" },
                { v: "long", label: "Long ×12" },
              ]}
            />
          </Control>
          <Control label="Florals">
            <Segmented
              value={L.florals}
              onChange={(v) => setL({ florals: v })}
              options={[
                { v: "light", label: "Light" },
                { v: "lush", label: "Lush" },
              ]}
            />
          </Control>
          <Control label="Lighting">
            <Segmented
              value={L.lighting}
              onChange={(v) => setL({ lighting: v })}
              options={[
                { v: "warm", label: "Warm" },
                { v: "fairy", label: "Fairy" },
                { v: "candle", label: "Candle" },
              ]}
            />
          </Control>
          <label className="flex items-center justify-between text-sm">
            <span className="font-semibold">Aisle</span>
            <input type="checkbox" checked={L.aisle} onChange={(e) => setL({ aisle: e.target.checked })} className="h-4 w-4 accent-[#c27650]" />
          </label>
          <div>
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold">Guests</span>
              <span className="text-muted">{ev.guests}</span>
            </div>
            <input
              type="range"
              min={20}
              max={1000}
              step={10}
              value={ev.guests}
              onChange={(e) => update({ guests: Number(e.target.value) })}
              className="mt-2 w-full accent-[#c27650]"
            />
          </div>
          <div className="border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-semibold">Colours</span>
              <span className="text-xs text-muted">updates live</span>
            </div>
            <PaletteEditor compact value={ev.palette} onChange={(p) => update({ palette: p })} />
          </div>
        </div>
      </div>

      <div className="mt-6 flex justify-end">
        <button className="btn-primary" onClick={next}>
          Continue to quote <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </Panel>
  );
}

function Control({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold">{label}</div>
      {children}
    </div>
  );
}

/* ───────────────────────── 5 · Quote & share ───────────────────────── */

const STATUS: LineStatus[] = ["Estimate", "Quoted", "Confirmed"];

function BudgetStep({ ev, items, update, sync }: Omit<StepProps, "next"> & { items: Item[]; sync: SyncState }) {
  const t = totals(ev, items);
  const setLine = (id: string, p: Partial<BudgetLine>) => update({ lines: ev.lines.map((l) => (l.id === id ? { ...l, ...p } : l)) });

  useEffect(() => {
    if (ev.lines.length === 0) update({ lines: defaultLines(ev) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const over = t.remaining !== null && t.remaining < 0;
  const seg = (v: number) => (t.total > 0 ? `${(v / Math.max(t.total, ev.budget ?? 0)) * 100}%` : "0%");

  return (
    <div className="space-y-5">
      <ItemQuotePanel ev={ev} items={items} update={update} />

      <Panel title="Budget & vendors" sub="Vendor items above count as Quoted. Other lines start from typical figures: replace each with the vendor’s quote." badge="Estimates until quoted">
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Total" value={rm(t.total)} />
          <Stat label="Client budget" value={rm(ev.budget)} />
          <Stat label={over ? "Over budget" : "Remaining"} value={rm(t.remaining === null ? null : Math.abs(t.remaining))} tone={over ? "bad" : "ok"} />
          <Stat label="Per guest" value={rm(t.perGuest)} />
        </div>

        <div className="mt-4">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-line">
            <span className="bg-sage" style={{ width: seg(t.confirmed) }} />
            <span className="bg-sage/55" style={{ width: seg(t.quoted) }} />
            <span className="bg-ink/25" style={{ width: seg(t.estimate) }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
            <Legend c="bg-sage" label={`Confirmed ${rm(t.confirmed)}`} />
            <Legend c="bg-sage/55" label={`Quoted ${rm(t.quoted)}`} />
            <Legend c="bg-ink/25" label={`Estimate ${rm(t.estimate)}`} />
            {t.usage !== null && <span className="ml-auto">{Math.round(t.usage * 100)}% of budget</span>}
          </div>
        </div>

        <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-sage-tint text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Category</th>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Vendor</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit (RM)</th>
                <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {ev.lines.map((l) => (
                <tr key={l.id} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    <input className="cell w-24" value={l.category} onChange={(e) => setLine(l.id, { category: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5">
                    <input className="cell w-44" value={l.item} placeholder="Item" onChange={(e) => setLine(l.id, { item: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5">
                    <input className="cell w-36" value={l.vendor} placeholder="Add vendor" onChange={(e) => setLine(l.id, { vendor: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input className="cell w-16 text-right" inputMode="numeric" value={l.qty} onChange={(e) => setLine(l.id, { qty: numOrNull(e.target.value) ?? 0 })} />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input className="cell w-20 text-right" inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(l.id, { unitCost: numOrNull(e.target.value) ?? 0 })} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums">{rm(l.qty * l.unitCost)}</td>
                  <td className="px-3 py-1.5">
                    <select
                      className={`cell w-28 font-semibold ${l.status === "Confirmed" ? "text-forest" : l.status === "Quoted" ? "text-ink" : "text-muted"}`}
                      value={l.status}
                      onChange={(e) => setLine(l.id, { status: e.target.value as LineStatus })}
                    >
                      {STATUS.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="pr-3">
                    <button className="text-muted hover:text-red-400" aria-label="Remove line" onClick={() => update({ lines: ev.lines.filter((x) => x.id !== l.id) })}>
                      <X className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-ghost py-2" onClick={() => update({ lines: [...ev.lines, newLine()] })}>
            <Plus className="h-4 w-4" /> Add line
          </button>
          <button className="btn-ghost py-2" onClick={() => update({ lines: defaultLines(ev) })}>
            <RotateCcw className="h-4 w-4" /> Reset to estimate
          </button>
        </div>
      </Panel>

      <SharePanel ev={ev} items={items} update={update} total={t.total} sync={sync} />
    </div>
  );
}

/** Vendor items from step 3 with their own prices. Read-only here; change quantities in the Items step. */
function ItemQuotePanel({ ev, items, update }: Omit<StepProps, "next"> & { items: Item[] }) {
  const q = itemQuote(ev, items);
  const byId = new Map(items.map((i) => [i.id, i]));
  const notFitting = ev.placements.filter((p) => {
    const it = byId.get(p.itemId);
    return it && !checkFit(it, ev.space, p).fits;
  }).length;

  return (
    <Panel title="Items from vendors" sub="Prices from each vendor’s catalogue, quantities from the Items step. Totals are worked out in sen, so they do not drift." badge={`${q.lines.length} items`}>
      {q.lines.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-sage-tint/50 p-5 text-center text-sm text-muted">No vendor items placed yet. Add them in the Items step.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-sage-tint text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Vendor</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit</th>
                <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {q.lines.map((l) => (
                <tr key={l.itemId} className="border-t border-line">
                  <td className="px-3 py-2">
                    {l.name} <span className="text-xs text-muted">({l.priceUnit === "rent" ? "rent" : "buy"})</span>
                  </td>
                  <td className="px-3 py-2 text-muted">{l.vendor}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.qty}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtSen(l.unitSen)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtSen(l.subtotalSen)}</td>
                </tr>
              ))}
              <tr className="border-t border-line">
                <td className="px-3 py-2" colSpan={4}>
                  <label className="flex items-center gap-3">
                    <span>Delivery and set-up</span>
                    <MoneyField sen={ev.deliverySen} onChange={(sen) => update({ deliverySen: sen })} label="Delivery and set-up fee in RM" />
                  </label>
                </td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtSen(q.deliverySen)}</td>
              </tr>
              <tr className="border-t border-line bg-sage-tint">
                <td className="px-3 py-2 font-semibold" colSpan={4}>
                  Items total
                </td>
                <td className="px-3 py-2 text-right text-base font-bold tabular-nums">{fmtSen(q.totalSen)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {notFitting > 0 && (
        <p className="mt-3 flex items-center gap-2 text-sm text-red-300">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {notFitting} placed {notFitting === 1 ? "item does" : "items do"} not fit the space. Fix it in the Items step before sending.
        </p>
      )}
      {q.lines.length > 0 && <p className="mt-3 text-xs text-muted">If a line in the budget below covers the same thing as an item here, remove it so it is not counted twice.</p>}
    </Panel>
  );
}

/** RM input that stores integer sen. Keeps the typed text (e.g. "80.") until the field loses focus. */
function MoneyField({ sen, onChange, label }: { sen: number; onChange: (sen: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-1 text-muted">
      RM
      <input
        aria-label={label}
        inputMode="decimal"
        className="cell w-24 border-line bg-canvas text-right text-ink"
        value={draft ?? (sen ? String(sen / 100) : "")}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = numOrNull(e.target.value);
          if (n !== null || e.target.value.trim() === "") onChange(Math.min(toSen(n ?? 0), 100_000_00));
        }}
        onBlur={() => setDraft(null)}
      />
    </span>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" | "bad" }) {
  return (
    <div className="rounded-xl bg-sage-tint px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${tone === "bad" ? "text-red-400" : ""}`}>{value}</div>
    </div>
  );
}

function Legend({ c, label }: { c: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${c}`} /> {label}
    </span>
  );
}

const SYNC_TEXT: Record<SyncState, string> = {
  off: "",
  syncing: "Saving the client page…",
  live: "Client page is up to date. Responses from the client’s phone show here within a few seconds.",
  error: "Could not reach the app server. The page only opens in this browser until it reconnects.",
  taken: "Another browser already published this link on the server. Change the page link above to publish from here.",
};

function SharePanel({ ev, items, update, total, sync }: { ev: WeddingEvent; items: Item[]; update: (p: Partial<WeddingEvent>) => void; total: number; sync: SyncState }) {
  const slug = ev.share.slug || slugify(ev.couple);
  const [origin, setOrigin] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  const url = `${origin}/e/${slug}`;
  const setShare = (p: Partial<WeddingEvent["share"]>) => update({ share: { ...ev.share, slug, ...p } });
  const taken = slugTaken(slug, ev.id);
  const notFitting = ev.placements.some((p) => {
    const it = items.find((i) => i.id === p.itemId);
    return it && !checkFit(it, ev.space, p).fits;
  });

  useEffect(() => {
    if (!ev.share.published || !origin) return;
    QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: "#121110", light: "#ece6da" } }).then(setQr, () => setQr(null));
  }, [ev.share.published, url, origin]);

  return (
    <Panel title="Share with the client" sub="A private page with the concept, the 3D layout, the items and your captured views. The couple can switch colour themes, then approve or ask for changes.">
      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="slug">
            Page link
          </label>
          <div className="flex items-center rounded-xl border border-line bg-canvas pl-3.5 text-sm focus-within:border-sage">
            <span className="text-muted">/e/</span>
            <input id="slug" className="w-full bg-transparent py-2.5 pr-3 outline-none" value={slug} onChange={(e) => setShare({ slug: slugify(e.target.value) })} />
          </div>
          {taken && <p className="mt-1 text-sm text-red-400">Another shared event already uses this link.</p>}
        </div>
        <label className="flex items-center gap-2 pb-2.5 text-sm">
          <input type="checkbox" checked={ev.share.showBudget} onChange={(e) => setShare({ showBudget: e.target.checked })} className="accent-[#c27650]" />
          Show the quote ({rm(total)}) to the client
        </label>
      </div>

      {ev.share.published ? (
        <>
          <div className="mt-5 grid gap-4 rounded-2xl border border-sage/40 bg-sage-tint p-4 sm:grid-cols-[auto_1fr]">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt="QR code" className="h-28 w-28 rounded-lg" />
            ) : (
              <div className="h-28 w-28 rounded-lg bg-card" />
            )}
            <div className="min-w-0">
              <div className="font-semibold text-forest">Client page is live</div>
              <div className="mt-1 break-all font-mono text-sm">{url}</div>
              {SYNC_TEXT[sync] && <p className={`mt-1 text-xs ${sync === "error" || sync === "taken" ? "text-red-300" : "text-muted"}`}>{SYNC_TEXT[sync]}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={`/e/${slug}`} target="_blank" className="btn-ghost py-2">
                  <ExternalLink className="h-4 w-4" /> Open page
                </a>
                <button className="btn-ghost py-2" onClick={() => navigator.clipboard?.writeText(url)}>
                  <Copy className="h-4 w-4" /> Copy link
                </button>
                <button className="btn-ghost py-2" onClick={() => setShare({ published: false })}>
                  Unpublish
                </button>
              </div>
            </div>
          </div>
          <MessagePanel ev={ev} url={url} totalSen={ev.share.showBudget ? toSen(total) : null} />
        </>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            {notFitting
              ? "Some placed items do not fit the space. You can still share, but fix them first if you can."
              : ev.shots.length === 0
                ? "Tip: capture a few views in the Layout step first. They become the cover images."
                : `${ev.shots.length} captured view(s) will be included.`}
          </p>
          <button className="btn-primary" disabled={taken || !slug} onClick={() => setShare({ published: true, publishedAt: ev.share.publishedAt ?? Date.now() })}>
            <Send className="h-4 w-4" /> Share with client
          </button>
        </div>
      )}

      {ev.feedback.length > 0 && (
        <div className="mt-5">
          <div className="text-sm font-semibold">Client responses</div>
          <div className="mt-2 space-y-2">
            {[...ev.feedback].reverse().map((f, i) => (
              <div key={i} className="flex gap-3 rounded-xl border border-line bg-canvas px-4 py-3">
                {f.decision === "approve" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
                ) : (
                  <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                )}
                <div className="min-w-0 text-sm">
                  <div className="font-semibold">
                    {f.name || "Client"} · {f.decision === "approve" ? "Approved" : "Requested changes"}
                    <span className="ml-2 font-normal text-muted">{new Date(f.at).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" })}</span>
                  </div>
                  {f.note && <p className="mt-0.5 text-ink/80">{f.note}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <MemoryNotice />
    </Panel>
  );
}

/** Shown only when the server keeps client pages in memory (no database set up). */
function MemoryNotice() {
  if (useShareStorage() !== "memory") return null;
  return (
    <p className="mt-5 text-xs text-muted">
      Demo server: the client page is kept in the app server’s memory, so it is cleared when the server restarts. Your events stay saved in this browser.
    </p>
  );
}

const STUDIO_KEY = "protodrop:studio";

/** Ready-to-send WhatsApp text in English, Bahasa Melayu or Chinese. The price always comes from the quote, never typed. */
function MessagePanel({ ev, url, totalSen }: { ev: WeddingEvent; url: string; totalSen: number | null }) {
  const [lang, setLang] = useState<Lang>("en");
  const [studio, setStudio] = useState(STUDIO);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const saved = window.localStorage.getItem(STUDIO_KEY);
    if (saved) setStudio(saved);
  }, []);
  const text = clientMessage(lang, { client: ev.couple, studio: studio.trim() || STUDIO, url, totalSen });

  return (
    <div className="mt-4 rounded-2xl border border-line bg-canvas p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle className="h-4 w-4 text-forest" /> Message to the client
        </div>
        <Segmented<Lang> value={lang} options={LANGS} onChange={setLang} />
      </div>
      <label className="label mt-3" htmlFor="studio">
        Your business name
      </label>
      <input
        id="studio"
        className="field"
        value={studio}
        maxLength={60}
        onChange={(e) => {
          setStudio(e.target.value);
          window.localStorage.setItem(STUDIO_KEY, e.target.value);
        }}
      />
      <textarea readOnly rows={5} className="field mt-3 resize-none font-mono text-xs leading-relaxed" value={text} aria-label="Message preview" />
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn-ghost py-2"
          onClick={() => {
            navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Copy className="h-4 w-4" /> {copied ? "Copied" : "Copy message"}
        </button>
        <a href={whatsappLink(text)} target="_blank" rel="noopener noreferrer" className="btn-ghost py-2">
          <MessageCircle className="h-4 w-4" /> Open WhatsApp
        </a>
      </div>
      {lang !== "en" && <p className="mt-2 text-xs text-muted">Check the wording before sending; the translation has not been reviewed by a native speaker yet.</p>}
    </div>
  );
}

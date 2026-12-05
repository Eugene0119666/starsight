"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Box, Coins, Shield } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { AssetThumb } from "@/components/AssetThumb";
import { ItemThumb } from "@/components/ItemThumb";
import { useAuth } from "@/components/AuthProvider";
import { findModel, modelObjectUrl, useAssets } from "@/lib/asset-store";
import { assetIdOf, modelRefOf, type Asset } from "@/lib/assets";
import { createEvent, useDB } from "@/lib/store";
import { fmtSen } from "@/lib/quote";
import { SAMPLE_HALL, venueModelOf } from "@/lib/venue-model";

type Category = "item" | "venue";

export default function AssetsPage() {
  const { user, credits } = useAuth();
  const library = useAssets();
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const { items, events } = useDB();
  const [category, setCategory] = useState<Category>("item");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("category") === "venue") setCategory("venue");
  }, []);
  const [error, setError] = useState("");
  const pricedModels = new Set(items.map((item) => item.modelUrl));
  const models = [...library.uploads, ...library.builtIn].filter((asset) => asset.kind === "model");
  const venueRefs = new Set([SAMPLE_HALL.url, ...events.map((event) => venueModelOf(event.space))]);
  const isVenue = (asset: Asset) => asset.venuePriceSen !== undefined || venueRefs.has(modelRefOf(asset));
  const venues = models.filter(isVenue);
  const unpricedItems = models.filter((asset) => !isVenue(asset) && !pricedModels.has(modelRefOf(asset)));
  const visibleModels = category === "venue" ? venues : unpricedItems;

  async function download(ref: string, name: string) {
    setError("");
    try {
      const id = assetIdOf(ref);
      const href = id ? await modelObjectUrl(id) : ref;
      if (!href) throw new Error("This GLB is missing from your assets.");
      const link = document.createElement("a");
      link.href = href;
      link.download = name + ".glb";
      link.click();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not download this GLB.");
    }
  }

  async function eventFromVenue(asset: Asset) {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      const ref = modelRefOf(asset);
      const { loadVenueFit, partsOf } = await import("@/lib/venue-load");
      const { loadModel } = await import("@/lib/glb");
      const { scene, box } = await loadModel(ref);
      if (!partsOf(scene).length) throw new Error("This venue has no geometry.");
      const widthCm = Math.round((box.max.x - box.min.x) * 100);
      const width = asset.builtIn && ref === SAMPLE_HALL.url ? SAMPLE_HALL.space.widthCm : Math.max(1, widthCm);
      const fit = await loadVenueFit(ref, width);
      const event = createEvent({ venueName: asset.name, space: {
        kind: "room", widthCm: width, depthCm: fit.size.lengthCm, heightCm: fit.size.heightCm, venueModel: ref, kit: null,
      } });
      router.push(`/events/${event.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create an event from this venue.");
    } finally {
      setOpening(false);
    }
  }

  const modelCell = (ref: string | null, name: string, edit: string) => ref ? (
    <button type="button" className="text-sm font-medium text-forest hover:underline" onClick={() => void download(ref, name)}>Download GLB</button>
  ) : (
    <Link href={edit} className="text-sm font-medium text-forest hover:underline">Add GLB</Link>
  );
  const modelHref = (asset: Asset) => `/assets/new?model=${encodeURIComponent(modelRefOf(asset))}`;

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Assets" }]} />
      <main className="mx-auto max-w-4xl px-6 py-8 lg:px-10">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-3xl font-bold tracking-tight">Assets</h1>
          <Link href={`/assets/new?category=${category}`} className="btn-primary">Add asset</Link>
        </div>
        <div aria-label="Asset category" role="group" className="mt-5 flex gap-2">
          {(["item", "venue"] as const).map((type) => (
            <button key={type} type="button" aria-pressed={category === type} className={category === type ? "btn-primary" : "btn-ghost"} onClick={() => setCategory(type)}>
              {type === "item" ? "Item" : "Venue"}
            </button>
          ))}
        </div>
        <section className="card mt-5 flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Coins className="h-4 w-4 text-forest" /> Your 3D generation quota
            </div>
            <p className="mt-1 text-xs text-muted">
              Available: <strong className="text-ink">{credits.available}</strong> · Reserved: <strong className="text-ink">{credits.reserved}</strong> · Used:{" "}
              <strong className="text-ink">{credits.used}</strong> (of {credits.allowance} allocated). Assets are private to your account and synced across devices.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/credits" className="btn-ghost px-3 py-2 text-xs">
              View balance & history
            </Link>
            {user.role === "admin" && (
              <Link href="/admin/hi3d" className="btn-ghost px-3 py-2 text-xs">
                <Shield className="h-3.5 w-3.5 text-forest" /> Admin Hi3D settings
              </Link>
            )}
          </div>
        </section>
        {(library.error || error) && <p role="alert" className="mt-3 text-sm text-red-400">{error || library.error}</p>}
        <div className="card mt-5 overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-line text-sm text-muted">
              <tr><th scope="col" className="px-4 py-3">Layout</th><th scope="col" className="px-4 py-3">Price</th><th scope="col" className="px-4 py-3">GLB file</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {category === "item" && items.map((item) => {
                const asset = findModel(library, item.modelUrl);
                const edit = `/assets/${item.id}`;
                return (
                  <tr key={item.id}>
                    <td className="px-4 py-3">
                      <Link href={edit} className="flex items-center gap-3 font-semibold hover:underline">
                        {asset ? <AssetThumb asset={asset} className="h-10 w-10 shrink-0" /> : item.modelUrl ? <Box className="h-5 w-5 shrink-0" /> : <ItemThumb item={item} className="h-10 w-10 shrink-0" />}
                        {item.name}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">{fmtSen(item.priceSen)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {modelCell(item.modelUrl, item.name, edit)}
                        <Link href={`${edit}?references=1`} className="text-sm text-forest hover:underline">References</Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleModels.map((asset) => (
                <tr key={asset.id}>
                  <td className="px-4 py-3">
                    {category === "item" ? (
                      <Link href={modelHref(asset)} className="flex items-center gap-3 font-semibold hover:underline"><AssetThumb asset={asset} className="h-10 w-10 shrink-0" />{asset.name}</Link>
                    ) : (
                      <div className="flex flex-wrap items-center gap-3 font-semibold">
                        <AssetThumb asset={asset} className="h-10 w-10 shrink-0" />{asset.name}
                        <button type="button" disabled={opening} className="btn-ghost text-xs" onClick={() => void eventFromVenue(asset)}>Create event</button>
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {category === "item" ? <Link href={modelHref(asset)} className="text-sm text-forest hover:underline">Set price</Link> : asset.venuePriceSen === undefined ? "—" : fmtSen(asset.venuePriceSen)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{modelCell(modelRefOf(asset), asset.name, modelHref(asset))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(category === "venue" || !items.length) && !visibleModels.length && <p className="mt-4 text-sm text-muted">{library.ready ? "No assets yet." : "Loading assets…"}</p>}
      </main>
    </>
  );
}

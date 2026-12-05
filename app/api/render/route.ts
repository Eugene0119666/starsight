import { NextResponse } from "next/server";

/**
 * AI concept / render endpoint — placeholder for M2.
 *
 * Planned contract:
 *   POST { couple, style, venueType, guests, notes, palette, layout, referenceImage? }
 *   → 200 { concept: { headline, mood, elements[] }, images?: string[] }
 *   → 501 { status: "not_configured" }  (frontend keeps using the template concept and 3D preview)
 */
export async function POST() {
  return NextResponse.json({ status: "not_configured" }, { status: 501 });
}

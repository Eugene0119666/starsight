import type { Metadata } from "next";
import { CreditsClient } from "@/components/CreditsClient";
import { requirePageUser } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Credits" };

export default async function CreditsPage() {
  await requirePageUser("/credits");
  return <CreditsClient />;
}

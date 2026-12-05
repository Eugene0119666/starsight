import { redirect } from "next/navigation";
import { isModelRef } from "@/lib/assets";

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ model?: string | string[] }> }) {
  const { model } = await searchParams;
  redirect(typeof model === "string" && isModelRef(model) ? `/assets/new?model=${encodeURIComponent(model)}` : "/assets/new");
}

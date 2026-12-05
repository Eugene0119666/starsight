import { redirect } from "next/navigation";

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/assets/${encodeURIComponent(id)}`);
}

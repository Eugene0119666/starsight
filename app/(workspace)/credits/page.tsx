import { CreditsClient } from "@/components/CreditsClient";
import { requirePageUser } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export default async function CreditsPage() {
  await requirePageUser("/credits");
  return <CreditsClient />;
}

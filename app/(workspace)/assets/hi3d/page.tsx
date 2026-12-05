import { Hi3dConnect } from "@/components/Hi3dConnect";
import { TopBar } from "@/components/TopBar";

export default function Hi3DPage() {
  return (
    <>
      <TopBar crumbs={[{ label: "Assets", href: "/assets" }, { label: "Hi3D connection" }]} />
      <main className="mx-auto max-w-4xl px-6 py-8">
        <h1 className="text-3xl font-bold tracking-tight">Hi3D connection</h1>
        <Hi3dConnect />
      </main>
    </>
  );
}

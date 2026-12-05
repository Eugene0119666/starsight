import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/LegalPage";
import { BRAND } from "@/lib/styles";

export const metadata: Metadata = { title: "Terms of service" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated="6 December 2026">
      <p>
        {BRAND} is a demo app for planning event spaces in 3D. By signing in you agree to these terms.
      </p>

      <h2>Using the app</h2>
      <ul>
        <li>Sign in with your own Google account and keep it secure.</li>
        <li>Upload only photos, videos and models you have the right to use.</li>
        <li>Do not use the app to break the law, harm others, or overload the service.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        You keep ownership of what you upload. You let {BRAND} store it and send it to the services described in the{" "}
        <Link href="/privacy" className="text-forest hover:underline">privacy policy</Link> so the app can do what you ask, such as build a venue or a 3D model.
      </p>

      <h2>Previews, not plans</h2>
      <p>
        Venues, layouts, fit checks and quotes are previews to help you talk with clients. Check real measurements, safety rules and prices
        before you rely on them.
      </p>

      <h2>Credits and access</h2>
      <p>
        3D generation uses credits that an admin grants. Admins can change credits or suspend accounts that misuse the app.
      </p>

      <h2>No warranty</h2>
      <p>
        The app is provided as it is, without warranties, and may change or stop. To the extent the law allows, {BRAND} is not liable for
        losses that come from using it.
      </p>

      <h2>Changes</h2>
      <p>If these terms change, the date at the top changes with it.</p>
    </LegalPage>
  );
}

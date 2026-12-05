import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { BRAND } from "@/lib/styles";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated="6 December 2026">
      <p>
        {BRAND} helps event planners build a 3D preview of a venue, place décor in it and share a link with their client. This page says what
        the app keeps, why, and who else sees it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>From Google sign-in: your Google account ID, email address, name and profile picture. We ask only for the basic profile scopes (openid, email, profile).</li>
        <li>What you add in the app: events, venue sizes, layouts, budgets, items, photos, frames you keep from videos, and 3D models.</li>
        <li>On a client link: the name, choice and note a guest leaves when they reply.</li>
        <li>A sign-in cookie that keeps you signed in for up to 14 days, and a short-lived cookie used only during Google sign-in.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To sign you in and keep your workspace private to your account.</li>
        <li>To build venues and 3D models when you ask: the photos you choose are sent to Anthropic&apos;s Claude API to read the room or write a model description, and to Hi3D to generate a 3D model.</li>
        <li>To show a client the event you publish on its link. Nothing is public until you publish a link, and unpublishing takes it down.</li>
      </ul>
      <p>We do not sell your data, use it for advertising, or share it with anyone other than the services named here.</p>

      <h2>Where it is stored</h2>
      <p>
        The app runs on Vercel. Account and workspace data is kept in a Neon Postgres database. Private uploads are kept in that database or in Vercel's private Blob storage, and files on a published client link in Vercel Blob storage.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>You can delete events, items and assets in the app at any time.</li>
        <li>To delete your account and everything in it, ask the team that runs this workspace, or write to the support email shown on Google&apos;s sign-in screen for {BRAND}.</li>
        <li>You can remove {BRAND}&apos;s access to your Google account at any time from your Google Account security settings.</li>
      </ul>

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes with it.</p>
    </LegalPage>
  );
}

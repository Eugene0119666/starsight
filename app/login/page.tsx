import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { isGoogleOAuthConfigured } from "@/lib/auth/google";
import { getServerSession } from "@/lib/auth/guards";
import { safeNextPath } from "@/lib/server/origin";
import { BRAND, STUDIO } from "@/lib/styles";

export const metadata: Metadata = {
  title: "Sign in",
};

const ERROR_COPY: Record<string, string> = {
  suspended: "Your account has been suspended. Contact an administrator if you believe this is a mistake.",
  unverified_email: "Your Google account email address must be verified before you can sign in.",
  cancelled: "Google sign-in was cancelled. You can try again whenever you are ready.",
  expired: "That sign-in attempt expired or was already used. Please try again.",
  invalid_state: "Could not verify the sign-in session in this browser. Please try again.",
  oauth_not_configured:
    "Google OAuth is not configured on this server yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and SESSION_SECRET in the server environment.",
  provider_error: "Google sign-in did not complete. Check your OAuth configuration and try again.",
  invalid_identity: "Google did not return a complete verified account identity.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next);
  const session = await getServerSession();
  if (session.status === "ok") {
    redirect(nextPath);
  }

  const configured = isGoogleOAuthConfigured();
  const errorMessage = params.error ? (ERROR_COPY[params.error] ?? "Sign-in failed. Please try again.") : null;
  const googleHref = nextPath !== "/" ? `/api/auth/google?next=${encodeURIComponent(nextPath)}` : "/api/auth/google";

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sage text-canvas">
            <Sparkles className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <span className="text-2xl font-bold tracking-tight text-ink">
            {BRAND}
            <span className="text-sage">.</span>
          </span>
        </div>

        <section className="card mt-6 p-7">
          <div className="text-[11px] font-semibold tracking-[0.16em] text-forest">PASSWORDLESS SIGN-IN</div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight">Sign in to {BRAND}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Sign up or sign in with your verified Google account to manage event spaces, vendor items, private 3D assets, and client links for {STUDIO}.
          </p>

          {errorMessage && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-3 text-sm text-red-200">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="mt-6">
            {configured ? (
              <a href={googleHref} className="btn-primary w-full justify-center py-3 text-sm">
                <GoogleMark />
                Continue with Google
              </a>
            ) : (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-100">
                <div className="font-semibold">Google OAuth setup required</div>
                <p className="mt-1 text-amber-100/80">
                  Configure <code className="font-mono">GOOGLE_CLIENT_ID</code>, <code className="font-mono">GOOGLE_CLIENT_SECRET</code>, and{" "}
                  <code className="font-mono">SESSION_SECRET</code> on the server, and register{" "}
                  <code className="font-mono">/api/auth/google/callback</code> as an authorized redirect URI in Google Cloud Console.
                </p>
              </div>
            )}
          </div>

          <div className="mt-6 space-y-2 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            <p className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
              <span>
                First-time Google accounts start as planners with a private synced workspace and 0 demo generation credits until an admin grants an internal budget.
              </span>
            </p>
            <p>Client proposal links under <code className="font-mono">/e/[slug]</code> remain open for guests without signing in.</p>
          </div>
        </section>
        <p className="mt-4 flex justify-center gap-4 text-xs text-muted">
          <Link href="/privacy" className="hover:underline">Privacy policy</Link>
          <Link href="/terms" className="hover:underline">Terms of service</Link>
        </p>
      </div>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.87-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l3.99-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l3.99 3.1c.95-2.85 3.6-4.96 6.73-4.96Z"
      />
    </svg>
  );
}

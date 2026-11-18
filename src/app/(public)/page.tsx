import { signInWithOAuthAction } from "@/app/auth/actions";
import { BRAND } from "@/config/brand";
import { Button } from "@/components/ui/button";

export default function LandingPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-12 text-text">
      <div className="w-full max-w-md rounded-lg border border-border bg-surface p-6">
        <div className="mb-6 flex items-center gap-2.5 font-mono text-lg font-bold text-text">
          <span aria-hidden="true" className="inline-flex items-center">
            <span className="text-accent">&gt;</span>
            <span className="animate-caret text-accent">_</span>
          </span>
          <span>{BRAND.name}</span>
        </div>

        <h1 className="mb-2 text-xl font-semibold tracking-tight text-text">{BRAND.fullName}</h1>
        <p className="mb-6 text-sm text-muted">{BRAND.tagline}</p>

        <div className="space-y-3">
          <form action={signInWithOAuthAction}>
            <input type="hidden" name="provider" value="github" />
            <Button type="submit" variant="default" size="lg" className="w-full">
              Continue with GitHub
            </Button>
          </form>

          <form action={signInWithOAuthAction}>
            <input type="hidden" name="provider" value="google" />
            <Button type="submit" variant="secondary" size="lg" className="w-full">
              Continue with Google
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}

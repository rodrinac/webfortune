import type { Metadata } from "next";
import "../style.css";

export const metadata: Metadata = {
  title: "Page not found — webfortune",
  robots: { index: false, follow: false },
};

export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body className="m-0">
        <main className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-surface bg-mantle p-8 text-center">
            <p className="font-mono text-sm text-mauve mb-2">404</p>
            <h1 className="text-2xl font-bold text-copy mb-3">Page not found</h1>
            <p className="text-subtext mb-6">
              That pasture does not exist. Head back to today&apos;s fortune.
            </p>
            <a
              href="/"
              className="inline-flex items-center justify-center rounded-md border border-overlay bg-surface px-4 py-2 font-mono text-sm text-copy hover:border-mauve"
            >
              Back home
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}

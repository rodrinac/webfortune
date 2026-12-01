import type { ReactNode } from "react";
import "../../studio.css";

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="theme-color" content="#1e1e2e" />
        <meta name="robots" content="noindex, nofollow" />
        <title>webfortune studio — private terminal &amp; daily scene publisher</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      </head>
      <body className="m-0">{children}</body>
    </html>
  );
}

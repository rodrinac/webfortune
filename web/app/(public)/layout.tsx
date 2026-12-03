import type { ReactNode } from "react";
import "../../style.css";
import { measurementId } from "../../analytics.js";

const gaId = measurementId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "");

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="theme-color" content="#1e1e2e" />
        <meta
          id="meta-description"
          name="description"
          content="One illustrated fortune a day, per language. Watch, share, and download daily animated cowsay stories."
        />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="webfortune" />
        <meta id="og-url" property="og:url" content="https://webfortune.app/" />
        <meta id="og-locale" property="og:locale" content="en_US" />
        <meta id="og-title" property="og:title" content="webfortune — daily animated fortune" />
        <meta
          id="og-description"
          property="og:description"
          content="One illustrated fortune a day, per language. Watch, share, and download daily animated cowsay stories."
        />
        <meta id="og-image" property="og:image" content="https://webfortune.app/og.png" />
        <meta
          id="og-image-secure-url"
          property="og:image:secure_url"
          content="https://webfortune.app/og.png"
        />
        <meta id="og-image-type" property="og:image:type" content="image/png" />
        <meta id="og-image-width" property="og:image:width" content="1200" />
        <meta id="og-image-height" property="og:image:height" content="1200" />
        <meta
          id="og-image-alt"
          property="og:image:alt"
          content="webfortune — a Catppuccin terminal where an ASCII cow shares a little wisdom"
        />
        <meta id="twitter-card" name="twitter:card" content="summary_large_image" />
        <meta id="twitter-title" name="twitter:title" content="webfortune — daily animated fortune" />
        <meta
          id="twitter-description"
          name="twitter:description"
          content="One illustrated fortune a day, per language. Watch, share, and download daily animated cowsay stories."
        />
        <meta id="twitter-image" name="twitter:image" content="https://webfortune.app/og.png" />
        <meta
          id="twitter-image-alt"
          name="twitter:image:alt"
          content="webfortune — a Catppuccin terminal where an ASCII cow shares a little wisdom"
        />
        <link rel="canonical" href="https://webfortune.app/" />
        <title>webfortune — daily animated fortune</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        {gaId ? (
          <>
            <script src="/gtag-bootstrap.js" />
            <script async src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} />
          </>
        ) : null}
      </head>
      <body className="m-0">{children}</body>
    </html>
  );
}

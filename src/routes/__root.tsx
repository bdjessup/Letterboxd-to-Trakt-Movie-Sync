/// <reference types="vite/client" />
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { getAppState } from "@/server/functions";
import appCss from "@/styles.css?url";

const TITLE = "Import Letterboxd to Trakt: diary, ratings and watchlist";
const DESCRIPTION =
  "Copy your Letterboxd diary, ratings and watchlist to Trakt. Rewatches included, no duplicates, nothing stored.";

export const Route = createRootRoute({
  loader: () => getAppState(),
  head: ({ loaderData }) => {
    // Built from the request origin so these follow the site to any domain.
    const url = loaderData?.origin ? new URL("/", loaderData.origin).toString() : undefined;
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
        { title: TITLE },
        { name: "description", content: DESCRIPTION },
        { name: "color-scheme", content: "light dark" },
        { property: "og:title", content: TITLE },
        { property: "og:description", content: DESCRIPTION },
        { property: "og:type", content: "website" },
        ...(url ? [{ property: "og:url", content: url }] : []),
        { name: "twitter:card", content: "summary" },
        { name: "twitter:title", content: TITLE },
        { name: "twitter:description", content: DESCRIPTION },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
        { rel: "icon", href: "/icon.svg", type: "image/svg+xml" },
        ...(url ? [{ rel: "canonical", href: url }] : []),
      ],
    };
  },
  shellComponent: RootDocument,
  component: Outlet,
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <a
          href="#main-content"
          className="sr-only fixed top-3 left-3 z-50 rounded-xl bg-surface px-4 py-3 font-medium text-ink shadow-card focus:not-sr-only"
        >
          Skip to content
        </a>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

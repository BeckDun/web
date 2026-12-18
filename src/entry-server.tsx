// Server entry used only at build time by scripts/prerender.mjs, so each page
// ships real HTML that search engines and AI crawlers can read without JS.
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import App from "./App";

export { pages, SITE_URL } from "./seo";

export function render(url: string): string {
  return renderToString(
    <StrictMode>
      <StaticRouter location={url}>
        <App />
      </StaticRouter>
    </StrictMode>,
  );
}

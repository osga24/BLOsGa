// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import icon from "astro-icon";
import pagefind from "astro-pagefind";
import { unified } from "@astrojs/markdown-remark";
import { remarkReadingTime } from "./src/utils/remark-reading-time.mjs";
import { remarkCallouts } from "./src/utils/remark-callouts.mjs";
import { remarkObsidianLinks } from "./src/utils/remark-obsidian-links.mjs";
import { remarkEmbeds } from "./src/utils/remark-embeds.mjs";

// https://astro.build/config
export default defineConfig({
  site: "https://blog.osga.dev",
  trailingSlash: "always",

  prefetch: {
    prefetchAll: true,
    defaultStrategy: "viewport",
  },

  markdown: {
    processor: unified({ remarkPlugins: [remarkReadingTime, remarkCallouts, remarkObsidianLinks, remarkEmbeds] }),
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      wrap: false,
    },
  },

  integrations: [sitemap(), icon(), pagefind()],
});

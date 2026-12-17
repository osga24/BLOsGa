import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { SITE_DESCRIPTION, SITE_TITLE } from "@consts";
import { getExcerpt, getPosts } from "@utils/posts";
import stylesheet from "@styles/feed.css?url";

export async function GET(context: APIContext) {
  const posts = await getPosts();
  const self = new URL(context.url.pathname, context.site);
  return rss({
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    site: context.site!,
    stylesheet,
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
    items: posts.map((post) => ({
      title: post.data.title,
      description: getExcerpt(post),
      pubDate: post.data.pubDate,
      categories: [...new Set([post.data.category, ...post.data.tags])].filter((v): v is string => !!v),
      link: `/posts/${post.id}/`,
    })),
    customData: `<language>zh-TW</language><atom:link href="${self}" rel="self" type="application/rss+xml"/>`,
  });
}

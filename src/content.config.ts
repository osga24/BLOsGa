import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

// Obsidian writes empty properties as null; treat them as missing.
const blank = <T extends z.ZodType>(schema: T) => z.preprocess((v) => v ?? undefined, schema);

// Every page is a folder in the vault: <slug>/index.md plus its images.
const vault = "./src/content/posts";
const folderId = ({ entry }: { entry: string }) => entry.replace(/\/index\.md$/, "");

const posts = defineCollection({
  loader: glob({ pattern: ["**/index.md", "!now/index.md"], base: vault, generateId: folderId }),
  schema: ({ image }) =>
    z
      .object({
        title: blank(z.string().default("")),
        pubDate: z.coerce.date(),
        updatedDate: blank(z.coerce.date().optional()),
        description: blank(z.string().default("")),
        heroImage: blank(image().optional()),
        tags: blank(z.array(z.string()).default([])),
        category: blank(z.string().optional()),
        draft: blank(z.boolean().default(false)),
        language: blank(z.string().optional()),
      })
      // New notes from the Obsidian template start untitled: fine for drafts, not for published posts.
      .refine((post) => post.draft || post.title.trim() !== "", {
        path: ["title"],
        message: "Published posts need a title",
      })
      .transform((post) => ({ ...post, title: post.title.trim() || "Untitled" })),
});

// The /now page (nownownow.com), kept out of the posts list.
const now = defineCollection({
  loader: glob({ pattern: "now/index.md", base: vault, generateId: folderId }),
  schema: ({ image }) =>
    z.object({
      title: blank(z.string().default("Now")),
      updatedDate: z.coerce.date(),
      description: blank(z.string().default("")),
      heroImage: blank(image().optional()),
    }),
});

export const collections = { posts, now };

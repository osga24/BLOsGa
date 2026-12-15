import path from "node:path";
import { slug } from "github-slugger";

// Obsidian's relative note links (`../netbird-selfhost/index.md#Some%20Heading`)
// → site URLs (`/posts/netbird-selfhost/#some-heading`). Heading ids use the same slugger as Astro.
const PAGES = { now: "/now/" };

function anchor(hash) {
  if (!hash || hash.startsWith("^")) return "";
  try {
    return `#${slug(decodeURIComponent(hash))}`;
  } catch {
    return `#${hash}`;
  }
}

function rewrite(url, source) {
  if (!url || /^[a-z][a-z\d+.-]*:|^\/|^\?/i.test(url)) return url;
  const [file, hash] = url.split(/#(.*)/s);
  if (!file) return anchor(hash) || url;
  if (path.posix.basename(file) !== "index.md") return url;

  let target;
  try {
    target = path.resolve(path.dirname(source), decodeURI(file));
  } catch {
    return url;
  }
  const vault = path.dirname(path.dirname(source));
  if (path.dirname(path.dirname(target)) !== vault) return url;

  const id = path.basename(path.dirname(target));
  return (PAGES[id] ?? `/posts/${id}/`) + anchor(hash);
}

export function remarkObsidianLinks() {
  return function (tree, file) {
    if (!file.path) return;
    const walk = (node) => {
      if (node.type === "link" || node.type === "definition") node.url = rewrite(node.url, file.path);
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

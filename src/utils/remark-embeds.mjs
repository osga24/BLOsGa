import lucide from "@iconify-json/lucide/icons.json" with { type: "json" };
import simpleIcons from "@iconify-json/simple-icons/icons.json" with { type: "json" };

// A line with only `![](url)` (Obsidian previews these as embeds) renders the same on the site:
// YouTube → lazy youtube-nocookie player, GitHub repo → card with stats and og:image fetched at build time.

const icon = (set, name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${set.icons[name].body}</svg>`;
const ICONS = { github: icon(simpleIcons, "github"), star: icon(lucide, "star"), fork: icon(lucide, "git-fork") };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const compact = new Intl.NumberFormat("en", { notation: "compact" });

// Obsidian puts the display size in the alt text: `![395](…)`, `![caption|400x300](…)`.
const caption = (alt = "") => alt.replace(/\|\s*\d+(x\d+)?\s*$/, "").replace(/^\d+(x\d+)?$/, "").trim();

function seconds(t) {
  if (!t) return 0;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

function parseYouTube(url) {
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  let id;
  let vertical = false;
  if (host === "youtu.be") id = url.pathname.slice(1);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const m = url.pathname.match(/^\/(embed|shorts|live)\/([^/]+)/);
    id = url.pathname === "/watch" ? url.searchParams.get("v") : m?.[2];
    vertical = m?.[1] === "shorts";
  }
  if (!/^[\w-]{11}$/.test(id ?? "")) return null;
  return { id, vertical, start: seconds(url.searchParams.get("t") ?? url.searchParams.get("start")) };
}

function parseGitHub(url) {
  if (url.hostname.replace(/^www\./, "") !== "github.com") return null;
  const m = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

function youtubeHtml({ id, vertical, start }, text) {
  const src = `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ""}`;
  return (
    `<figure class="embed${vertical ? " is-vertical" : ""}"><div class="embed-frame">` +
    `<iframe src="${src}" title="${esc(text || "YouTube 影片")}" loading="lazy" ` +
    `allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ` +
    `referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>` +
    (text ? `<figcaption>${esc(text)}</figcaption>` : "") +
    `</figure>`
  );
}

const get = (url, init) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(8000) })
    .then((res) => (res.ok ? res : null))
    .catch(() => null);

// The repo page's og:image: the owner's social preview, or GitHub's generated card.
async function ogImage({ owner, repo }) {
  const html = await (await get(`https://github.com/${owner}/${repo}`))?.text();
  const src = html?.match(/<meta property="og:image" content="([^"]+)"/)?.[1].replaceAll("&amp;", "&");
  return src ?? `https://opengraph.githubassets.com/1/${owner}/${repo}`;
}

const repos = new Map();
function fetchRepo(ref) {
  const key = `${ref.owner}/${ref.repo}`.toLowerCase();
  if (!repos.has(key)) {
    const headers = { accept: "application/vnd.github+json" };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const request = get(`https://api.github.com/repos/${ref.owner}/${ref.repo}`, { headers })
      .then((res) => res?.json())
      .catch(() => null)
      .then(async (data) => {
        if (!data) {
          repos.delete(key); // retry on the next render instead of caching a failure
          return null;
        }
        return { ...data, image: await ogImage(ref) };
      });
    repos.set(key, request);
  }
  return repos.get(key);
}

function repoHtml({ owner, repo }, href, data) {
  const meta = data
    ? [
        data.language && `<span>${esc(data.language)}</span>`,
        `<span>${ICONS.star}${compact.format(data.stargazers_count)}</span>`,
        `<span>${ICONS.fork}${compact.format(data.forks_count)}</span>`,
      ]
        .filter(Boolean)
        .join("")
    : "";
  return (
    `<a class="repo-card" href="${esc(href)}"><span class="repo-card-body">` +
    `<span class="repo-card-name">${ICONS.github}${esc(data?.full_name ?? `${owner}/${repo}`)}</span>` +
    (data?.description ? `<span class="repo-card-desc">${esc(data.description)}</span>` : "") +
    (meta ? `<span class="repo-card-meta">${meta}</span>` : "") +
    `</span>` +
    (data?.image ? `<img class="repo-card-image" src="${esc(data.image)}" alt="" loading="lazy" decoding="async">` : "") +
    `</a>`
  );
}

function target(image) {
  let url;
  try {
    url = new URL(image.url);
  } catch {
    return null;
  }
  const youtube = parseYouTube(url);
  if (youtube) return { render: async () => youtubeHtml(youtube, caption(image.alt)) };
  const github = parseGitHub(url);
  if (github) return { render: async () => repoHtml(github, image.url, await fetchRepo(github)) };
  return null;
}

const standaloneImage = (node) => {
  const kids = node.children.filter((c) => !(c.type === "text" && !c.value.trim()));
  return kids.length === 1 && kids[0].type === "image" ? kids[0] : null;
};

export function remarkEmbeds() {
  return async function (tree) {
    const jobs = [];
    const walk = (parent) => {
      parent.children?.forEach((node, i) => {
        const image = node.type === "paragraph" ? standaloneImage(node) : node.type === "image" ? node : null;
        const embed = image && target(image);
        if (!embed) return walk(node);
        if (node.type === "paragraph") {
          jobs.push(embed.render().then((value) => (parent.children[i] = { type: "html", value })));
        } else {
          // Inside a sentence an embed can't fit, so link to it instead of showing a broken image.
          parent.children[i] = { type: "link", url: image.url, children: [{ type: "text", value: caption(image.alt) || image.url }] };
        }
      });
    };
    walk(tree);
    await Promise.all(jobs);
  };
}

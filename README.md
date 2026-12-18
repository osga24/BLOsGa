# BLOsGa

> OsGa 的個人部落格 — https://blog.osga.dev

與個人網站 [osga.dev](https://osga.dev) 共用同一套設計語言：米白／墨黑／灰綠配色、JetBrains Mono、直角邊框與細分隔線。

![og-image](public/og-image.png)

## 技術

- Astro 6 · 純 CSS（無 Tailwind）· `astro-icon`（lucide / simple-icons）
- Pagefind 站內搜尋（⌘K / `/` 隨處開啟）、RSS、Sitemap
- Shiki 雙主題程式碼高亮、閱讀時間、目錄 scroll-spy、程式碼複製、圖片燈箱

## 開發

```bash
pnpm install
pnpm dev      # http://localhost:4321
pnpm build    # astro check + build + pagefind（搜尋需先 build）
```

## 寫文章

在 `src/content/posts/<slug>/index.md` 新增文章，圖片放同一個資料夾：

```yaml
---
title: 文章標題
pubDate: 2026-10-14
description: 一句話摘要
heroImage: hero.png
tags: [tag1, tag2]
category: Life
draft: false
---
```

提示框：`> [!tip] 標題`（Obsidian / GitHub callout 語法）或 `<div class="info|note|tip|success|warning|danger">…</div>`，樣式在 `src/styles/prose.css`。

### 用 Obsidian 寫

`src/content/posts` 本身就是一個 vault，設定都在 `.obsidian/`。

1. Obsidian →「開啟資料夾作為 vault」→ 選 `src/content/posts`
2. 設定 → 第三方外掛 → 開啟，安裝並啟用 **Git**（Obsidian Git），設定已預先放好：只動這個資料夾、開啟時 pull、用 rebase 同步
3. 新文章：新增資料夾 `<slug>`，裡面新增筆記 `index`，執行「範本：插入範本」選 `post`
4. 圖片直接貼上，會存在文章同一個資料夾；連到其他文章直接用 Obsidian 插入連結，網站會轉成 `/posts/<slug>/`（標題連結也會轉）
   - YouTube 影片或 GitHub repo 網址單獨一行寫成 `![](網址)`，網站會顯示成播放器或 repo 卡片（卡片資料在 build 時抓 GitHub API，可設 `GITHUB_TOKEN` 避免被限流）
5. 寫完執行「Git: Commit-and-sync」，push 到 main 就上線；`draft: true` 只會在 `pnpm dev` 出現

### Now 頁面

`/now/`（[now page](https://nownownow.com/about)）的每一則都是 vault 裡 `now/archive/<YYYY-MM-DD>/index.md`，照片放同一個資料夾。`/now/` 顯示日期最新的那一則，所有版本都列在 `/now/archive/`（依年份分組），各自的網址是 `/now/archive/<日期>/`。

- 資料夾名稱就是那則的日期，要補零，例如 `2027-03-01`
- frontmatter 只有 `title`（預設 `/NOW`）和 `description`；`description` 跟最新一則不同時，會顯示在 Archive 清單上
- 封面固定是 `now/hero.png`，只在 `/now/` 顯示

## 結構

```
src/
├── components/   HomeHeader、PostGrid、CommunityCard、Sidebar、Search、TableOfContents…
├── layouts/      BaseLayout（首頁卡片網格 / 內頁側欄）
├── pages/        /、/posts/[slug]/、/tags/、/category/、/now/、/now/archive/、/search/
├── styles/       global.css（設計 token）、prose.css（文章排版）
└── consts.ts     站名、導覽、社群連結
```

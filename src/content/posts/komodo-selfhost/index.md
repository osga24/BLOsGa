---
title: "用 Komodo 集中管理多台機器的 Docker 服務"
pubDate: 2026-12-10
heroImage: "hero.webp"
description: "機器一多，每台都要 SSH 進去跑 docker compose 太累了，改用自架 Komodo 集中管理 Compose Stacks、從 Git 自動部署，再搭配 NetBird 讓伺服器不用對外開 Port"
tags: ["Komodo", "Docker", "Self-hosted", "DevOps"]
category: "dev"
draft: false
---

# 前言

我的服務散在好幾台 PVE 的 VM 上，每台都用 Docker Compose 跑一些東西

機器少的時候還好，但數量一多，每次要更新服務就得一台一台 SSH 進去 `git pull`、`docker compose up -d`，想看哪台快爆了也只能一台一台登進去看

所以我想要一個面板，能在同一個地方看到所有機器、部署所有服務，最後選了 [Komodo](https://komo.do/)

這篇會從一台機器開始，一步一步加上多台管理、NetBird、自動部署跟監控，每一步都可以停下來先用著

# Komodo 是什麼

Komodo 是一套開源的部署管理工具，分成兩個部分：

| 元件          | 負責的事                                                        |
| ------------- | --------------------------------------------------------------- |
| **Core**      | Web UI 跟 API，所有操作都從這裡下，資料存在 MongoDB             |
| **Periphery** | 裝在每台伺服器上的小 Agent，負責實際執行部署、回報 CPU 跟記憶體 |

Core 跟每台 Periphery 之間是一條雙向的 WebSocket，所以不管機器在哪，只要連得到就能一起管

Komodo 可以有兩種用法：

- **單台**：Core 跟 Periphery 裝在同一台，只管這台機器自己的服務
- **當中心**：挑一台當 Core，其他機器各裝一個 Periphery 連回來；Core 那台本身也有 Periphery，所以連它自己底下的服務也一起管

後面的步驟就是從單台開始，一路長成管理所有機器的中心

授權是 GPL-3.0，全部功能都免費、可以自架，官方也明講伺服器數量沒有上限（寫這篇時最新版是 [v2.3.4](https://github.com/moghtech/komodo/releases)）

## 跟其他面板比一下

| 面板       | 怎麼管其他機器                         | 底層                | 自動網域 / SSL、一鍵範本          | 要注意的地方                                               |
| ---------- | -------------------------------------- | ------------------- | --------------------------------- | ---------------------------------------------------------- |
| Komodo     | Agent，可以主動連回 Core，不用開 Port  | Docker Compose      | 都沒有，要自己處理                | 全部免費、機器數量無上限                                   |
| Portainer  | Agent（9001）或 Edge Agent             | Docker、Swarm、K8s  | 有 App 範本，沒有自動 SSL         | CE 官方說不適合正式環境；BE 免費 3 個節點，告警限 BE       |
| Coolify    | 面板 SSH 進每台機器                    | Docker Compose      | 都有（Traefik / Caddy、一鍵服務） | 全部免費                                                   |
| Dokploy    | 面板 SSH 進每台機器                    | Docker Swarm        | 都有（Traefik、範本）             | SSO、稽核等企業功能要授權，進階監控限 Cloud 版             |
| Zeabur OSS | Kubernetes API                         | Kubernetes（K3s 等）| 都有（cert-manager、範本）        | 還很新（v0.3），Compose 只會一次性轉成 K8s 物件            |

用比喻來說的話：

- **Coolify、Dokploy、Zeabur OSS** 像「代租代管」：把程式碼交給它，門牌（網域）、門鎖（SSL 憑證）、裝潢範本都幫你處理好，適合只想把服務丟上去就好的人
- **Portainer** 像「Docker 的遙控器」：把一行行 docker 指令變成按鈕，看容器、開關服務都很方便
- **Komodo** 像「大樓的中控室」：每一戶怎麼裝潢你自己決定（自己寫 compose、自己架 Reverse Proxy），但所有樓層的水電、監視器都集中在同一面牆上，哪裡出狀況一眼就知道

所以我覺得 Komodo 的定位跟前面幾個不太一樣，與其說是部署平台，它更像一個大面板，打開就能快速看到每台機器、每個服務現在的狀態，哪台快滿了、哪個容器掛了一眼就知道

再加上我目前的需求，就是要管好多個已經上線的服務，每個都配置好了、環境也都不一樣，我不需要一個平台幫我從頭部署，只需要一個地方把它們全部接進來，統一看狀態、統一操作，所以最後選了 Komodo

# Step 1：先在一台機器上架起來

先挑一台機器當 Core，下載官方的 Compose 檔跟環境變數檔：

```bash
wget -P komodo https://raw.githubusercontent.com/moghtech/komodo/main/compose/mongo.compose.yaml
wget -P komodo https://raw.githubusercontent.com/moghtech/komodo/main/compose/compose.env
```

打開 `komodo/compose.env`，先改這幾個：

| 變數                                                        | 說明                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------- |
| `KOMODO_DATABASE_PASSWORD`                                  | 資料庫密碼，預設是 `admin`                              |
| `KOMODO_INIT_ADMIN_USERNAME` / `KOMODO_INIT_ADMIN_PASSWORD` | 第一次啟動建立的管理員，預設密碼是 `changeme`，一定要改 |
| `KOMODO_JWT_SECRET`                                         | 留空的話每次重啟都會隨機產生，所有人都要重新登入        |
| `TZ`                                                        | 時區，排程會用到，例如 `Asia/Taipei`                    |

啟動：

```bash
docker compose -p komodo -f komodo/mongo.compose.yaml --env-file komodo/compose.env up -d
```

打開 `http://<你的主機>:9120`，用剛剛設定的管理員帳號登入

官方的 Compose 檔裡已經包了一個 Periphery，所以登入後就會看到一台叫 `Local` 的 Server，**這台機器已經可以直接管理了**

<div class="info">機器比較舊、跑不動新版 MongoDB 的話，可以把 mongo.compose.yaml 換成 ferretdb.compose.yaml，其他步驟一樣</div>

# Step 2：部署第一個 Stack

有了 Server 之後，就可以開始放服務上去，Komodo 裡一個 Compose 專案叫做 **Stack**，有三種來源：

- 直接在 UI 裡寫 `compose.yaml`
- 用伺服器上已經有的檔案
- 從 Git Repo 拉下來

先挑最簡單的，在 UI 裡貼一份 `compose.yaml`，選 `Local` 這台 Server，按 **Deploy**，Komodo 就會幫你 `docker compose pull` 再 `up`

之後 Restart、Stop、Destroy 都是按一下就好，不用再 SSH 進去下指令

<div class="info">已經在跑的 Compose 專案也可以直接匯入，只要 Stack 名稱跟 docker compose ls 看到的專案名稱一樣就好</div>

![Komodo 的 Stacks 頁面，列出每個 Stack 的來源 Repo、跑在哪台 Server 跟目前狀態](stacks.webp)

_每個 Stack 從哪個 Repo 來、跑在哪台機器、現在是不是 RUNNING，一頁就看得到_

# Step 3：把其他機器接進來

一台用順了，接著把其他機器也加進來

v2 主推的做法是讓 Periphery **主動連回 Core**，被管理的機器不用開任何入站 Port：

1. 在 Komodo 的 **Settings → Onboarding** 建立一把 Onboarding Key，Key 只會顯示一次，記得先複製
2. 在要加入的機器上用 root 跑官方安裝腳本，會裝成 systemd 服務：

```bash
curl -sSL https://raw.githubusercontent.com/moghtech/komodo/main/scripts/setup-periphery.py \
  | python3 - \
  --core-address="https://komodo.example.com" \
  --connect-as="$(hostname)" \
  --onboarding-key="<你的 Onboarding Key>"
systemctl enable periphery
```

連上之後，Core 會用 `--connect-as` 的名稱自動建立這台 Server，狀態變成 **OK** 就能像 `Local` 一樣部署 Stack 了

![Komodo 的 Servers 頁面，Core 自己的 Local 跟新接進來的機器都顯示 OK](servers.webp)

之後要升級 Periphery，重跑一次同一個腳本就好

<div class="info">也可以反過來讓 Core 主動連 Periphery：安裝腳本不帶 --core-address，Periphery 會在 TCP 8120 等 Core 連進來；這時記得設好 PERIPHERY_ALLOWED_IPS 跟 PERIPHERY_CORE_PUBLIC_KEYS，不然任何人都能連</div>

# Step 4：不想對外開 Port？改走 NetBird

到這邊為止，Core 的 9120 還是要讓每台機器連得到，如果機器散在不同地方，就得把 9120 開到公網上

如果機器都已經加進 [NetBird](/posts/netbird-selfhost/)，就可以讓 Core 跟 Periphery 只透過 NetBird IP 溝通

## 先規劃 NetBird 群組

我會把要接上 Komodo 的機器另外開群組，跟平常自己連線用的規則分開：

| 群組           | 放哪些機器                                |
| -------------- | ----------------------------------------- |
| `admins`       | 自己平常用的電腦，例如筆電               |
| `komodo-core`  | 跑 Komodo Core 的那台                     |
| `komodo-nodes` | 所有要被 Komodo 管的機器（裝了 Periphery） |

接著只開兩條單向的 Policy：

| Policy        | 方向                         | Port     | 用途                          |
| ------------- | ---------------------------- | -------- | ----------------------------- |
| `komodo-agent` | `komodo-nodes → komodo-core` | TCP 9120 | Periphery 連回 Core           |
| `komodo-ui`   | `admins → komodo-core`       | TCP 9120 | 從自己的電腦打開 Komodo 面板 |

這樣 `komodo-nodes` 裡的機器彼此連不到，也連不到我的筆電，只碰得到 Core 的 9120；就算其中一台出事，影響範圍也很小

NetBird 的群組比較像標籤，一台機器可以同時在好幾個群組裡，所以原本 `admins → servers` 這類自己 SSH 用的規則照舊，不會互相影響

新機器要加入的話，建一把 **Auto-assigned groups** 設成 `komodo-nodes` 的 Setup Key，`netbird up` 之後就會自動進到群組裡

![NetBird 群組規劃：komodo-nodes 只能連到 komodo-core 的 9120，admins 可以開面板，其他方向都沒有 Policy，公網也連不到 9120](netbird-groups.webp)

## 再把 Komodo 改走 NetBird

以 Core 的 NetBird IP 是 `100.64.0.1` 為例：

1. **Core**：把 Compose 檔裡的 `9120:9120` 改成 `100.64.0.1:9120:9120`，只綁在 NetBird 的 IP 上
2. **Periphery**：安裝時改用 `--core-address="http://100.64.0.1:9120"`

這樣 9120 就從公網上消失了，只有 NetBird 裡被 Policy 放行的機器連得到

<div class="info">只填 IP 的時候 Komodo 會用沒有 TLS 的 ws:// 連線，不過流量本來就在 WireGuard 裡加密；另外 Docker 開的 Port 不受 UFW 管，所以要直接綁在 NetBird IP 上才擋得住公網</div>

# Step 5：push 就自動部署

機器都接上了，下一步是連部署都不用自己按

把 Stack 的來源改成 Git Repo，再設定 Webhook，push 之後就會自動重新部署

先在 `compose.env` 補上這兩個，重啟 Core：

- `KOMODO_HOST`：Komodo 的網址，Webhook 網址會用它產生
- `KOMODO_WEBHOOK_SECRET`：Webhook 用的密鑰

Stack 的 Webhook 網址長這樣：

```text
https://komodo.example.com/listener/github/stack/<Stack 名稱或 ID>/deploy
```

到 GitHub Repo 的 Webhook 設定：

- **Payload URL**：上面的網址
- **Content type**：`application/json`
- **Secret**：`KOMODO_WEBHOOK_SECRET` 的值
- **事件**：Push events

只有 push 到 Stack 設定的那個分支才會觸發，而且預設只有內容真的有變才會重新部署；GitLab、Gitea 也都支援

<div class="info">上一步把 Core 藏進 NetBird 之後，GitHub 的 Webhook 就打不進來了；可以設 KOMODO_WEBHOOK_BASE_URL，只把 /listener 這條路徑透過公開的 Reverse Proxy 放出去</div>

# Step 6：一眼看完所有機器

最後，既然所有機器都在 Komodo 裡了，順便把監控也交給它

每台 Server 的頁面都看得到即時的 CPU、記憶體、硬碟、網路，還有每個容器的狀態跟資源用量，v2.3.0 之後也多了一個 **Stats** 頁面，可以一次看所有機器的圖表

預設 CPU 超過 90%、記憶體或硬碟超過 75% 就會發警告，再加一個 **Alerter**，就能把通知送到 Discord、Slack、ntfy 或 Pushover，不用再一台一台登進去看

我自己是接 Discord，在 Alerter 頁面按測試，頻道就會收到這樣的訊息，之後機器有狀況也會送到這裡

![Komodo Alerter 送到 Discord 的測試訊息](alerter.webp)

# 參考資料

- [Komodo 官方文件](https://komo.do/docs/intro)
- [Connect Servers](https://komo.do/docs/setup/connect-servers)
- [Webhooks](https://komo.do/docs/automate/webhooks)
- [Komodo GitHub](https://github.com/moghtech/komodo)

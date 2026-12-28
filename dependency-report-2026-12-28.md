# 相依套件更新檢查報告

- 掃描時間：2026-12-28 21:31 UTC（排程任務 "Dependency update check"）
- 儲存庫：`AdamChang/my-collection`（本 session 只連接這一個 repo）
- 掃描基準 commit：`66c6e94`
- 結論：**有 2 個 High 等級的 .NET 安全性更新需要處理**；npm 有 24 個弱點但**全部是 dev-only**，不在正式環境 bundle 內。

---

## 掃描方式與限制

| 項目 | 說明 |
| --- | --- |
| .NET | 此容器**沒有安裝 dotnet SDK**，無法執行 `dotnet list package --vulnerable`。改以 nuspec metadata 自行展開相依圖（181 個套件，含 transitive），再比對 NuGet 官方弱點索引 `api.nuget.org/v3/vulnerabilities`（與 `dotnet list package --vulnerable` 同一份資料，快照 2026-12-24）。 |
| npm | `npm audit --package-lock-only` + `npm outdated --package-lock-only`（`web/` 未安裝 node_modules，以 `package-lock.json` 為準）。 |
| 版本解析 | 採 NuGet 的 lowest-applicable-version 規則近似，**未實作 .NET 10 的 package pruning**，所以框架內建套件可能出現偽陽性（見下方 S3）。 |
| Changelog | 已逐一驗證 peer dependency / 版本相容範圍；但**未逐套件通讀 changelog**，下方「破壞性變更」只列可由 metadata 確認或已知的重大項目。 |
| 未驗證 | GitHub Actions action 版本（`api.github.com` 在本環境被 proxy 擋下）、`mongodb-database-tools` 100.17.0 是否有新版。 |

---

## 一、安全性更新（依嚴重度排序）

### 🔴 S1 — .NET / High × 2：`System.Text.Json`、`Microsoft.Bcl.Cryptography`（可修，建議本週處理）

兩個弱點都來自 Microsoft 2026-12-08 servicing release，皆為 DoS，CVSS 3.1 = 7.5，修補版本為 **10.0.16**。

| CVE | GHSA | CWE | 影響 | 受影響版本 | 修補版本 |
| --- | --- | --- | --- | --- | --- |
| CVE-2026-128145 | GHSA-jhxf-6qff-p2jg | CWE-407 低效演算法複雜度 | 驗證特製 JSON／CBOR 會耗盡 CPU，未驗證攻擊者即可造成 DoS | `System.Text.Json` / `Microsoft.Bcl.Cryptography` / `System.Formats.Cbor` `[10.0.0, 10.0.15]` | 10.0.16 |
| CVE-2026-136570 | GHSA-mr7c-36pq-2g89 | CWE-770 資源配置無上限 | `System.Text.Json` 無上限快取 JSON property name，記憶體耗盡造成 DoS | `System.Text.Json` `[10.0.0, 10.0.15]` | 10.0.16 |

本專案命中的 transitive 路徑：

```
System.Text.Json 10.0.15
  └─ Microsoft.AspNetCore.Mvc.Testing 10.0.15 > Microsoft.Extensions.DependencyModel 10.0.15

Microsoft.Bcl.Cryptography 10.0.2
  ├─ Microsoft.AspNetCore.Authentication.JwtBearer 10.0.15
  │    > Microsoft.IdentityModel.Protocols.OpenIdConnect 8.19.2 > ... > Microsoft.IdentityModel.Tokens 8.19.2
  └─ System.IdentityModel.Tokens.Jwt 8.23.0
       > Microsoft.IdentityModel.JsonWebTokens 8.23.0 > Microsoft.IdentityModel.Tokens 8.23.0
```

`Microsoft.Bcl.Cryptography` 這條特別要注意：它**不在 shared framework 裡**，是真正會被複製到輸出目錄的套件，單純重建 image 不會修掉它，必須升版 `Microsoft.IdentityModel.*` 這條線。

#### 修補方式（已實際驗證）

改這 4 個直接參考：

| 檔案 | 套件 | 現行 | 建議 | 類型 |
| --- | --- | --- | --- | --- |
| `src/MyCollection.Api/MyCollection.Api.csproj` | `Microsoft.AspNetCore.Authentication.JwtBearer` | 10.0.15 | **10.0.16** | patch |
| `src/MyCollection.Api/MyCollection.Api.csproj` | `Microsoft.AspNetCore.OpenApi` | 10.0.15 | **10.0.16** | patch |
| `src/MyCollection.Infrastructure/...csproj` | `System.IdentityModel.Tokens.Jwt` | 8.23.0 | **8.26.0** | minor |
| `tests/MyCollection.Tests/...csproj` | `Microsoft.AspNetCore.Mvc.Testing` | 10.0.15 | **10.0.16** | patch |

`System.IdentityModel.Tokens.Jwt` 8.26.0 已把 `Microsoft.Bcl.Cryptography` 拉到 10.0.16（8.23.0 是 10.0.2），這是關鍵。

**我用這組版本重跑了一次相依圖掃描，兩個 High 都消失（唯一殘留見 S3）。**

同時要做的：**重建並重新部署 API image**。`src/MyCollection.Api/Dockerfile` 用的是浮動 tag `mcr.microsoft.com/dotnet/aspnet:10.0`，shared framework 內的 `System.Text.Json` 只能靠重建 image 換到 10.0.16 runtime；GHSA 明確說明「更新機器上的 runtime 或 SDK 不會修好已發佈的應用程式」。

#### 關於 `Microsoft.OpenApi` 的釘選（csproj 註解仍然正確）

`MyCollection.Api.csproj` 裡為了避開 GHSA-v5pm-xwqc-g5wc 而釘住 `Microsoft.OpenApi` 2.13.0 的註解**仍然有效，不需要改**：

- `Microsoft.AspNetCore.OpenApi` **10.0.16** 的相依條件仍是 `[2.13.0, 3.0.0)`，下限沒有變，升到 10.0.16 不會觸發 NU1605。
- GHSA-v5pm-xwqc-g5wc 影響範圍是 `[2.0.0-preview.11, 2.7.4]` 與 `[3.0.0, 3.5.3]`，2.13.0 本來就安全。
- 可選：順手升 `Microsoft.OpenApi` → **2.13.1**（patch，仍在 `[2.13.0, 3.0.0)` 內）。3.x 線雖然已修補（最新 3.11.1 > 3.5.3），但 AspNetCore.OpenApi 10.x 不允許 3.x，**維持 2.x 不動**。

---

### 🟠 S2 — web / npm：3 Critical + 8 High + 12 Moderate + 1 Low，**但全部是 dev-only**

`npm audit` 摘要：`critical: 3, high: 8, moderate: 12, low: 1, total: 24`。

**重要緩解事實：逐一比對 `package-lock.json` 後，24 個有弱點的套件全部標記 `"dev": true`。** `web/Dockerfile` 是多階段建置，正式環境只有 nginx 服務 `dist/web/browser` 的靜態檔，這些套件**不會進入正式環境**。實際暴露面只有開發者機器與 CI build container。

| 嚴重度 | 套件 | 鎖定版本 | 問題 | 實際風險評估 |
| --- | --- | --- | --- | --- |
| Critical | `vite` | 7.3.7 | 對網路開放的 dev server 可遠端執行程式碼（影響 7.0.0–7.3.7） | 只有在 `ng serve` 綁到非 loopback 介面時才可觸及。`npm start` 預設綁 localhost，風險有限但應修。 |
| Critical | `cross-spawn` | 7.0.6 | Windows 上的指令／參數注入（3 則 advisory） | 本專案開發與 CI 都在 Linux，實務影響低。 |
| Critical | `@angular/build` | 20.3.43（直接相依） | 上述 vite + beasties + semver 的匯總節點 | 同上。 |
| High | `tar` | 7.5.23 | 大量 symlink 逃逸與 DoS advisory（約 23 則） | 僅 npm 安裝流程使用。 |
| High | `beasties` | 0.3.5 | 經 `htmlparser2` → `domutils` / `css-select` / `css-what` 的 call-stack 溢位與 quadratic DoS | 只在建置時做 critical CSS inlining，輸入是自家 HTML。 |
| High | `ws` / `engine.io` / `socket.io-adapter` | 8.21.3 / 6.6.11 | 記憶體耗盡與 unhandled upgrade error DoS | 只在 dev server 的 HMR／karma 連線。 |
| Moderate | `@angular/cli` 20.3.43（直接） | — | 連帶 `pacote` / `npm-packlist` / `ignore-walk` / `minimatch` / `semver` / `glob` / `sigstore` / `tuf-js` 群組（ReDoS、globparts amplification 等） | 建置工具鏈。 |
| Low | `hono` | — | AWS Lambda adapter 的 Host header path confusion | 本專案不用 Lambda，無關。 |

#### 修補可行性：**Angular 20.x 線沒有修補版**

| Angular 版本 | 發佈日 | `vite` | `beasties` | 狀態 |
| --- | --- | --- | --- | --- |
| `@angular/build` **20.3.43** | 2026-11-12 | 7.3.7 ❌ | 0.3.5 ❌ | 已是 20.x 最新版，修補**未 backport** |
| `@angular/build` **21.2.34** | 2026-12-17 | 7.3.8 ✅ | 0.4.1 ❌（弱點範圍 0.0.26–0.4.3） | Critical 解除，High 殘留 |
| `@angular/build` **22.3.2** | 2026-12-16 | 8.3.8 ✅ | 0.5.5 ✅ | 整條鏈清乾淨 |

`npm audit` 給的 `fixAvailable` 也指向 `@angular/build` 22.3.2 / `@angular/cli` 22.3.2，且 `isSemVerMajor: true`——也就是 **`npm audit fix`（不加 `--force`）修不了任何一項**。

建議：**排一次 Angular 20 → 21 → 22 的升級**（官方建議逐個 major 走 `ng update`）。若要先止血，升到 21 就能解掉 3 個 Critical；要全清則需要到 22。考量這些都是 dev-only，**建議排進下一個開發週期，不必當作緊急事件處理**。

---

### 🟡 S3 — 偽陽性（說明用，不需處理）

我的掃描回報 `System.Text.RegularExpressions 4.3.0`（High，GHSA-cmhx-cq75-c4mj / CVE-2019-0820 ReDoS）。**這極可能是偽陽性**：它的所有路徑都經由 `NETStandard.Library 1.6.x` 這個 meta-package（來自 `Newtonsoft.Json`、`xunit.assert`、`System.ComponentModel.Annotations` 等 netstandard 相依），而 .NET 10 專案預設啟用 NuGet package pruning（`RestoreEnablePackagePruning` 對 net10.0 預設為 true），框架內建的套件不會被下載、也不會被 audit 回報。我的解析器沒有實作 pruning，所以才會列出來。真的要確認，在有 SDK 的機器上跑一次 `dotnet list package --vulnerable --include-transitive` 即可。

---

## 二、非安全性的過期相依

### .NET（NuGet）

⚠️ 重要前提：專案 `TargetFramework` 是 **net10.0**。`Microsoft.AspNetCore.*` / `Microsoft.Extensions.*` 的「最新版」11.0.1 / 11.1.0 屬於 .NET 11，**需要改 TFM 才能用**，不應視為可直接套用的更新。下表的「同 major 最新」才是現在能動的版本。另外 .NET 8 / 9 已於 2026-11-10 結束支援，net10.0 目前狀態良好。

| 套件 | 現行 | 同 major 最新 | 全域最新 | 類型 | 備註 |
| --- | --- | --- | --- | --- | --- |
| `Microsoft.AspNetCore.Authentication.JwtBearer` | 10.0.15 | **10.0.16** | 11.0.1 | patch | 🔴 安全性，見 S1 |
| `Microsoft.AspNetCore.OpenApi` | 10.0.15 | **10.0.16** | 11.0.1 | patch | 🔴 安全性，見 S1 |
| `Microsoft.AspNetCore.Mvc.Testing` | 10.0.15 | **10.0.16** | 11.0.1 | patch | 🔴 安全性，見 S1 |
| `System.IdentityModel.Tokens.Jwt` | 8.23.0 | **8.26.0** | 8.26.0 | minor | 🔴 安全性，見 S1 |
| `Microsoft.OpenApi` | 2.13.0 | 2.13.1 | 3.11.1 | patch | 3.x 被 AspNetCore.OpenApi 擋住，維持 2.x |
| `MongoDB.Driver` / `MongoDB.Bson` | 3.12.0 | 3.14.2 | 3.14.2 | minor | 兩者須同版 |
| `FluentValidation`（含 DI ext） | 12.1.1 | 12.2.0 | 12.2.0 | minor | |
| `MediatR` | 14.2.0 | 14.3.0 | 15.0.0 | minor | 15.0.0 為 major，升級前留意 MediatR 的商業授權條款 |
| `AngleSharp` | 1.8.2 | 1.11.4 | 1.11.4 | minor | 落後 3 個 minor |
| `Google.Apis.Auth` | 1.76.0 | 1.80.0 | 1.80.0 | minor | |
| `Google.Cloud.Storage.V1` | 4.15.0 | 4.16.0 | 5.1.0 | minor | 5.x 為 major |
| `Google.Cloud.Tasks.V2` | 3.6.0 | 3.7.0 | 3.7.0 | minor | |
| `Microsoft.Extensions.Http.Resilience` | 10.10.0 | 10.11.1 | 11.1.0 | minor | 11.x 需 net11.0 |
| `Microsoft.Extensions.TimeProvider.Testing` | 10.10.0 | 10.11.1 | 11.1.0 | minor | 同上 |
| `FluentAssertions` | 8.11.0 | 8.12.1 | 8.12.1 | minor | |
| `Moq` | 4.20.72 | 4.21.0 | 4.21.0 | minor | |
| `Testcontainers.MongoDb` | 4.15.0 | 4.17.0 | 4.17.0 | minor | |
| `Microsoft.NET.Test.Sdk` | 17.14.1 | 17.14.2 | 18.13.0 | patch | 18.x 為 major |
| `coverlet.collector` | 6.0.4 | — | **10.1.1** | **MAJOR** | 6.x 沒有更新版，要動就是跨 major |
| `xunit.runner.visualstudio` | 3.1.5 | 3.1.5 | **4.0.2** | **MAJOR** | 3.1.5 已是 3.x 最新 |
| `xunit` | 2.9.3 | 2.9.3 | 2.9.3 | — | 已是最新；xunit v3 是另一條 `xunit.v3` 套件線，屬於遷移而非升版 |
| `SixLabors.ImageSharp` | 3.2.1 | 3.2.1 | **4.1.4** | **MAJOR** | 3.2.1 已是 3.x 最新、且無已知弱點（`8d1d3bc` 剛升上來）。4.x 有 API 與授權變更，`Directory.Build.props` 的 `SixLaborsLicenseFile` 設定需一併檢視。**本次不建議動。** |

### web（npm）

| 套件 | 鎖定版本 | 最新 | 類型 | 備註 |
| --- | --- | --- | --- | --- |
| `@angular/common` `compiler` `core` `forms` `platform-browser` `router` | 20.3.35 | 22.3.4 | **MAJOR ×2** | 見 S2；需逐個 major `ng update` |
| `@angular/build` / `@angular/cli` | 20.3.43 | 22.3.2 | **MAJOR ×2** | 見 S2，Critical 來源 |
| `@angular/compiler-cli` | 20.3.35 | 22.3.4 | **MAJOR ×2** | 與 core 同步 |
| `zone.js` | 0.15.1 | 0.16.4 | minor | **被擋住**：Angular 20 的 peer 是 `~0.15.0`；Angular 21+ 才放寬到 `~0.15.0 \|\| ~0.16.0`。隨 Angular 升級一起做。 |
| `typescript` | 5.9.3 | 7.1.2 | **MAJOR ×2** | **不要升**。Angular 20 只支援 TS 5.9；`latest` tag 已指向 TypeScript 7（Go 重寫版）。等 Angular 升級後再依官方支援矩陣決定。 |
| `jasmine-core` | 5.9.0 | 7.1.0 | **MAJOR ×2** | 與 `@types/jasmine` 需同步 |
| `@types/jasmine` | 5.1.15 | 7.0.0 | **MAJOR ×2** | 同上 |
| `karma-jasmine-html-reporter` | 2.1.0 | 2.3.0 | minor | 低風險 |
| `rxjs` 7.8.2 / `tslib` 2.9.1 / `karma` 6.4.4 / `karma-chrome-launcher` 3.2.0 / `karma-coverage` 2.2.1 / `karma-jasmine` 5.1.0 | — | 同版 | — | ✅ 已是最新 |

### 容器與 CI（附帶觀察，非本次掃描重點）

- Dockerfile 都用浮動 tag（`dotnet/sdk:10.0`、`dotnet/aspnet:10.0`、`node:24-alpine`、`nginx:alpine`、`debian:12.15-slim`）。好處是重建就吃到 patch（S1 的 runtime 修補正是靠這點），代價是沒有 digest 釘選、建置不可重現。
- `infra/backup/Dockerfile` 釘住 `mongodb-database-tools 100.17.0`；本次**無法查證**是否有新版（`api.github.com` 被本環境的 proxy 擋下）。
- `.github/workflows/` 使用 `actions/checkout@v4`、`actions/setup-dotnet@v4`、`actions/setup-node@v4`、`actions/upload-artifact@v4`、`google-github-actions/auth@v3`、`setup-gcloud@v3`。**本次未查證最新 major**，同上原因。

---

## 三、建議的處理順序

1. **立刻**：升 S1 的 4 個 .NET 參考（3 個 patch + 1 個 minor），跑 `dotnet build` / `dotnet test`，然後重建並部署 API image（canary）。這組改動風險極低、修掉 2 個 High。
2. **本週可順手**：`Microsoft.OpenApi` → 2.13.1、`MongoDB.Driver`/`Bson` → 3.14.2、`FluentValidation` → 12.2.0、`Google.*` 的 minor、測試專案的 minor。全是同 major 內的 minor/patch。
3. **排進開發週期**：Angular 20 → 21 → 22（解掉 3 Critical + 8 High 的 dev 鏈，順帶 `zone.js` 0.16），這是本次唯一需要規劃工時的項目。
4. **暫不處理**：`SixLabors.ImageSharp` 4.x、`coverlet.collector` 10.x、`xunit.runner.visualstudio` 4.x、`Microsoft.NET.Test.Sdk` 18.x、TypeScript 7、`Microsoft.AspNetCore.*` 11.x（需改 TFM）。

> 本報告由排程任務 "Dependency update check" 於 2026-12-28 自動產生，為一次性掃描快照，處理完畢後可自行刪除。

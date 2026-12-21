# 20261118 JS-linebot

以 Node.js 與 [linebot](https://www.npmjs.com/package/linebot) 製作的 LINE 機器人。使用者選擇查詢項目並傳送位置，機器人回覆附近汽車停車場或附近公車的查詢結果。

## 功能與指令

| 使用者輸入                      | 回覆內容                                                                                       | 使用的資料                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| `查詢附近汽車停車場` → 傳送位置 | 最近 3 座停車場，含剩餘車位、總車位、收費、地址與導航按鈕                                      | 新北市路外停車場資料與即時車位     |
| `查詢附近公車` → 傳送位置       | 最近 3 個公車站牌（1 公里內），含距離、即將經過的班次數，以及前 5 班的路線、方向與剩餘到站時間 | 新北市公車站位、路線與預估到站時間 |

補充說明：

- 「查詢附近汽車停車場」與「查詢附近公車」會先請你傳送位置。舊的指令「附近停車場」「附近公車」也可以用。位置要在輸入指令後 10 分鐘內傳送，逾時或沒有先輸入指令就傳送位置時，機器人會請你先選擇查詢項目。
- 停車場沒有即時資料時，卡片會顯示「無即時資料」。
- 公車卡片的「共 N 班即將經過」是該站牌目前有效的到站班次數，不是一整天的班次數。

## 使用的公開資料

| 資料                               | 提供單位         | 資料位置                                      | 用途                                 |
| ---------------------------------- | ---------------- | --------------------------------------------- | ------------------------------------ |
| 新北市路外公共停車場資訊           | 新北市政府交通局 | 資料集 `b1464ef0-9c7c-4a6f-abf7-6bdf32847e68` | 停車場名稱、地址、車位數、收費、座標 |
| 新北市公有路外停車場即時剩餘車位數 | 新北市政府交通局 | 資料集 `e09b35a5-a738-48cc-b0f5-570b67ad9c78` | 停車場剩餘車位（約每 3 分鐘更新）    |
| 公車站位資訊                       | 新北市政府       | 資料集 `34b402a8-53d9-483d-9406-24a682c2d6dc` | 站牌位置與各路線的站位               |
| 公車路線清單                       | 新北市政府       | 資料集 `0ee4e6bf-cee6-4ec8-8fe1-71f544015127` | 路線名稱與起訖站                     |
| 公車預估到站時間                   | 新北市政府       | 資料集 `07f7ccb3-ed00-43c4-966d-08e9dab24e95` | 各站位的預估到站秒數                 |

新北市資料集的 JSON 端點格式為 `https://data.ntpc.gov.tw/api/datasets/{資料集 ID}/json`，每頁最多 1000 筆。資料來源與授權條款請依各資料集頁面的說明為準。

## 安裝與執行

### 環境需求

- Node.js 18 以上（開發時使用 Node.js v24）
- 已在 LINE Developers 建立 Messaging API 頻道

### 步驟

1. 安裝套件

   ```bash
   npm install
   ```

2. 建立 `.env`，可參考 `.env.sample`

   ```env
   CHANNEL_ID=你的 Channel ID
   CHANNEL_SECRET=你的 Channel secret
   CHANNEL_ACCESS_TOKEN=你的 Channel access token
   PORT=3000         # 選填，預設 3000
   ```

   `.env` 已列在 `.gitignore`，不要把金鑰提交到 Git。

3. 啟動

   ```bash
   npm start          # 一般啟動
   npm run dev        # 使用 nodemon，檔案變更後自動重啟
   ```

   看到「機器人啟動」代表服務已經在 `PORT` 上監聽。

### 設定 LINE Webhook

1. 到 LINE Developers Console 的 Messaging API 設定頁。
2. 將 **Webhook URL** 設為 `https://你的網址/`（機器人接收 webhook 的路徑是 `/`）。
3. 開啟「使用 Webhook」。

本機測試時，LINE 無法直接連到 `localhost`，需要用 ngrok、cloudflared 等工具提供公開的 HTTPS 網址。

### 圖文選單（Rich Menu）

圖文選單是聊天室底部常駐的圖示按鈕，使用者一進入對話就能直接點選功能。設定方式：

1. 圖片是 `richmenu/richmenu.png`（2500 × 843，左右兩格），圖示使用 [Bootstrap Icons](https://icons.getbootstrap.com/)（`car-front-fill`、`bus-front-fill`）。要改文字、圖示或顏色時，修改 `scripts/build-richmenu-image.js` 再重新產生（文字使用 Windows 內建的微軟正黑體）：

   ```bash
   npm run richmenu:image
   ```

   按鈕文字要和 `scripts/setup-richmenu.js` 一致。

2. 先預覽要送出的設定，不會呼叫 LINE API：

   ```bash
   node scripts/setup-richmenu.js --dry-run
   ```

3. 確認後建立選單並設為所有使用者的預設選單（會影響所有使用者）：

   ```bash
   node scripts/setup-richmenu.js
   ```

重新執行第 3 步會建立新的選單並設為預設，舊的選單不會自動刪除。

## 專案結構

```
.
├── index.js                 進入點：建立 bot，依訊息內容分派指令
├── commands/
│   ├── parking.js           附近汽車停車場
│   └── bus.js               附近公車站牌
├── templates/               Flex 卡片樣板（parking、bus）
├── utils/
│   ├── distance.js          經緯度距離計算（Haversine）
│   └── locationRequest.js   記錄「等待使用者傳位置」的查詢類型
├── richmenu/
│   └── richmenu.png         圖文選單圖片（2500 × 843）
├── scripts/
│   ├── build-richmenu-image.js  產生圖文選單圖片
│   └── setup-richmenu.js    建立並設定圖文選單
├── eslint.config.js         ESLint 設定
└── .prettierrc              Prettier 格式設定
```

## 開發

- 格式：Prettier（寬度 100、不加分號、使用單引號）。
- 檢查：
  ```bash
  npx prettier --check index.js commands templates utils
  npx eslint .
  ```
- 換行請使用 LF，與倉庫中的檔案一致。若 Git 設定了 `core.autocrlf=true`，`git status` 可能把檔案顯示為已修改，但 `git diff` 不會有內容差異，可以忽略。

## 注意事項

- **等待位置的狀態存放在記憶體中**：機器人重新啟動後，尚未傳位置的查詢會被清除。
- **停車場**：部分停車場沒有即時車位資料，卡片會顯示「無即時資料」。這是資料來源本身的限制。停車場座標是 TWD97 平面座標，程式會用 `proj4` 轉成經緯度。
- **公車到站時間**：資料中的負數是狀態代碼（例如未發車、不停靠、末班已過、未營運），程式不會把它當成秒數，也不會計入班次數。這些代碼的定義依臺北市的規格文件推測，新北是否完全相同尚未確認。
- **快取**：公車站位與路線資料啟動時預先載入，快取一天；到站時間快取 30 秒。第一次查詢公車時會比較慢。
- **公車資料更新期間**：到站資料約每 100 秒更新一次，更新時會先清空，再花約 30 秒補回。遇到不完整的資料時，程式會沿用 2 分鐘內的完整資料；沒有的話會等待資料補齊，最多約 40 秒，仍不完整就請使用者稍後再試。
- **資料更新**：公開資料的欄位與內容可能隨時變動，發生錯誤時請先檢查資料來源是否改版。

## 授權

`package.json` 標示授權為 ISC。

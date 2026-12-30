# 東京行程

六個人共用的行程網站：開連結就能一起編輯，不用註冊。手機優先，離線也能看和修改。

- 純靜態網頁，放在 GitHub Pages，沒有建置步驟
- 資料存在 Firebase Firestore，即時同步
- 行程代碼在網址 `#` 後面，**拿到完整連結的人都能看和編輯**，不要把完整連結或行程資料放進這個公開的 repo

## 設定

1. 在 Firebase 建立專案和 Firestore 資料庫（正式版模式）。
2. 用 `firestore.rules.example` 當範本，把 `TRIP_ID` 換成行程代碼，貼到 Firestore 的「規則」並發布。
3. 新增網頁應用程式，把 `firebaseConfig` 填進 `config.js`。
4. 在 GitHub 的 Settings → Pages 選 `main` 分支、根目錄。

## 檔案

| 檔案 | 內容 |
|---|---|
| `app.js` | 畫面和資料讀寫 |
| `logic.js` | 排序、分帳、行事曆匯出的計算 |
| `sw.js` | 離線快取 |
| `vendor/firebase.js` | 打包好的 Firebase SDK |

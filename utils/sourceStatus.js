// 各資料來源最近一次抓取成功與失敗的時間，給 GET /health 顯示：資料來源壞掉時打開網頁就看得到
// 只存在記憶體，伺服器重新啟動就清掉（重新啟動後會預先抓一次資料，很快就會有紀錄）
const sources = new Map()

// 錯誤訊息最多留這麼長（/health 是公開的網頁，只放錯誤訊息，不放回應內容）
const MAX_MESSAGE = 200

const entry = (name) => {
  if (!sources.has(name)) {
    sources.set(name, { lastSuccess: null, lastError: null, failed: false })
  }
  return sources.get(name)
}

// 先登記資料來源：還沒抓過的也列出來（顯示「還沒抓過」）
export const registerSource = (name) => {
  entry(name)
}

// failed 是最近一次（照記錄的順序）是不是失敗；同一毫秒內先成功後失敗也分得出來
export const recordSuccess = (name, at = Date.now()) => {
  Object.assign(entry(name), { lastSuccess: at, failed: false })
}

export const recordFailure = (name, error, at = Date.now()) => {
  const message = String(error?.message ?? error ?? '').slice(0, MAX_MESSAGE)
  Object.assign(entry(name), { lastError: { at, message }, failed: true })
}

// 臺灣時間，例如「2026-12-22 14:30:05」（臺灣沒有夏令時間，固定是 UTC+8）
export const taipeiTime = (at) => {
  return new Date(at + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

// 每個資料來源的狀態：
// state 是「正常」（最近一次抓取成功）、「抓不到」（最近一次失敗）、「還沒抓過」
// lastSuccess 是最近一次成功的時間；lastError 是最近一次失敗的時間與原因（沒有失敗過就沒有這個欄位）
export const sourceStatus = () => {
  return Object.fromEntries(
    [...sources].map(([name, { lastSuccess, lastError, failed }]) => {
      const state = failed ? '抓不到' : lastSuccess === null ? '還沒抓過' : '正常'
      return [
        name,
        {
          state,
          lastSuccess: lastSuccess === null ? null : taipeiTime(lastSuccess),
          ...(lastError
            ? { lastError: { at: taipeiTime(lastError.at), message: lastError.message } }
            : {}),
        },
      ]
    }),
  )
}

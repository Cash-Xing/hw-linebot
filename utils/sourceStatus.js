// 各資料來源最近一次抓取成功與失敗的時間，給 GET /health 顯示：資料來源壞掉時打開網頁就看得到
// 只存在記憶體，伺服器重新啟動就清掉（重新啟動後會預先抓一次資料，很快就會有紀錄）
const sources = new Map()

// 錯誤訊息最多留這麼長（/health 是公開的網頁，只放錯誤訊息，不放回應內容）
const MAX_MESSAGE = 200

const entry = (name) => {
  if (!sources.has(name)) {
    sources.set(name, { lastSuccess: null, lastError: null, failed: false, unchangedSince: null })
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

// 抓得到、但內容很久沒有變動（資料來源可能停止更新）：since 是內容最近一次變動的時間，恢復變動時傳 null
export const recordUnchanged = (name, since) => {
  entry(name).unchangedSince = since
}

// 臺灣時間，例如「2026-12-22 14:30:05」（臺灣沒有夏令時間，固定是 UTC+8）
export const taipeiTime = (at) => {
  return new Date(at + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

// 每個資料來源的狀態：
// state 是「正常」（最近一次抓取成功）、「抓不到」（最近一次失敗）、「還沒抓過」，
// 或「沒有更新」（抓得到，但內容很久沒變，例如新北市的剩餘車位停在同一份）
// lastSuccess 是最近一次成功的時間；lastError 是最近一次失敗的時間與原因（沒有失敗過就沒有這個欄位）
// unchangedSince 是「沒有更新」時，內容最近一次變動的時間（伺服器啟動後才開始記，最早就是啟動的時間）
const stateOf = ({ lastSuccess, failed, unchangedSince }) => {
  if (failed) return '抓不到'
  if (lastSuccess === null) return '還沒抓過'
  return unchangedSince === null ? '正常' : '沒有更新'
}
export const sourceStatus = () => {
  return Object.fromEntries(
    [...sources].map(([name, source]) => {
      const { lastSuccess, lastError, unchangedSince } = source
      return [
        name,
        {
          state: stateOf(source),
          lastSuccess: lastSuccess === null ? null : taipeiTime(lastSuccess),
          ...(unchangedSince === null ? {} : { unchangedSince: taipeiTime(unchangedSince) }),
          ...(lastError
            ? { lastError: { at: taipeiTime(lastError.at), message: lastError.message } }
            : {}),
        },
      ]
    }),
  )
}

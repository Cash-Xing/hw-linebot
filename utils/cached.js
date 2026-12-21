// 快取「抓取的結果」：同時來的查詢共用同一次抓取；過期後重新抓，失敗時下次再試
export const cached = (load, ttl) => {
  let entry = null
  return () => {
    if (!entry || Date.now() - entry.at > ttl) {
      const promise = load()
      entry = { at: Date.now(), promise }
      promise.catch(() => {
        if (entry?.promise === promise) entry = null
      })
    }
    return entry.promise
  }
}

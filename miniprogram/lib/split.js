// 金额统一按分计算。计时仅作建议值，球房实际收费时间由球友确认。
function cents(text) {
  const raw = String(text).trim()
  if (!/^\d{1,5}(\.\d{0,2})?$/.test(raw)) return null
  const [whole, fraction = ''] = raw.split('.')
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2))
}

function money(value) {
  return '¥' + Math.floor(value / 100) + '.' + ('0' + value % 100).slice(-2)
}

function calculate({ hourly, amount, minutes, people }) {
  const input = cents(amount)
  if (input === null || input <= 0 || !Number.isInteger(people) || people < 2 || people > 20) return null
  if (hourly && !/^[1-9]\d{0,3}$/.test(String(minutes))) return null
  const total = hourly ? Math.round(input * Number(minutes) / 60) : input
  if (!total) return null
  const base = Math.floor(total / people)
  const extra = total % people
  const group = (count, share) => count + (count === 1 ? ' 人付 ' : ' 人各付 ') + money(share)
  const detail = extra ? group(extra, base + 1) + '，' + group(people - extra, base) : '每人 ' + money(base)
  return { total: money(total), detail }
}

module.exports = { calculate }

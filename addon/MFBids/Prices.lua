local _, ns = ...

-- The same rules as the desktop app (src/lib/metrics.ts). tests/addon-game.test.ts compares the two.
local DEAL_DISCOUNT, FLIP_MIN_RETURN, MIN_HISTORY_DAYS = 0.2, 0.15, 4
local USUAL_DEPOSIT = 0.3 -- share of the vendor price for 24 hours, until a scan has measured it
local KEEP_DAYS = 14

local prices, revision = {}, 0

--- Goes up whenever prices change, so lists know when to work themselves out again.
function ns.priceRevision() return revision end

--- lots: a list of { price each, units, listings }, cheapest first.
function ns.summarize(lots)
  local total, listings = 0, 0
  for _, lot in ipairs(lots) do total, listings = total + lot[2], listings + lot[3] end
  local target = math.max(1, math.ceil(total * 0.15))
  local taken, spent, seen, median = 0, 0, 0, nil
  for _, lot in ipairs(lots) do
    if taken >= target or (taken > 0 and lot[1] > lots[1][1] * 1.5) then break end
    local use = math.min(lot[2], target - taken)
    taken, spent = taken + use, spent + use * lot[1]
  end
  for _, lot in ipairs(lots) do
    seen = seen + lot[2]
    if seen * 2 >= total then median = lot[1] break end
  end
  return { market = math.max(1, ns.round(spent / taken)), min = lots[1][1], median = median, quantity = total, listings = listings }
end

local function unpackDay(text)
  local day = {}
  for id, avg, points in text:gmatch("(%d+),(%d+),(%d+)") do day[tonumber(id)] = { tonumber(avg), tonumber(points) } end
  return day
end

--- Keeps a finished scan as the current prices, and adds it to the averages of its day.
function ns.savePrices(key, time, summaries, deposit)
  local house = MFBidsDB.houses[key] or { days = {} }
  MFBidsDB.houses[key] = house
  local today = math.floor(time / 86400)
  local day, items = unpackDay(house.days[today] or ""), {}
  for id, p in pairs(summaries) do
    items[#items + 1] = ("%d,%d,%d,%d,%d"):format(id, p.market, p.min, p.median, p.quantity)
    local d = day[id] or { 0, 0 }
    day[id] = { ns.round((d[1] * d[2] + p.market) / (d[2] + 1)), d[2] + 1 }
  end
  local packed = {}
  for id, d in pairs(day) do packed[#packed + 1] = ("%d,%d,%d"):format(id, d[1], d[2]) end
  house.time, house.items, house.days[today] = time, table.concat(items, ";"), table.concat(packed, ";")
  house.deposit = deposit or house.deposit
  for d in pairs(house.days) do if d <= today - KEEP_DAYS then house.days[d] = nil end end
  prices, revision = {}, revision + 1
end

local function history(house)
  local newest, sums = math.floor(house.time / 86400), {}
  for day, text in pairs(house.days) do
    for id, d in pairs(unpackDay(text)) do
      local s = sums[id] or { days = 0, sum = 0, squares = 0, week = 0, weekDays = 0 }
      sums[id] = s
      s.days, s.sum, s.squares = s.days + 1, s.sum + d[1], s.squares + d[1] * d[1]
      if day > newest - 7 then s.week, s.weekDays = s.week + d[1], s.weekDays + 1 end
    end
  end
  for _, s in pairs(sums) do
    local mean = s.sum / s.days
    if s.weekDays > 0 then s.avg7 = ns.round(s.week / s.weekDays) end
    if s.days > 1 then s.volatility = math.sqrt(math.max(0, s.squares / s.days - mean * mean)) / mean end
  end
  return sums
end

local function load(key)
  local own, app = MFBidsDB.houses[key], MFBids_AppData
  app = type(app) == "table" and app.version == 1 and app.houses[key] or nil
  if own and not own.items then own = nil end
  local data = { items = {}, deposit = app and app.deposit or own and own.deposit or USUAL_DEPOSIT }
  local fromApp = {}
  if app then
    for id, market, min, median, quantity, avg7, days, swing in app.items:gmatch("(%d+),(%d+),(%d+),(%d+),(%d+),(%d+),(%d+),(%-?%d+)") do
      avg7, swing = tonumber(avg7), tonumber(swing)
      fromApp[tonumber(id)] = {
        market = tonumber(market), min = tonumber(min), median = tonumber(median), quantity = tonumber(quantity),
        avg7 = avg7 > 0 and avg7 or nil, days = tonumber(days), volatility = swing >= 0 and swing / 1000 or nil,
      }
    end
  end
  if app and (not own or app.time >= own.time) then
    data.time, data.source, data.items = app.time, "app", fromApp
  elseif own then
    data.time, data.source = own.time, "scan"
    local past = history(own)
    for id, market, min, median, quantity in own.items:gmatch("(%d+),(%d+),(%d+),(%d+),(%d+)") do
      id = tonumber(id)
      local h, a = past[id] or { days = 0 }, fromApp[id]
      -- The app usually remembers more days than the addon does.
      if a and a.days > h.days then h = a end
      data.items[id] = { market = tonumber(market), min = tonumber(min), median = tonumber(median), quantity = tonumber(quantity), avg7 = h.avg7, days = h.days, volatility = h.volatility }
    end
  end
  return data
end

--- Prices of the auction house in use: time, source ("scan" or "app"), deposit and items. No time means no prices yet.
function ns.prices()
  local key, faction = ns.house()
  if not prices[key] then
    prices[key] = load(key)
    prices[key].cut = faction == "Neutral" and 0.15 or 0.05
    revision = revision + 1
  end
  if ns.shownHouse ~= key then ns.shownHouse, revision = key, revision + 1 end
  return prices[key]
end

function ns.depositCost(vendorSell, count, deposit)
  return deposit > 0 and math.max(1, ns.round((vendorSell or 0) * count * deposit)) or 0
end

--- Is the cheapest one a deal, and does reselling it pay?
function ns.flags(p, vendorSell, cut, deposit)
  local f = { vendorFlip = vendorSell ~= nil and vendorSell > p.min }
  if not p.avg7 or p.days < MIN_HISTORY_DAYS then return f end
  f.deal = p.min <= p.avg7 * (1 - DEAL_DISCOUNT)
  f.flipProfit = math.floor(math.min(p.avg7, p.median > 0 and p.median or p.market) * (1 - cut)) - p.min - ns.depositCost(vendorSell, 1, deposit)
  f.flip = f.deal and f.flipProfit >= p.min * FLIP_MIN_RETURN and (p.volatility or 1) <= 0.6
  return f
end

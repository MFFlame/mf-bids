local _, ns = ...

local items, order, sources, recipes, byItem
local results, resultsAt

--- The bundled catalog, unpacked the first time something needs it.
local function unpackCatalog()
  if items then return end
  items, order, sources, recipes, byItem = {}, {}, {}, {}, {}
  local text = ns.catalog
  for id, quality, sell, buy, name in text.items:gmatch("(%d+)\t(%d)\t(%d*)\t(%d*)\t([^\n]+)\n") do
    local item = { id = tonumber(id), name = name, find = name:lower(), quality = tonumber(quality), sell = tonumber(sell), buy = tonumber(buy) }
    items[item.id] = item
    order[#order + 1] = item
  end
  for id, line in text.sources:gmatch("(%d+)\t([^\n]+)\n") do
    id = tonumber(id)
    sources[id] = sources[id] or {}
    table.insert(sources[id], line)
  end
  for name, item, profession, makes, skill, wait, learn, list in text.recipes:gmatch("([^\t\n]+)\t(%d+)\t([^\t]+)\t([%d.]+)\t(%d*)\t([^\t]*)\t([^\t]*)\t([^\n]+)\n") do
    local r = { name = name, find = name:lower(), item = tonumber(item), profession = profession, makes = tonumber(makes), skill = tonumber(skill), wait = wait ~= "" and wait or nil, learn = learn ~= "" and learn or nil, reagents = {} }
    for id, count in list:gmatch("(%d+):(%d+)") do table.insert(r.reagents, { item = tonumber(id), count = tonumber(count) }) end
    recipes[#recipes + 1] = r
    byItem[r.item] = byItem[r.item] or {}
    table.insert(byItem[r.item], r)
  end
  ns.catalog = nil
end

function ns.item(id) unpackCatalog() return items[id] end
function ns.sources(id) unpackCatalog() return sources[id] or {} end
function ns.recipesFor(id) unpackCatalog() return byItem[id] or {} end

--- The cheapest way to get one: a vendor who always has it, or the auction house.
local function unitCost(item, price)
  if item.buy and (not price or item.buy <= price.market) then return item.buy, "vendor" end
  if price then return price.market, "auction house" end
end

--- What one craft costs and earns, by the same rules as the app (src/lib/craft.ts, without crafting the materials).
function ns.margin(r)
  unpackCatalog()
  local all = ns.prices()
  local item, price = items[r.item], all.items[r.item]
  local m = { recipe = r, item = item, reagents = {}, cost = 0 }
  for _, g in ipairs(r.reagents) do
    local unit, via = unitCost(items[g.item], all.items[g.item])
    local total = unit and unit * g.count
    m.cost = m.cost and total and m.cost + total or nil
    table.insert(m.reagents, { item = items[g.item], count = g.count, total = total, via = via })
  end
  local fee = ns.depositCost(item.sell, r.makes, all.deposit)
  local atHouse = price and math.floor(price.market * r.makes * (1 - all.cut)) - fee
  local atVendor = item.sell and item.sell > 0 and math.floor(item.sell * r.makes) or nil
  if atHouse and atHouse >= (atVendor or -math.huge) then
    m.earns, m.sellTo = atHouse, "auction house"
  elseif atVendor then
    m.earns, m.sellTo = atVendor, "vendor"
  end
  m.profit = m.cost and m.earns and m.earns - m.cost or nil
  local spike = price and price.avg7 and price.market > price.avg7 * 2
  m.reliable = m.sellTo == "vendor" or (price ~= nil and price.quantity >= 3 and not spike)
  return m
end

local function knows(r)
  return MFBidsChar.names[r.name] or MFBidsChar.items[r.item] or false
end
function ns.knowsAny() return next(MFBidsChar.names) ~= nil end

--- Crafts that make a profit at a price worth trusting, best first.
function ns.crafts(profession, query, onlyKnown)
  unpackCatalog()
  ns.prices()
  if resultsAt ~= ns.priceRevision() then
    results, resultsAt = {}, ns.priceRevision()
    for _, r in ipairs(recipes) do
      local m = ns.margin(r)
      if m.profit and m.profit > 0 and m.reliable then results[#results + 1] = m end
    end
    table.sort(results, function(a, b)
      if a.profit ~= b.profit then return a.profit > b.profit end
      return a.recipe.name < b.recipe.name
    end)
  end
  query = (query or ""):lower()
  local list = {}
  for _, m in ipairs(results) do
    local r = m.recipe
    if (not profession or r.profession == profession) and (query == "" or r.find:find(query, 1, true)) and (not onlyKnown or knows(r)) then list[#list + 1] = m end
  end
  return list
end

--- Items by name: what is for sale first, then names that start with the words, then A to Z.
function ns.search(query, limit)
  unpackCatalog()
  query = query:lower():match("^%s*(.-)%s*$")
  if #query < 2 then return {}, 0 end
  local forSale, found = ns.prices().items, {}
  for _, item in ipairs(order) do
    local at = item.find:find(query, 1, true)
    if at then found[#found + 1] = { item = item, price = forSale[item.id], rank = (forSale[item.id] and 0 or 2) + (at == 1 and 0 or 1) } end
  end
  table.sort(found, function(a, b)
    if a.rank ~= b.rank then return a.rank < b.rank end
    if a.item.name ~= b.item.name then return a.item.name < b.item.name end
    return a.item.id < b.item.id
  end)
  local total = #found
  for i = total, limit + 1, -1 do found[i] = nil end
  return found, total
end

-- Which recipes this character knows, read from the profession window whenever it is open.
local function learn(name, link)
  if type(name) ~= "string" then return end
  MFBidsChar.names[name] = true
  local id = type(link) == "string" and tonumber(link:match("item:(%d+)"))
  if id then MFBidsChar.items[id] = true end
end

local function readProfession()
  if C_TradeSkillUI and C_TradeSkillUI.GetAllRecipeIDs and C_TradeSkillUI.GetRecipeInfo then
    -- Someone else's window, opened from a link in chat, says nothing about you.
    if C_TradeSkillUI.IsTradeSkillLinked and C_TradeSkillUI.IsTradeSkillLinked() then return end
    if C_TradeSkillUI.IsTradeSkillGuild and C_TradeSkillUI.IsTradeSkillGuild() then return end
    for _, id in ipairs(C_TradeSkillUI.GetAllRecipeIDs() or {}) do
      local info = C_TradeSkillUI.GetRecipeInfo(id)
      if info and info.learned then learn(info.name, C_TradeSkillUI.GetRecipeItemLink and C_TradeSkillUI.GetRecipeItemLink(id)) end
    end
  elseif GetNumTradeSkills and GetTradeSkillInfo then
    if IsTradeSkillLinked and IsTradeSkillLinked() then return end
    for i = 1, GetNumTradeSkills() or 0 do
      local name, kind = GetTradeSkillInfo(i)
      if kind ~= "header" and kind ~= "subheader" then learn(name, GetTradeSkillItemLink and GetTradeSkillItemLink(i)) end
    end
  end
end
ns.on("TRADE_SKILL_SHOW", readProfession)
ns.on("TRADE_SKILL_LIST_UPDATE", readProfession)
ns.on("TRADE_SKILL_UPDATE", readProfession)

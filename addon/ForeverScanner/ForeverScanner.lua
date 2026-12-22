-- ForeverScanner: saves the whole auction house for MF Bids.
-- It asks the game for its own "replicate" list, once, when you click the button or type /fscan.
-- It never buys, bids, posts, clicks or scans by itself. The game writes the result to disk
-- when you type /reload or log out; MF Bids reads that file.

local THROTTLE = 15 * 60 -- the game answers one full scan per account every 15 minutes
local ROWS_PER_FRAME = 500
local KEEP_SCANS = 5
local REGIONS = { "US", "KR", "EU", "TW", "CN" }
-- The neutral (Blackwater) auction houses: Booty Bay, Gadgetzan and Everlook.
local NEUTRAL_MAPS = { [1434] = true, [1446] = true, [1452] = true }
local NEUTRAL_TOWNS = { ["Booty Bay"] = true, ["Gadgetzan"] = true, ["Everlook"] = true }

local frame = CreateFrame("Frame")
local button
local scan -- the scan in progress
local ahOpen = false

local function say(text)
  print("|cffe0b050ForeverScanner:|r " .. text)
end

local function label(text)
  if button then button:SetText(text) end
end

local function ruleset()
  local on = function(name)
    local rule = Enum and Enum.GameRule and Enum.GameRule[name]
    return rule ~= nil and C_GameRules ~= nil and C_GameRules.IsGameRuleActive(rule) and true or false
  end
  if on("HardcoreRuleset") then return "HC" end
  if on("PvPRuleset") then return on("RPRuleset") and "RPPvP" or "PvP" end
  return on("RPRuleset") and "RP" or "PvE"
end

local function faction()
  local map = C_Map and C_Map.GetBestMapForUnit and C_Map.GetBestMapForUnit("player")
  if (map and NEUTRAL_MAPS[map]) or NEUTRAL_TOWNS[GetSubZoneText() or ""] or NEUTRAL_TOWNS[GetZoneText() or ""] then return "Neutral" end
  return (UnitFactionGroup("player"))
end

-- What posting costs here, as a share of the vendor price for 12, 24 and 48 hours, taken from the game itself.
local function depositRates(items)
  if not (C_AuctionHouse.CalculateCommodityDeposit and C_AuctionHouse.GetItemCommodityStatus and C_Item and C_Item.GetItemInfo) then return nil end
  local commodity = Enum.ItemCommodityStatus and Enum.ItemCommodityStatus.Commodity
  local tried = 0
  for id in pairs(items) do
    local sell = select(11, C_Item.GetItemInfo(id))
    if sell and sell >= 25 and C_AuctionHouse.GetItemCommodityStatus(id) == commodity then
      local rates = {}
      for duration = 1, 3 do
        local cost = C_AuctionHouse.CalculateCommodityDeposit(id, duration, 100)
        if not cost or cost <= 0 then rates = nil break end
        rates[duration] = math.floor(cost / (sell * 100) * 10000 + 0.5) / 10000
      end
      if rates then return rates end
      tried = tried + 1
      if tried >= 20 then return nil end
    end
  end
  return nil
end

local function stop(message)
  scan = nil
  frame:SetScript("OnUpdate", nil)
  frame:UnregisterEvent("REPLICATE_ITEM_LIST_UPDATE")
  label("Scan for MF Bids")
  if message then say(message) end
end

local function finish()
  local items, count = {}, 0
  for id, prices in pairs(scan.items) do
    local parts = {}
    for price, lot in pairs(prices) do
      parts[#parts + 1] = price .. "," .. lot[1] .. "," .. lot[2] -- price each, units, listings
    end
    items[id] = table.concat(parts, ";")
    count = count + 1
  end
  if count == 0 then
    return stop("the game sent no auctions, so nothing was saved. Try again in 15 minutes.")
  end
  local ok, rates = pcall(depositRates, items)
  local scans = ForeverScannerDB.scans
  table.insert(scans, 1, {
    time = scan.time, region = scan.region, ruleset = scan.ruleset, faction = scan.faction,
    complete = true, auctions = scan.rows, deposits = ok and rates or nil, items = items,
  })
  while #scans > KEEP_SCANS do table.remove(scans) end
  stop(("saved %d items from %d auctions. Type /reload now and MF Bids gets the prices."):format(count, scan.rows))
end

local function readRows()
  local total = C_AuctionHouse.GetNumReplicateItems()
  local last = math.min(scan.index + ROWS_PER_FRAME, total)
  for i = scan.index, last - 1 do
    local _, _, units, _, _, _, _, _, _, buyout, _, _, _, _, _, _, id = C_AuctionHouse.GetReplicateItemInfo(i)
    if id and id > 0 and units and units > 0 and buyout and buyout > 0 then
      local price = math.max(1, math.floor(buyout / units + 0.5))
      local prices = scan.items[id]
      if not prices then
        prices = {}
        scan.items[id] = prices
      end
      local lot = prices[price]
      if lot then
        lot[1], lot[2] = lot[1] + units, lot[2] + 1
      else
        prices[price] = { units, 1 }
      end
    end
  end
  scan.index = last
  scan.rows = total
  if last < total then
    scan.lastRows = GetTime()
    label(("Reading %d%%"):format(math.floor(last / total * 100)))
  else
    -- The list can still grow for a moment, so wait without new rows before saving.
    if GetTime() - scan.lastRows > (total > 0 and 3 or 15) then finish() end
  end
end

local function onUpdate()
  if not scan then return end
  if scan.reading then
    readRows()
  elseif GetTime() - scan.asked > 60 then
    stop("the game did not answer. Another addon may have scanned in the last 15 minutes; try again later.")
  end
end

local function start()
  if scan then return say("a scan is already running.") end
  if not ahOpen then return say("open the auction house first.") end
  if not (C_AuctionHouse and C_AuctionHouse.ReplicateItems) then return say("this version of the game has no full scan.") end
  local wait = (ForeverScannerDB.lastAsked or 0) + THROTTLE - time()
  if wait > 0 then return say(("the game allows one full scan every 15 minutes. Ready in %d min."):format(math.ceil(wait / 60))) end
  local now = time()
  ForeverScannerDB.lastAsked = now
  scan = {
    time = now, asked = GetTime(), lastRows = GetTime(), region = REGIONS[GetCurrentRegion() or 0], ruleset = ruleset(), faction = faction(),
    items = {}, index = 0, rows = 0, reading = false,
  }
  label("Asking...")
  frame:RegisterEvent("REPLICATE_ITEM_LIST_UPDATE")
  frame:SetScript("OnUpdate", onUpdate)
  C_AuctionHouse.ReplicateItems()
  say("scanning. Keep the auction house open; this takes about a minute.")
end

local function makeButton()
  if button or not AuctionHouseFrame then return end
  button = CreateFrame("Button", "ForeverScannerButton", AuctionHouseFrame, "UIPanelButtonTemplate")
  button:SetSize(150, 22)
  button:SetPoint("BOTTOMRIGHT", AuctionHouseFrame, "TOPRIGHT", 0, 2)
  button:SetText("Scan for MF Bids")
  button:SetScript("OnClick", start)
end

frame:SetScript("OnEvent", function(_, event, name)
  if event == "ADDON_LOADED" then
    if name ~= "ForeverScanner" then return end
    if type(ForeverScannerDB) ~= "table" or ForeverScannerDB.version ~= 1 then ForeverScannerDB = { version = 1, scans = {} } end
    frame:UnregisterEvent("ADDON_LOADED")
  elseif event == "AUCTION_HOUSE_SHOW" then
    ahOpen = true
    makeButton()
  elseif event == "AUCTION_HOUSE_CLOSED" then
    ahOpen = false
    if scan then stop("the auction house was closed, so the scan was dropped.") end
  elseif event == "REPLICATE_ITEM_LIST_UPDATE" then
    if scan and not scan.reading then
      scan.reading = true
      scan.lastRows = GetTime()
    end
  end
end)
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("AUCTION_HOUSE_SHOW")
frame:RegisterEvent("AUCTION_HOUSE_CLOSED")

SLASH_FOREVERSCANNER1 = "/fscan"
SlashCmdList["FOREVERSCANNER"] = start

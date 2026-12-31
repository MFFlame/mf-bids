-- Saves the whole auction house, for the prices in the game and for the MF Bids app.
-- It asks the game for its own "replicate" list, once, when you click the button or type /fscan.
-- It never buys, bids, posts, clicks or scans by itself. The game writes the result to disk
-- when you type /reload or log out; the app reads that file.
local _, ns = ...

local THROTTLE = 15 * 60 -- the game answers one full scan per account every 15 minutes
local ROWS_PER_FRAME = 500
local ITEMS_PER_FRAME = 300
local KEEP_SCANS = 5

local frame = CreateFrame("Frame")
local scan -- the scan in progress

local function label(text)
  if ns.scanButton then ns.scanButton:SetText(text) end
end

-- What posting costs here, as a share of the vendor price for 12, 24 and 48 hours, taken from the game itself.
local function depositRates(items)
  if not (C_AuctionHouse.CalculateCommodityDeposit and C_AuctionHouse.GetItemKeyInfo and C_AuctionHouse.MakeItemKey and C_Item and C_Item.GetItemInfo) then return nil end
  local tried = 0
  for id in pairs(items) do
    local sell = select(11, C_Item.GetItemInfo(id))
    local info = sell and sell >= 25 and C_AuctionHouse.GetItemKeyInfo(C_AuctionHouse.MakeItemKey(id))
    if info and info.isCommodity then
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
  label("Scan")
  if message then ns.say(message) end
end

local function finish()
  if scan.count == 0 then
    return stop("the game sent no auctions, so nothing was saved. Try again in 15 minutes.")
  end
  local ok, rates = pcall(depositRates, scan.packed)
  rates = ok and rates or nil
  local scans = MFBidsDB.scans
  table.insert(scans, 1, {
    time = scan.time, region = scan.region, ruleset = scan.ruleset, faction = scan.faction,
    complete = true, auctions = scan.rows, deposits = rates, items = scan.packed,
  })
  while #scans > KEEP_SCANS do table.remove(scans) end
  ns.savePrices(scan.region .. "-" .. scan.ruleset .. "-" .. scan.faction, scan.time, scan.summaries, rates and rates[2])
  local count, rows = scan.count, scan.rows
  stop(("saved prices for %d items from %d auctions. They are on your tooltips now. If you use the MF Bids app, type /reload to send them there."):format(count, rows))
  if ns.refreshWindow then ns.refreshWindow() end
end

local function cheapestFirst(a, b) return a[1] < b[1] end

-- A few hundred items per frame, so the game does not freeze.
local function packItems()
  for _ = 1, ITEMS_PER_FRAME do
    local id, byPrice = next(scan.items, scan.packing)
    if not id then return finish() end
    scan.packing = id
    local lots, parts = {}, {}
    for price, lot in pairs(byPrice) do lots[#lots + 1] = { price, lot[1], lot[2] } end
    table.sort(lots, cheapestFirst)
    for i, lot in ipairs(lots) do parts[i] = lot[1] .. "," .. lot[2] .. "," .. lot[3] end -- price each, units, listings
    scan.packed[id] = table.concat(parts, ";")
    scan.summaries[id] = ns.summarize(lots)
    scan.count = scan.count + 1
  end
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
  elseif GetTime() - scan.lastRows > (total > 0 and 3 or 15) then
    -- The list can still grow for a moment, so it waits without new rows before saving.
    scan.step = "packing"
    label("Saving...")
  end
end

local function onUpdate()
  if not scan then return end
  if scan.step == "packing" then
    packItems()
  elseif scan.step == "reading" then
    readRows()
  elseif GetTime() - scan.asked > 60 then
    stop("the game did not answer. Another addon may have scanned in the last 15 minutes; try again later.")
  end
end

function ns.startScan()
  if scan then return ns.say("a scan is already running.") end
  if not ns.atAuctionHouse then return ns.say("open the auction house first.") end
  if not (C_AuctionHouse and C_AuctionHouse.ReplicateItems) then return ns.say("this version of the game has no full scan.") end
  local wait = (MFBidsDB.lastAsked or 0) + THROTTLE - time()
  if wait > 0 then return ns.say(("the game allows one full scan every 15 minutes. Ready in %d min."):format(math.ceil(wait / 60))) end
  local now = time()
  MFBidsDB.lastAsked = now
  scan = {
    time = now, asked = GetTime(), lastRows = GetTime(), region = ns.region(), ruleset = ns.ruleset(), faction = ns.factionHere(),
    items = {}, packed = {}, summaries = {}, count = 0, index = 0, rows = 0, step = "asking",
  }
  label("Asking...")
  frame:SetScript("OnUpdate", onUpdate)
  C_AuctionHouse.ReplicateItems()
  ns.say("scanning. Keep the auction house open; this takes about a minute.")
end

local function makeButtons()
  if ns.scanButton or not AuctionHouseFrame then return end
  local function button(text, width, onClick)
    local b = CreateFrame("Button", nil, AuctionHouseFrame, "UIPanelButtonTemplate")
    b:SetSize(width, 22)
    b:SetText(text)
    b:SetScript("OnClick", onClick)
    return b
  end
  ns.scanButton = button("Scan", 110, ns.startScan)
  ns.scanButton:SetPoint("BOTTOMRIGHT", AuctionHouseFrame, "TOPRIGHT", 0, 2)
  button("MF Bids", 90, function() ns.toggleWindow() end):SetPoint("RIGHT", ns.scanButton, "LEFT", -4, 0)
end

-- The game loads its auction window on first use, which can be after AUCTION_HOUSE_SHOW.
ns.on("ADDON_LOADED", function(name) if name == "Blizzard_AuctionHouseUI" then makeButtons() end end)
ns.on("AUCTION_HOUSE_SHOW", makeButtons)
ns.on("AUCTION_HOUSE_CLOSED", function()
  if scan then stop("the auction house was closed, so the scan was dropped.") end
end)
ns.on("REPLICATE_ITEM_LIST_UPDATE", function()
  if scan and scan.step == "asking" then
    scan.step = "reading"
    scan.lastRows = GetTime()
  end
end)

SLASH_MFBIDSSCAN1 = "/fscan"
SlashCmdList["MFBIDSSCAN"] = ns.startScan

local ADDON, ns = ...

-- The neutral (Blackwater) auction houses: Booty Bay, Gadgetzan and Everlook.
local NEUTRAL_MAPS = { [1434] = true, [1446] = true, [1452] = true }
local NEUTRAL_TOWNS = { ["Booty Bay"] = true, ["Gadgetzan"] = true, ["Everlook"] = true }
local REGIONS = { "US", "KR", "EU", "TW", "CN" }

ns.QUALITY = { [0] = "9d9d9d", "ffffff", "1eff00", "0070dd", "a335ee", "ff8000", "e6cc80", "00ccff" }

function ns.say(text)
  print("|cffe0b050MF Bids:|r " .. text)
end

local events = CreateFrame("Frame")
local handlers = {}
events:SetScript("OnEvent", function(_, event, ...)
  for _, fn in ipairs(handlers[event]) do fn(...) end
end)

--- Runs fn on a game event. An event this version of the game does not have is skipped.
function ns.on(event, fn)
  if not handlers[event] then
    if not pcall(events.RegisterEvent, events, event) then return end
    handlers[event] = {}
  end
  table.insert(handlers[event], fn)
end

function ns.region()
  return REGIONS[GetCurrentRegion() or 0] or "EU"
end

function ns.ruleset()
  local function active(name)
    local rule = Enum and Enum.GameRule and Enum.GameRule[name]
    return rule ~= nil and C_GameRules ~= nil and C_GameRules.IsGameRuleActive(rule) and true or false
  end
  if active("HardcoreRuleset") then return "HC" end
  if active("PvPRuleset") then return active("RPRuleset") and "RPPvP" or "PvP" end
  return active("RPRuleset") and "RP" or "PvE"
end

--- The auction house you are standing at: your faction's, or the neutral one.
function ns.factionHere()
  local map = C_Map and C_Map.GetBestMapForUnit and C_Map.GetBestMapForUnit("player")
  if (map and NEUTRAL_MAPS[map]) or NEUTRAL_TOWNS[GetSubZoneText() or ""] or NEUTRAL_TOWNS[GetZoneText() or ""] then return "Neutral" end
  return (UnitFactionGroup("player"))
end

--- Which auction house's prices to show: your faction's, except while a neutral one is open.
function ns.house()
  local faction = ns.atAuctionHouse and ns.factionHere() or UnitFactionGroup("player")
  return ns.region() .. "-" .. ns.ruleset() .. "-" .. tostring(faction), faction
end

function ns.round(n)
  return math.floor(n + 0.5)
end

local function coin(amount, metal)
  return ("%d|TInterface\\MoneyFrame\\UI-%sIcon:0:0:2:0|t"):format(amount, metal)
end

--- 12g 50s 3c with the game's coins. Copper is left out from 1 gold up, to keep it short.
function ns.money(copper)
  if not copper then return "-" end
  local sign = copper < 0 and "-" or ""
  copper = math.abs(ns.round(copper))
  local gold, silver, rest = math.floor(copper / 10000), math.floor(copper / 100) % 100, copper % 100
  local parts = {}
  if gold > 0 then parts[#parts + 1] = coin(gold, "Gold") end
  if silver > 0 then parts[#parts + 1] = coin(silver, "Silver") end
  if gold == 0 and (rest > 0 or silver == 0) then parts[#parts + 1] = coin(rest, "Copper") end
  return sign .. table.concat(parts, " ")
end

function ns.ago(seconds)
  if seconds < 3600 then return ("%d min ago"):format(math.max(1, math.floor(seconds / 60))) end
  if seconds < 86400 then return ("%d h ago"):format(math.floor(seconds / 3600)) end
  local days = math.floor(seconds / 86400)
  return days == 1 and "1 day ago" or ("%d days ago"):format(days)
end

ns.on("ADDON_LOADED", function(name)
  if name ~= ADDON then return end
  if type(MFBidsDB) ~= "table" or MFBidsDB.version ~= 1 then MFBidsDB = { version = 1, scans = {}, houses = {} } end
  if type(MFBidsChar) ~= "table" or MFBidsChar.version ~= 1 then MFBidsChar = { version = 1, names = {}, items = {} } end
end)
-- Until there are prices nothing shows on tooltips, so say where to start.
ns.on("PLAYER_LOGIN", function()
  if not ns.prices().time then ns.say("no prices yet. Open the auction house and click Scan above it. After that, the minimap button or /mfbids shows them anywhere.") end
end)
ns.on("AUCTION_HOUSE_SHOW", function() ns.atAuctionHouse = true end)
ns.on("AUCTION_HOUSE_CLOSED", function() ns.atAuctionHouse = false end)

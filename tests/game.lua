-- A stand-in for the game: just the parts of its API the addon calls. Calling anything else is an error, so typos show up.
local clock, handlers = 0, {}
said = {}
function print(t) said[#said + 1] = t end
function time() return NOW + math.floor(clock) end
function GetTime() return clock end
function GetCurrentRegion() return 3 end
function GetZoneText() return ZONE end
function GetSubZoneText() return "" end
function UnitFactionGroup() return "Horde", "Horde" end
function IsModifiedClick() return false end
Enum = { GameRule = { PvPRuleset = 1, RPRuleset = 2, HardcoreRuleset = 3 }, ItemCommodityStatus = { Commodity = 2 }, TooltipDataType = { Item = 0 } }
C_GameRules = { IsGameRuleActive = function() return false end }
C_Item = {
  GetItemInfo = function(id) return "x", "link", 1, 1, 1, "", "", 20, "", 1, id == 2589 and 100 or nil end,
  GetItemIconByID = function(id) return id end,
}
SlashCmdList, UISpecialFrames = {}, {}

local SILENT = {}
for name in ([[SetSize SetPoint SetAllPoints SetFrameStrata SetBackdrop SetBackdropColor SetBackdropBorderColor SetMovable SetClampedToScreen EnableMouse EnableMouseWheel
  RegisterForDrag StartMoving StopMovingOrSizing SetAutoFocus ClearFocus SetOrientation SetValueStep SetObeyStepOnDrag SetThumbTexture SetScrollChild SetVerticalScroll
  ClearAllPoints SetFrameLevel SetBlendMode SetAlpha SetJustifyH SetWordWrap SetSpacing SetWidth SetHeight SetTexture SetColorTexture SetOwner]]):gmatch("%S+") do SILENT[name] = function() end end

local object
local methods = {
  SetScript = function(f, k, fn) f.scripts[k] = fn end,
  HookScript = function(f, k, fn) f.scripts[k] = fn end,
  RegisterEvent = function(f, e)
    if e == "TRADE_SKILL_UPDATE" then error("unknown event") end -- the modern game has no such event
    f.events[e] = true
  end,
  SetText = function(f, t)
    f.text = t
    if f.scripts.OnTextChanged then f.scripts.OnTextChanged(f) end
  end,
  GetText = function(f) return f.text end,
  GetStringHeight = function() return 100 end,
  GetParent = function(f) return f.parent end,
  GetWidth = function() return 200 end,
  GetCenter = function() return 500, 500 end,
  GetEffectiveScale = function() return 1 end,
  CreateTexture = function(f) return object("Texture", f) end,
  CreateFontString = function(f) return object("FontString", f) end,
  Show = function(f)
    local was = f.shown
    f.shown = true
    if not was and f.scripts.OnShow then f.scripts.OnShow(f) end
  end,
  Hide = function(f) f.shown = false end,
  SetShown = function(f, on) assert(type(on) == "boolean", "SetShown needs true or false") f.shown = on end,
  IsShown = function(f) return f.shown end,
  SetEnabled = function(f, on) f.enabled = on end,
  SetChecked = function(f, on) f.checked = on end,
  GetChecked = function(f) return f.checked end,
  SetMinMaxValues = function(f, low, high) f.low, f.high = low, high end,
  SetValue = function(f, v)
    if f.value == v then return end
    f.value = v
    if f.scripts.OnValueChanged then f.scripts.OnValueChanged(f, v) end
  end,
  AddLine = function(f, t) f.lines[#f.lines + 1] = t end,
  AddDoubleLine = function(f, a, b) f.lines[#f.lines + 1] = a .. ": " .. b end,
  SetItemByID = function(f, id) hover(id) end,
}
function object(kind, parent)
  local f = { kind = kind, parent = parent, scripts = {}, events = {}, lines = {}, shown = true }
  handlers[#handlers + 1] = f
  return setmetatable(f, { __index = function(_, k)
    -- Fields the addon sets itself start in lower case, the game's functions with a capital.
    if type(k) == "string" and k:match("^%u") then return methods[k] or SILENT[k] or error("the game has no " .. k) end
  end })
end
UIParent, AuctionHouseFrame, GameTooltip, ItemRefTooltip = object("Frame"), object("Frame"), object("GameTooltip"), object("GameTooltip")
Minimap = object("Minimap")
math.atan2 = math.atan2 or math.atan -- the game's Lua is older than the tests'
function GetCursorPosition() return CURSOR[1], CURSOR[2] end
function CreateFrame(kind, name, parent)
  local f = object(kind, parent)
  if name then _G[name] = f end
  return f
end
local onItem
TooltipDataProcessor = { AddTooltipPostCall = function(_, fn) onItem = fn end }
function hover(id)
  GameTooltip.lines = {}
  onItem(GameTooltip, { id = id })
  return plain(table.concat(GameTooltip.lines, "\n"))
end

function fire(e, a)
  for _, f in ipairs(handlers) do if f.events[e] and f.scripts.OnEvent then f.scripts.OnEvent(f, e, a) end end
end
function run(seconds)
  for _ = 1, seconds * 10 do
    clock = clock + 0.1
    for _, f in ipairs(handlers) do if f.scripts.OnUpdate then f.scripts.OnUpdate(f, 0.1) end end
  end
end
function click(text)
  for _, f in ipairs(handlers) do if f.text == text and f.scripts.OnClick then return f.scripts.OnClick(f) end end
  error("no button says " .. text)
end
function clickRow(name)
  for _, f in ipairs(handlers) do if f.shown and f.name and f.scripts.OnClick and plain(f.name.text or "") == name then return f.scripts.OnClick(f) end end
  error("no line says " .. name)
end
--- Everything the window shows now, without colors and with coins as letters.
function plain(t)
  return (t:gsub("|T.-UI%-(%u)%w+Icon.-|t", function(c) return c:lower() end):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""))
end
function screen()
  local out = {}
  for _, f in ipairs(handlers) do
    local seen, up = f.text ~= nil, f
    while seen and up do seen, up = up.shown, up.parent end
    if seen and f.text ~= "" then out[#out + 1] = plain(f.text) end
  end
  return table.concat(out, "\n")
end

asked = 0
C_AuctionHouse = {
  ReplicateItems = function() asked = asked + 1 end,
  GetNumReplicateItems = function() return #rows end,
  GetReplicateItemInfo = function(i) local r = rows[i + 1] return "x", 1, r[2], 1, true, 1, "", 0, 0, r[3], 0, false, "", "", "", 0, r[1], true end,
  GetItemCommodityStatus = function(item) if type(item) ~= "table" then error("bad argument #1: expected ItemLocation") end return 2 end,
  MakeItemKey = function(id) return { itemID = id } end,
  GetItemKeyInfo = function(key) return { itemID = key.itemID, isCommodity = true } end,
  CalculateCommodityDeposit = function(_, d, n) return 100 * n * ({ 0.1, 0.2, 0.4 })[d] end,
}
C_TradeSkillUI = {
  GetAllRecipeIDs = function() return { 1, 2 } end,
  GetRecipeInfo = function(id) return ({ { name = "Bolt of Linen Cloth", learned = true }, { name = "Runecloth Bag", learned = false } })[id] end,
  GetRecipeItemLink = function(id) return id == 1 and "|Hitem:2996::|h[Bolt of Linen Cloth]|h" or nil end,
}

--- What the game writes to disk at /reload.
function saveFile(name)
  local out = {}
  local function write(v)
    if type(v) == "table" then
      out[#out + 1] = "{\n"
      for k, x in pairs(v) do
        out[#out + 1] = "[" .. (type(k) == "string" and ('"' .. k .. '"') or tostring(k)) .. "] = "
        write(x)
        out[#out + 1] = ",\n"
      end
      out[#out + 1] = "}"
    else out[#out + 1] = type(v) == "string" and ('"' .. v .. '"') or tostring(v) end
  end
  write(_G[name])
  return "\n" .. name .. " = " .. table.concat(out) .. "\n"
end

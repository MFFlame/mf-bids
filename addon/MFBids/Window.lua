local _, ns = ...

local ROWS, ROW_HEIGHT = 15, 24
local LIMIT = 200
local PROFESSIONS = {
  { "Alchemy", "Trade_Alchemy" }, { "Blacksmithing", "Trade_BlackSmithing" }, { "Cooking", "INV_Misc_Food_15" }, { "Enchanting", "Trade_Engraving" },
  { "Engineering", "Trade_Engineering" }, { "First Aid", "Spell_Holy_SealOfSacrifice" }, { "Leatherworking", "INV_Misc_ArmorKit_17" }, { "Mining", "Trade_Mining" }, { "Tailoring", "Trade_Tailoring" },
}
local BACKDROP = {
  bgFile = "Interface\\Buttons\\WHITE8X8", edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border", edgeSize = 14,
  insets = { left = 3, right = 3, top = 3, bottom = 3 },
}
local GOLD, SOFT, GREEN, RED = "|cffe0b050", "|cff9a9384", "|cff1eff00", "|cffff5040"

local window, rows, detail, slider
local tab, list, total, offset, chosen = "items", {}, 0, 0, nil
local profession, onlyKnown

local function icon(id)
  return C_Item and C_Item.GetItemIconByID and C_Item.GetItemIconByID(id) or "Interface\\Icons\\INV_Misc_QuestionMark"
end
local function colored(item)
  return "|cff" .. ns.QUALITY[item.quality] .. item.name .. "|r"
end
local function profitText(n)
  return n and (n >= 0 and GREEN or RED) .. ns.money(n) .. "|r" or "-"
end

local function describeCraft(add, m)
  local r = m.recipe
  add(GOLD .. "Craft it with " .. r.profession .. (r.skill and (" (" .. r.skill .. ")") or "") .. "|r")
  if r.makes ~= 1 then add(("Makes %s at a time"):format(tostring(r.makes))) end
  for _, g in ipairs(m.reagents) do
    add(("%d x %s  %s"):format(g.count, colored(g.item), g.total and ns.money(g.total) .. (g.via == "vendor" and SOFT .. " vendor|r" or "") or SOFT .. "no price|r"))
  end
  if m.cost then add("Materials  " .. ns.money(m.cost)) end
  if m.earns then add(("Sells for  %s %s%s|r"):format(ns.money(m.earns), SOFT, m.sellTo == "vendor" and "to a vendor" or "after fees")) end
  if m.profit then add("Profit  " .. profitText(m.profit)) end
  if m.profit and not m.reliable then add(SOFT .. "Shaky price: very few for sale, or far above its average.|r") end
  if r.wait then add(SOFT .. r.wait .. "|r") end
  if r.learn then add(SOFT .. r.learn .. "|r") end
end

local function showDetail()
  if not chosen then
    detail:SetText(SOFT .. "Click a line to see prices, materials and where it comes from.|r")
    return
  end
  local lines = {}
  local function add(text) lines[#lines + 1] = text end
  local item, all = chosen.item, ns.prices()
  local p = all.items[item.id]
  add(colored(item))
  add(" ")
  if p then
    local f = ns.flags(p, item.sell, all.cut, all.deposit)
    add("Market price  " .. ns.money(p.market))
    add("Cheapest  " .. ns.money(p.min))
    if p.avg7 and p.days > 1 then add("7-day average  " .. ns.money(p.avg7)) end
    add(("For sale  %d"):format(p.quantity))
    if f.vendorFlip then add(GREEN .. "A vendor pays more than the cheapest one costs.|r")
    elseif f.flip then add(GREEN .. "Deal: resell for about|r " .. ns.money(f.flipProfit) .. GREEN .. " profit.|r")
    elseif f.deal then add(GREEN .. "Deal: well under its 7-day average.|r") end
  else
    add(SOFT .. (all.time and "Not for sale in the last scan." or "No prices yet.") .. "|r")
  end
  if item.sell and item.sell > 0 then add("A vendor pays  " .. ns.money(item.sell)) end
  if item.buy then add("A vendor sells it for  " .. ns.money(item.buy)) end
  local crafts = chosen.recipe and { chosen.recipe } or ns.recipesFor(item.id)
  for i = 1, math.min(2, #crafts) do
    add(" ")
    describeCraft(add, ns.margin(crafts[i]))
  end
  local sources = ns.sources(item.id)
  if #sources > 0 then
    add(" ")
    add(GOLD .. "Where it comes from|r")
    for _, line in ipairs(sources) do add(line) end
  end
  detail:SetText(table.concat(lines, "\n"))
  detail:GetParent():SetHeight(detail:GetStringHeight() + 10)
end

local function drawRows()
  offset = math.max(0, math.min(offset, #list - ROWS))
  slider:SetMinMaxValues(0, math.max(0, #list - ROWS))
  slider:SetValue(offset)
  slider:SetShown(#list > ROWS)
  for i, row in ipairs(rows) do
    local entry = list[i + offset]
    row.entry = entry
    row:SetShown(entry ~= nil)
    if entry then
      row.icon:SetTexture(icon(entry.item.id))
      row.name:SetText("|cff" .. ns.QUALITY[entry.item.quality] .. entry.label .. "|r")
      row.first:SetText(entry.first)
      row.second:SetText(entry.second)
      row.selected:SetShown(chosen ~= nil and chosen.item == entry.item and chosen.recipe == entry.recipe)
    end
  end
end

--- Where the prices come from and how old they are.
function ns.priceStatus()
  local all = ns.prices()
  if not all.time then return "No prices yet. Open the auction house and click Scan above it" end
  return ("Prices from %s, %s"):format(all.source == "app" and "the MF Bids app" or "your scan", ns.ago(math.max(0, time() - all.time)))
end

local function hint(query)
  if #list > 0 then return "" end
  if tab == "items" then
    return #query < 2 and "Type at least 2 letters of an item's name." or "No item has that in its name."
  end
  if not ns.prices().time then return "Crafting profit needs prices. Open the auction house and click Scan above it." end
  if onlyKnown and not ns.knowsAny() then return "Open your profession window once, so MF Bids sees which recipes you know." end
  return "Nothing here makes a profit right now."
end

function ns.refreshWindow(keepPlace)
  if not window or not window:IsShown() then return end
  local query = window.search:GetText() or ""
  list = {}
  if tab == "items" then
    local found
    found, total = ns.search(query, LIMIT)
    for _, x in ipairs(found) do
      list[#list + 1] = { item = x.item, label = x.item.name, first = x.price and ns.money(x.price.min) or SOFT .. "-|r", second = x.price and tostring(x.price.quantity) or SOFT .. "-|r" }
    end
  else
    local crafts = ns.crafts(profession, query, onlyKnown)
    total = #crafts
    for i = 1, math.min(LIMIT, total) do
      local m = crafts[i]
      list[i] = { item = m.item, recipe = m.recipe, label = m.recipe.name, first = ns.money(m.cost), second = profitText(m.profit) }
    end
  end
  if not keepPlace then offset = 0 end
  window.head1:SetText(tab == "items" and "Cheapest" or "Materials")
  window.head2:SetText(tab == "items" and "For sale" or "Profit")
  window.hint:SetText(hint(query))
  window.status:SetText(ns.priceStatus() .. (total > #list and (". Showing %d of %d"):format(#list, total) or ""))
  for _, b in ipairs(window.professions) do
    b:SetShown(tab == "crafting")
    b.selected:SetShown(b.profession == profession)
  end
  window.known:SetShown(tab == "crafting")
  window.known:SetChecked(onlyKnown or false)
  window.itemsTab:SetEnabled(tab ~= "items")
  window.craftingTab:SetEnabled(tab ~= "crafting")
  drawRows()
  showDetail()
end

local function open(name)
  tab, chosen = name, nil
  -- Starts with your own recipes once the addon has seen any.
  if name == "crafting" and onlyKnown == nil then onlyKnown = ns.knowsAny() end
  ns.refreshWindow()
end

local function text(parent, font, justify)
  local t = parent:CreateFontString(nil, "OVERLAY", font)
  t:SetJustifyH(justify or "LEFT")
  return t
end

local function makeRow(i)
  local row = CreateFrame("Button", nil, window)
  row:SetSize(430, ROW_HEIGHT)
  row:SetPoint("TOPLEFT", 14, -122 - (i - 1) * ROW_HEIGHT)
  row.selected = row:CreateTexture(nil, "BACKGROUND")
  row.selected:SetAllPoints()
  row.selected:SetColorTexture(0.88, 0.69, 0.31, 0.22)
  local over = row:CreateTexture(nil, "HIGHLIGHT")
  over:SetAllPoints()
  over:SetColorTexture(1, 1, 1, 0.08)
  row.icon = row:CreateTexture(nil, "ARTWORK")
  row.icon:SetSize(20, 20)
  row.icon:SetPoint("LEFT", 2, 0)
  row.name = text(row, "GameFontHighlightSmall")
  row.name:SetPoint("LEFT", 28, 0)
  row.name:SetSize(210, ROW_HEIGHT)
  row.name:SetWordWrap(false)
  row.first = text(row, "GameFontHighlightSmall", "RIGHT")
  row.first:SetPoint("RIGHT", -96, 0)
  row.second = text(row, "GameFontHighlightSmall", "RIGHT")
  row.second:SetPoint("RIGHT", -4, 0)
  row:SetScript("OnClick", function(self)
    local e = self.entry
    if not e then return end
    -- Shift-click puts the item in chat, like everywhere else in the game.
    if IsModifiedClick and IsModifiedClick("CHATLINK") then
      local link = C_Item and C_Item.GetItemInfo and select(2, C_Item.GetItemInfo(e.item.id))
      if link and ChatEdit_InsertLink and ChatEdit_InsertLink(link) then return end
    end
    chosen = e
    drawRows()
    showDetail()
    window.scroll:SetVerticalScroll(0)
  end)
  row:SetScript("OnEnter", function(self)
    if not self.entry then return end
    GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
    GameTooltip:SetItemByID(self.entry.item.id)
    GameTooltip:Show()
  end)
  row:SetScript("OnLeave", function() GameTooltip:Hide() end)
  return row
end

local function button(label, width, onClick)
  local b = CreateFrame("Button", nil, window, "UIPanelButtonTemplate")
  b:SetSize(width, 22)
  b:SetText(label)
  b:SetScript("OnClick", onClick)
  return b
end

local function makeProfession(i, name, texture)
  local b = CreateFrame("Button", nil, window)
  b:SetSize(24, 24)
  b:SetPoint("TOPLEFT", 14 + (i - 1) * 28, -68)
  b.profession = name
  b.selected = b:CreateTexture(nil, "BACKGROUND")
  b.selected:SetPoint("TOPLEFT", -2, 2)
  b.selected:SetPoint("BOTTOMRIGHT", 2, -2)
  b.selected:SetColorTexture(0.88, 0.69, 0.31, 1)
  local art = b:CreateTexture(nil, "ARTWORK")
  art:SetAllPoints()
  art:SetTexture("Interface\\Icons\\" .. texture)
  b:SetScript("OnClick", function()
    -- A second click shows every profession again.
    profession = profession ~= name and name or nil
    chosen = nil
    ns.refreshWindow()
  end)
  b:SetScript("OnEnter", function(self)
    GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
    GameTooltip:SetText(name)
    GameTooltip:Show()
  end)
  b:SetScript("OnLeave", function() GameTooltip:Hide() end)
  return b
end

local function makeWindow()
  window = CreateFrame("Frame", "MFBidsWindow", UIParent, "BackdropTemplate")
  window:Hide()
  window:SetSize(760, 520)
  window:SetPoint("CENTER")
  window:SetFrameStrata("HIGH")
  window:SetBackdrop(BACKDROP)
  window:SetBackdropColor(0.07, 0.06, 0.05, 0.97)
  window:SetBackdropBorderColor(0.55, 0.44, 0.26, 1)
  window:SetMovable(true)
  window:SetClampedToScreen(true)
  window:EnableMouse(true)
  window:RegisterForDrag("LeftButton")
  window:SetScript("OnDragStart", window.StartMoving)
  window:SetScript("OnDragStop", window.StopMovingOrSizing)
  table.insert(UISpecialFrames, "MFBidsWindow") -- closes with Escape

  local title = text(window, "GameFontNormalLarge")
  title:SetPoint("TOPLEFT", 14, -12)
  title:SetText("MF Bids")
  CreateFrame("Button", nil, window, "UIPanelCloseButton"):SetPoint("TOPRIGHT", -2, -2)

  window.itemsTab = button("Items", 90, function() open("items") end)
  window.itemsTab:SetPoint("TOPLEFT", 14, -38)
  window.craftingTab = button("Crafting", 90, function() open("crafting") end)
  window.craftingTab:SetPoint("LEFT", window.itemsTab, "RIGHT", 4, 0)

  window.search = CreateFrame("EditBox", nil, window, "InputBoxTemplate")
  window.search:SetSize(220, 20)
  window.search:SetPoint("TOPLEFT", 222, -39)
  window.search:SetAutoFocus(false)
  window.search:SetScript("OnTextChanged", function() ns.refreshWindow() end)
  window.search:SetScript("OnEscapePressed", function(self) self:ClearFocus() end)
  window.search:SetScript("OnEnterPressed", function(self) self:ClearFocus() end)

  window.professions = {}
  for i, p in ipairs(PROFESSIONS) do window.professions[i] = makeProfession(i, p[1], p[2]) end
  window.known = CreateFrame("CheckButton", nil, window, "UICheckButtonTemplate")
  window.known:SetSize(24, 24)
  window.known:SetPoint("TOPLEFT", 290, -68)
  window.known:SetScript("OnClick", function(self)
    onlyKnown = self:GetChecked() and true or false
    ns.refreshWindow()
  end)
  local knownText = text(window.known, "GameFontHighlightSmall")
  knownText:SetPoint("LEFT", window.known, "RIGHT", 2, 0)
  knownText:SetText("Only what I know")

  window.head1 = text(window, "GameFontNormalSmall", "RIGHT")
  window.head1:SetPoint("TOPRIGHT", window, "TOPLEFT", 348, -104)
  window.head2 = text(window, "GameFontNormalSmall", "RIGHT")
  window.head2:SetPoint("TOPRIGHT", window, "TOPLEFT", 440, -104)
  window.hint = text(window, "GameFontHighlight", "CENTER")
  window.hint:SetPoint("TOPLEFT", 30, -200)
  window.hint:SetSize(400, 60)
  window.status = text(window, "GameFontDisableSmall")
  window.status:SetPoint("BOTTOMLEFT", 14, 12)

  slider = CreateFrame("Slider", nil, window)
  slider:SetOrientation("VERTICAL")
  slider:SetSize(10, ROWS * ROW_HEIGHT)
  slider:SetPoint("TOPLEFT", 448, -122)
  slider:SetValueStep(1)
  slider:SetObeyStepOnDrag(true)
  local track = slider:CreateTexture(nil, "BACKGROUND")
  track:SetAllPoints()
  track:SetColorTexture(0, 0, 0, 0.5)
  local thumb = slider:CreateTexture(nil, "ARTWORK")
  thumb:SetSize(10, 40)
  thumb:SetColorTexture(0.55, 0.44, 0.26, 1)
  slider:SetThumbTexture(thumb)
  rows = {}
  for i = 1, ROWS do rows[i] = makeRow(i) end

  window.scroll = CreateFrame("ScrollFrame", nil, window, "UIPanelScrollFrameTemplate")
  window.scroll:SetPoint("TOPLEFT", 474, -46)
  window.scroll:SetPoint("BOTTOMRIGHT", -34, 34)
  local page = CreateFrame("Frame", nil, window.scroll)
  page:SetSize(246, 10)
  window.scroll:SetScrollChild(page)
  detail = text(page, "GameFontHighlightSmall")
  detail:SetPoint("TOPLEFT")
  detail:SetWidth(246)
  detail:SetSpacing(4)

  local function scrollTo(to)
    to = math.max(0, math.min(math.floor(to + 0.5), #list - ROWS))
    if to ~= offset then
      offset = to
      drawRows()
    end
  end
  slider:SetScript("OnValueChanged", function(_, value) scrollTo(value) end)
  window:EnableMouseWheel(true)
  window:SetScript("OnMouseWheel", function(_, delta) scrollTo(offset - delta * 3) end)
  window:SetScript("OnShow", function() ns.refreshWindow(true) end)
end

function ns.toggleWindow(name)
  if not window then makeWindow() end
  if window:IsShown() and (not name or name == tab) then return window:Hide() end
  window:Show()
  if name and name ~= tab then open(name) end
end

function MFBids_OnCompartmentClick()
  ns.toggleWindow()
end

SLASH_MFBIDS1 = "/mfbids"
SLASH_MFBIDS2 = "/mfb"
SlashCmdList["MFBIDS"] = function(words)
  words = (words or ""):match("^%s*(.-)%s*$")
  local command = words:lower()
  if command == "" then return ns.toggleWindow() end
  if command == "scan" then return ns.startScan() end
  if command == "craft" or command == "crafting" then return ns.toggleWindow("crafting") end
  if command == "minimap" then return ns.toggleMinimapButton() end
  if command == "help" or command == "?" then
    ns.say("/mfbids opens or closes the window. /mfbids linen searches for linen. /mfbids craft shows crafting profit.")
    return ns.say("/mfbids scan (or /fscan) gets new prices while the auction house is open. /mfbids minimap hides or shows the minimap button.")
  end
  if not window then makeWindow() end
  if tab ~= "items" then open("items") end
  window:Show()
  window.search:SetText(words)
end

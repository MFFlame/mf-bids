local _, ns = ...

local LOGO = "Interface\\AddOns\\MFBids\\Logo"
local button

local function place()
  local angle, radius = math.rad(MFBidsDB.minimap.angle), Minimap:GetWidth() / 2 + 8
  button:ClearAllPoints()
  button:SetPoint("CENTER", Minimap, "CENTER", math.cos(angle) * radius, math.sin(angle) * radius)
end

local function followCursor()
  local x, y = GetCursorPosition()
  local scale, centerX, centerY = Minimap:GetEffectiveScale(), Minimap:GetCenter()
  MFBidsDB.minimap.angle = math.deg(math.atan2(y / scale - centerY, x / scale - centerX))
  place()
end

local function makeButton()
  button = CreateFrame("Button", "MFBidsMinimapButton", Minimap)
  button:SetSize(28, 28)
  button:SetFrameStrata("MEDIUM")
  button:SetFrameLevel(8)
  local logo = button:CreateTexture(nil, "ARTWORK")
  logo:SetAllPoints()
  logo:SetTexture(LOGO)
  local glow = button:CreateTexture(nil, "HIGHLIGHT")
  glow:SetAllPoints()
  glow:SetTexture(LOGO)
  glow:SetBlendMode("ADD")
  glow:SetAlpha(0.35)
  button:RegisterForDrag("LeftButton")
  button:SetScript("OnClick", function() ns.toggleWindow() end)
  button:SetScript("OnDragStart", function(self)
    GameTooltip:Hide()
    self:SetScript("OnUpdate", followCursor)
  end)
  button:SetScript("OnDragStop", function(self) self:SetScript("OnUpdate", nil) end)
  button:SetScript("OnEnter", function(self)
    GameTooltip:SetOwner(self, "ANCHOR_LEFT")
    GameTooltip:AddLine("MF Bids", 0.88, 0.69, 0.31)
    GameTooltip:AddLine(ns.priceStatus(), 1, 1, 1)
    GameTooltip:AddLine("Click to open or close. Drag to move.", 0.6, 0.6, 0.6)
    GameTooltip:Show()
  end)
  button:SetScript("OnLeave", function() GameTooltip:Hide() end)
end

local function show()
  if not MFBidsDB.minimap.hidden and not button then makeButton() place() end
  if button then button:SetShown(not MFBidsDB.minimap.hidden) end
end

function ns.toggleMinimapButton()
  MFBidsDB.minimap.hidden = not MFBidsDB.minimap.hidden
  show()
  ns.say(MFBidsDB.minimap.hidden and "minimap button hidden. /mfbids minimap brings it back." or "minimap button shown.")
end

ns.on("PLAYER_LOGIN", function()
  MFBidsDB.minimap = MFBidsDB.minimap or { angle = 168 }
  show()
end)

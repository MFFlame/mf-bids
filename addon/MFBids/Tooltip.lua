local _, ns = ...

local OLD = 24 * 3600

local function readable(v)
  return not (type(issecretvalue) == "function" and issecretvalue(v))
end

local function addPrices(tooltip, id)
  local all = ns.prices()
  local p = all.items[id]
  if not p then return end
  local sell = C_Item and C_Item.GetItemInfo and select(11, C_Item.GetItemInfo(id)) or nil
  local f = ns.flags(p, sell, all.cut, all.deposit)
  tooltip:AddLine(" ")
  tooltip:AddDoubleLine("Market price", ns.money(p.market), 0.88, 0.69, 0.31, 1, 1, 1)
  if p.min ~= p.market then tooltip:AddDoubleLine("Cheapest", ns.money(p.min), 0.88, 0.69, 0.31, 1, 1, 1) end
  if p.avg7 and p.days > 1 then tooltip:AddDoubleLine("7-day average", ns.money(p.avg7), 0.88, 0.69, 0.31, 1, 1, 1) end
  if f.vendorFlip then
    tooltip:AddLine("A vendor pays more than the cheapest one costs", 0.12, 1, 0)
  elseif f.deal then
    tooltip:AddLine(("Deal: %d%% under the 7-day average"):format(ns.round((1 - p.min / p.avg7) * 100)), 0.12, 1, 0)
  end
  if f.flip then tooltip:AddDoubleLine("Profit if resold", ns.money(f.flipProfit), 0.12, 1, 0, 1, 1, 1) end
  local age = time() - all.time
  if age > OLD then tooltip:AddLine("Prices from " .. ns.ago(age), 0.6, 0.6, 0.6) end
end

if TooltipDataProcessor and Enum and Enum.TooltipDataType then
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, function(tooltip, data)
    if tooltip ~= GameTooltip and tooltip ~= ItemRefTooltip then return end
    if not readable(data) or type(data) ~= "table" or not readable(data.id) or type(data.id) ~= "number" then return end
    addPrices(tooltip, data.id)
  end)
else
  local function hook(tooltip)
    tooltip:HookScript("OnTooltipSetItem", function(self)
      local _, link = self:GetItem()
      local id = link and tonumber(link:match("item:(%d+)"))
      if id then
        addPrices(self, id)
        self:Show()
      end
    end)
  end
  hook(GameTooltip)
  if ItemRefTooltip then hook(ItemRefTooltip) end
end

"use client";
import { use } from "react";
import { ItemDetail } from "@/components/item-detail";

export default function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number(use(params).id);
  return Number.isInteger(id) && id > 0 ? <div className="mx-auto max-w-4xl"><ItemDetail id={id} /></div> : <p className="text-bad">That is not an item number.</p>;
}

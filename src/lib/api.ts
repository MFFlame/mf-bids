import { NextResponse } from "next/server";
import { z } from "zod";
import { UserError } from "./ingest";

export type Params<T extends string = "id"> = { params: Promise<Record<T, string>> };

/** Runs a route and turns errors into { error } with the right status. Unexpected ones are logged, not shown. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  return async (...args: A) => {
    try {
      const out = await fn(...args);
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof z.ZodError) return NextResponse.json({ error: e.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ") }, { status: 400 });
      if (e instanceof UserError) return NextResponse.json({ error: e.message }, { status: e.status });
      console.error(e);
      return NextResponse.json({ error: "Something went wrong in MF Bids. The window it runs in shows the details." }, { status: 500 });
    }
  };
}

export const idSchema = z.coerce.number().int().positive().max(2 ** 31 - 1);
export const money = z.number().int().positive().max(1e11).nullish();
export const flag = z.enum(["1", "0", "true", "false"]).transform((v) => v === "1" || v === "true");

export const query = <T extends z.ZodType>(req: Request, schema: T): z.infer<T> =>
  schema.parse(Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== "")));

export async function body<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let v: unknown;
  try {
    v = await req.json();
  } catch {
    throw new UserError("The request must be JSON.");
  }
  return schema.parse(v);
}

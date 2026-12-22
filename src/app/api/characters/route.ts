import { body, route } from "@/lib/api";
import { addCharacter, characterSchema, listCharacters } from "@/lib/characters";

export const GET = route(async () => ({ characters: listCharacters() }));

export const POST = route(async (req: Request) => addCharacter(await body(req, characterSchema)));

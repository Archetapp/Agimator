import { CommandError } from "./registry.js";
import { clone, isObject, same, type Json, type JsonObject } from "./json.js";

/** One JSON Patch (RFC 6902) operation. */
export interface PatchOperation {
  op: "add" | "remove" | "replace" | "move" | "copy" | "test";
  path: string;
  from?: string;
  value?: Json;
}

function tokens(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new CommandError(`"${pointer}" is not a JSON pointer`);
  return pointer.slice(1).split("/").map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function parentOf(root: JsonObject, pointer: string): { parent: Json; key: string } {
  const parts = tokens(pointer);
  if (parts.length === 0) throw new CommandError("Patches can't replace the whole document");
  let node: Json = root;
  for (const part of parts.slice(0, -1)) {
    if (Array.isArray(node)) node = node[Number(part)] as Json;
    else if (isObject(node)) node = node[part] as Json;
    else node = undefined as unknown as Json;
    if (node === undefined) throw new CommandError(`Nothing at "${pointer}"`);
  }
  return { parent: node, key: parts.at(-1)! };
}

function read(root: JsonObject, pointer: string): Json {
  const { parent, key } = parentOf(root, pointer);
  const value = Array.isArray(parent) ? parent[Number(key)] : isObject(parent) ? parent[key] : undefined;
  if (value === undefined) throw new CommandError(`Nothing at "${pointer}"`);
  return value;
}

function remove(root: JsonObject, pointer: string): Json {
  const value = read(root, pointer);
  const { parent, key } = parentOf(root, pointer);
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else delete (parent as JsonObject)[key];
  return value;
}

function add(root: JsonObject, pointer: string, value: Json): void {
  const { parent, key } = parentOf(root, pointer);
  if (Array.isArray(parent)) {
    const index = key === "-" ? parent.length : Number(key);
    if (!Number.isInteger(index) || index < 0 || index > parent.length) throw new CommandError(`Bad index in "${pointer}"`);
    parent.splice(index, 0, value);
  } else if (isObject(parent)) parent[key] = value;
  else throw new CommandError(`Can't add inside "${pointer}"`);
}

/** Applies `operations` to `root` in place. Throws `CommandError` on a bad path or a failed test. */
export function applyPatch(root: JsonObject, operations: Json): void {
  if (!Array.isArray(operations)) throw new CommandError("A patch is a list of operations");
  for (const raw of operations) {
    if (!isObject(raw) || typeof raw.op !== "string" || typeof raw.path !== "string") throw new CommandError("Each operation needs op and path");
    const operation = raw as unknown as PatchOperation;
    switch (operation.op) {
      case "add":
        add(root, operation.path, clone(operation.value as Json));
        break;
      case "remove":
        remove(root, operation.path);
        break;
      case "replace":
        remove(root, operation.path);
        add(root, operation.path, clone(operation.value as Json));
        break;
      case "move":
        add(root, operation.path, remove(root, operation.from ?? ""));
        break;
      case "copy":
        add(root, operation.path, clone(read(root, operation.from ?? "")));
        break;
      case "test":
        if (!same(read(root, operation.path), operation.value)) throw new CommandError(`Test failed at "${operation.path}"`);
        break;
      default:
        throw new CommandError(`Unknown patch op "${String((raw as JsonObject).op)}"`);
    }
  }
}
